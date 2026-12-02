import { ApiError, apiErrorCode, attachEvidenceFile, getFile } from "@/lib/api";
import type { CaptureStep } from "@/lib/proofPhoto";
import { riderRefusal } from "@/lib/riderRefusals";
import {
  UNREADABLE_CAPTURE_MESSAGE,
  type EvidenceUpload,
  type ProofEvidence,
} from "@/lib/proofEvidence";

import { uploadFailure, uploadSizeError } from "@/lib/upload/failure";
import { RIDER_UPLOAD_LIMITS, uploadSizeIssue } from "@/lib/upload/policy";
import { startUpload } from "@/lib/upload/send";
import { uploadAssetSize } from "@/lib/upload/size";

/**
 * The purposes a rider may upload under.
 *
 * A delivery needs the first two, from the same moment at the door: the
 * delivery photo is the rider's evidence that the handover happened, and the
 * delivered Proof of Fulfilment is what releases the supplier's third
 * milestone. The server binds a file to exactly one purpose and will not
 * rebind it, so one capture is sent twice rather than asking a rider to
 * photograph the same doorstep twice.
 *
 * The third is the supplier's signature at the shop counter: a PNG of the
 * pad, attached before the pickup checklist names it.
 *
 * The fourth is the packed job on a `rider_packs` handover: photographed by
 * the rider after the unpacked check, and bound by the server to that check.
 *
 * The fifth is the optional package photo at the door, taken only when the
 * client agreed to it (`lib/handoffReminder.ts`).
 *
 * The sixth is the receiving person's signature on the digital
 * acknowledgement receipt at the door.
 */
export type EvidencePurpose =
  | "delivery_photo"
  | "fulfilment_proof"
  | "handoff_signature"
  | "packing_photo"
  | "delivery_package_photo"
  | "acknowledgement_signature";

export type EvidenceTarget = {
  purpose: EvidencePurpose;
  /** Required for `fulfilment_proof`; the rider may only attach `delivered`. */
  milestoneCode?: "delivered";
};

/** What a delivery has to store before the server will record it. */
export const DELIVERY_TARGETS: readonly EvidenceTarget[] = [
  { purpose: "delivery_photo" },
  { purpose: "fulfilment_proof", milestoneCode: "delivered" },
];

/** What a failed pickup check has to store before it can be escalated. */
export const PICKUP_FAILURE_TARGETS: readonly EvidenceTarget[] = [
  { purpose: "delivery_photo" },
];

/** What the supplier's signature is stored as before the checklist can name it. */
export const HANDOFF_SIGNATURE_TARGETS: readonly EvidenceTarget[] = [
  { purpose: "handoff_signature" },
];

/** What the packed job is stored as before the shop can sign (`rider_packs`). */
export const PACKING_PHOTO_TARGETS: readonly EvidenceTarget[] = [
  { purpose: "packing_photo" },
];

/**
 * The receiving person's signature on the digital acknowledgement receipt at
 * the door (gridgo-api `docs/RIDER_MAP_HOME_API.md`): a PNG, bound by the
 * server to this assignment, and separate from the shop's handoff signature.
 */
export const RECEIPT_SIGNATURE_TARGETS: readonly EvidenceTarget[] = [
  { purpose: "acknowledgement_signature" },
];

/** The optional package photo taken with the client’s agreement. */
export const PACKAGE_PHOTO_TARGETS: readonly EvidenceTarget[] = [
  { purpose: "delivery_package_photo" },
];

/** File ids the server accepted, keyed by the purpose they were stored under. */
export type StoredEvidence = Partial<Record<EvidencePurpose, string>>;

/** In-memory progress only. An uploaded file is not yet confirmed evidence. */
export type EvidenceCheckpoint = {
  scopeKey: string;
  keys?: StoredEvidence;
  uploaded: StoredEvidence;
  attached: StoredEvidence;
};

export type UploadHandle = {
  result: Promise<StoredEvidence>;
  cancel: () => void;
  checkpoint: EvidenceCheckpoint;
};

type UploadArgs = {
  orderId: string;
  evidence: ProofEvidence;
  /** Every purpose this capture has to be stored under before it counts. */
  targets: readonly EvidenceTarget[];
  onPhase: (phase: EvidenceUpload) => void;
  actorId?: string | null;
  step?: CaptureStep;
  inspectionId?: string | null;
  resume?: EvidenceCheckpoint;
};

/**
 * Turn a documented error code into something a rider can act on.
 *
 * The contract's `message` is written for a developer holding a curl command;
 * these are written for someone standing at a gate. The code itself never
 * reaches the screen.
 */
export function storageErrorMessage(code: string | undefined, status: number): string {
  switch (code) {
    case "heic_not_supported":
      return "Your phone saved that photo in a format the server cannot read. Set your camera to Most Compatible, or capture a signature instead.";
    case "file_type_mismatch":
    case "content_type_not_allowed":
    case "purpose_media_type_not_allowed":
      return "The server would not accept that image. Retake it with the in-app camera.";
    case "file_too_large":
      return "That photo is too large to send. Retake it — the in-app camera saves a smaller file.";
    case "file_empty":
    case "filename_required":
    case "file_required":
    case "invalid_multipart":
      return "The photo did not come through in one piece. Retake it and send again.";
    case "forbidden":
      return "This job is not assigned to you any more. Refresh your trip.";
    case "app_update_required":
      return "Update GRIDGO to do this step. Your trip stays as it is.";
    case "unauthorized":
      return "Your session has expired. Sign in again, then send the evidence.";
    case "order_not_found":
      return "That job no longer exists. Refresh your trip and speak to Operations.";
    case "invalid_milestone_code":
    case "milestone_not_found":
      return "This job has no payout step for that proof. The delivery photo is enough — confirm the drop-off.";
    case "file_already_attached":
    case "file_not_ready":
    case "file_state_conflict":
    case "file_metadata_invalid":
      return "That file could not be attached to the job. Retake the photo and send it again.";
    case "storage_object_missing":
    case "storage_object_mismatch":
      return "The server lost part of that upload. Retake the photo and send it again.";
    case "minio_unavailable":
      return "The file store is offline, so evidence cannot be saved. Tell Operations before you leave.";
    case "storage_initializing":
      return "The file store is still starting up. Wait a moment and send it again.";
    default: {
      // The trip refusals an attach can meet (the job moved on, a step is
      // missing, a hold) read the same here as on the step itself.
      const refusal = riderRefusal(code);
      if (refusal) return refusal.message;
      if (status >= 500) {
        return "The server could not save the file just now. Send it again in a moment.";
      }
      return "The server refused the file. Send it again, and call Operations if it keeps failing.";
    }
  }
}

/** Failures worth offering a retry for. A rejected format will not fix itself. */
function isRetryable(code: string | undefined, status: number): boolean {
  if (status >= 500) return true;
  switch (code) {
    case "heic_not_supported":
    case "file_type_mismatch":
    case "content_type_not_allowed":
    case "purpose_media_type_not_allowed":
    case "file_too_large":
    case "unauthorized":
    case "forbidden":
    case "order_not_found":
    case "delivery_photo_upload_not_allowed":
    case "package_photo_upload_not_allowed":
    case "unpacked_inspection_required":
    case "packing_photo_required":
    case "pickup_held":
    case "invalid_milestone_code":
    case "milestone_not_found":
      return false;
    default:
      return true;
  }
}

/**
 * A Proof of Fulfilment attach that names a `delivered` milestone this order
 * does not have.
 *
 * Completing a delivery only needs the delivery photo. Seeded jobs and some
 * collected office drops have no payout steps at all, so hanging a second
 * purpose on `delivered` is refused even though the photo already landed.
 * That refusal must not strand the rider on "Not sent".
 */
export function isOptionalFulfilmentProofFailure(code: string | undefined): boolean {
  return code === "invalid_milestone_code" || code === "milestone_not_found";
}

/**
 * Stream one capture to the server and bind it to the job. Retrying reuses the
 * original per-purpose key or resumes at attach if the file ID is known.
 */
export function uploadEvidence({
  orderId,
  evidence,
  targets,
  onPhase,
  actorId,
  step,
  inspectionId = null,
  resume,
}: UploadArgs): UploadHandle {
  const controller = new AbortController();
  let cancelTransfer: (() => void) | undefined;
  // Every input that gives a file meaning must still match before reusing it.
  const scopeKey = JSON.stringify([orderId, actorId, step, inspectionId, evidence, targets]);
  const prior = actorId && step && resume?.scopeKey === scopeKey ? resume : undefined;
  const keys = { ...prior?.keys };
  const checkpoint: EvidenceCheckpoint = {
    scopeKey,
    keys,
    uploaded: { ...prior?.uploaded },
    attached: { ...prior?.attached },
  };

  function checkCancelled() {
    if (!controller.signal.aborted) return;
    onPhase({ phase: "idle" });
    throw new Error("cancelled");
  }

  async function confirmAttachment(fileId: string, target: EvidenceTarget): Promise<boolean> {
    // Rider metadata omits milestone and inspection fields, so it can't
    // confirm those bindings after a lost response.
    if (target.milestoneCode || inspectionId) return false;
    try {
      const file = await getFile(fileId);
      return file.fileId === fileId && file.ownerId === actorId && file.state === "ready" &&
        file.purpose === target.purpose &&
        file.references?.some((ref) => ref.type === "order" && ref.id === orderId) === true;
    } catch {
      return false;
    }
  }

  function fail(message: string, retryable: boolean, error: unknown, code?: string): never {
    onPhase({ phase: "failed", message, retryable, code });
    throw error;
  }

  const result = (async (): Promise<StoredEvidence> => {
    if (!evidence.uri.startsWith("file:")) {
      fail(UNREADABLE_CAPTURE_MESSAGE, true, new Error("unreadable_capture"));
    }
    const asset = {
      uri: evidence.uri,
      name: evidence.fileName,
      mimeType: evidence.mimeType,
      size: evidence.sizeBytes,
    };
    const size = uploadAssetSize(asset);
    const limit = Math.min(...targets.map(({ purpose }) => RIDER_UPLOAD_LIMITS[purpose]));
    const issue = uploadSizeIssue(size, limit);
    if (issue) {
      // Check every target before sending any bytes, including delivery's pair.
      const error = uploadSizeError(issue);
      const failure = uploadFailure(error, size, limit)!;
      fail(failure.message, failure.retryable, error, failure.code);
    }

    const stored = checkpoint.attached;
    const bytes = size!;
    const totalBytes = bytes * targets.length;
    for (const [index, target] of targets.entries()) {
      checkCancelled();
      const { purpose, milestoneCode } = target;
      if (stored[purpose]) continue;

      // A conflict may need one replacement of the unconfirmed file.
      let replaceConflictedFile = true;
      while (!stored[purpose]) {
        let fileId = checkpoint.uploaded[purpose];
        if (!fileId) {
          const reportProgress = (fraction: number | null) => {
            if (controller.signal.aborted) return;
            if (fraction === 1) {
              onPhase({ phase: "processing" });
            } else {
              onPhase({
                phase: "sending",
                sentBytes: (index + (fraction ?? 0)) * bytes,
                totalBytes: fraction == null ? null : totalBytes,
              });
            }
          };
          reportProgress(0);
          const upload = startUpload({ ...asset, size: bytes }, purpose, reportProgress, {
            idempotencyKey: keys[purpose],
          });
          keys[purpose] = upload.key;
          cancelTransfer = upload.cancel;
          try {
            fileId = (await upload.done).fileId;
          } catch (error) {
            checkCancelled();
            const failure = uploadFailure(error, bytes, RIDER_UPLOAD_LIMITS[purpose]);
            if (failure) fail(failure.message, failure.retryable, error, failure.code);
            const code = apiErrorCode(error) ?? undefined;
            const status = error instanceof ApiError ? error.status : 0;
            if (code === "idempotency_file_unavailable") delete keys[purpose];
            fail(storageErrorMessage(code, status), isRetryable(code, status), error, code);
          } finally {
            cancelTransfer = undefined;
          }
          checkCancelled();
          checkpoint.uploaded[purpose] = fileId;
        }

        onPhase({ phase: "processing" });
        try {
          await attachEvidenceFile(fileId, { orderId, milestoneCode }, controller.signal);
        } catch (error) {
          checkCancelled();
          if (!(error instanceof ApiError)) {
            fail("The file reached the server. Try again to link it to this job.", true, error);
          }
          const code = apiErrorCode(error) ?? undefined;
          if (error.status === 409 && code === "file_already_attached" && replaceConflictedFile) {
            const confirmed = await confirmAttachment(fileId, target);
            checkCancelled();
            if (confirmed) {
              stored[purpose] = fileId;
              break;
            }
            delete checkpoint.uploaded[purpose];
            delete keys[purpose];
            replaceConflictedFile = false;
            continue;
          }
          if (purpose === "fulfilment_proof" && stored.delivery_photo && isOptionalFulfilmentProofFailure(code)) break;
          fail(storageErrorMessage(code, error.status), isRetryable(code, error.status), error, code);
        }
        checkCancelled();
        stored[purpose] = fileId;
      }
    }

    onPhase({ phase: "stored", fileId: stored[targets[0]!.purpose] ?? "" });
    return stored;
  })();

  return {
    result,
    checkpoint,
    cancel: () => {
      controller.abort();
      cancelTransfer?.();
    },
  };
}
