import { useCallback, useEffect, useRef, useState } from "react";
import { Platform } from "react-native";

import * as api from "@/lib/api";
import {
  attachBody,
  documentPickFailure,
  documentUploadMessage,
  pickRiderDocument,
  purposeFor,
  type PickedDocument,
  type PickSlot,
} from "@/lib/riderDocumentUpload";
import { parseLicenseExpiry, type RiderDocumentKind } from "@/lib/riderOnboarding";
import { uploadFailure, uploadSizeError } from "@/lib/upload/failure";
import { RIDER_UPLOAD_LIMITS } from "@/lib/upload/policy";
import { newUploadKey, startUpload } from "@/lib/upload/send";
import { useRiderApply } from "@/store/riderApply";
import { useSession } from "@/store/session";

/**
 * One file on its way: Sending with a percentage, Checking once every byte is
 * out (GRIDGO storing and reading it; never "100%"), then gone from here once
 * GRIDGO has it — the card reads "Added" from the server. A failure keeps the
 * file and the idempotency key, so Try again sends the same photo without
 * the picker; a file GRIDGO stored but did not bind only binds again.
 */
export type SlotUpload = {
  file: PickedDocument;
  key: string;
  /** Set once `POST /files` answered: a retry then only binds. */
  fileId: string | null;
  /** 0–1 while sending; null when the platform gives no total. */
  progress: number | null;
  preparing: boolean;
  error: string | null;
  retryable?: boolean;
};

export type DocumentUpload = {
  /** The slot whose source choice is open, if any. */
  choosing: PickSlot | null;
  /** Every slot with a file on its way or a failure to retry. */
  uploads: Partial<Record<PickSlot, SlotUpload>>;
  /** True while any file is still going. */
  sending: boolean;
  /** A pick that produced nothing useful: what to say. */
  pickError: string | null;
  open: (kind: PickSlot) => void;
  cancel: () => void;
  pick: (source: "camera" | "file") => Promise<void>;
  retry: (kind: PickSlot) => void;
  stop: (kind: PickSlot) => void;
  /** A browser has no camera picker of its own; the file dialog is the way in. */
  cameraAvailable: boolean;
};

export function isSending(upload: SlotUpload | undefined): boolean {
  return Boolean(upload && !upload.error);
}

/**
 * Pick → shrink → `POST /files` → bind → re-read, for the documents step, the
 * re-upload screen and the payout QR alike. Slots send side by side, so a
 * rider can choose the next document while the last is still going.
 *
 * A payout QR is only stored here: `onPayoutStored` hands its id to the
 * screen that saves it with the account name and consent.
 */
export function useDocumentUpload(options: {
  /** A re-upload keeps the licence's saved expiry and the saved description. */
  keepSaved?: boolean;
  onPayoutStored?: (fileId: string, file: PickedDocument) => void;
} = {}): DocumentUpload {
  const [choosing, setChoosing] = useState<PickSlot | null>(null);
  const [uploads, setUploads] = useState<Partial<Record<PickSlot, SlotUpload>>>({});
  const [pickError, setPickError] = useState<string | null>(null);
  const attempts = useRef<Partial<Record<PickSlot, AbortController>>>({});
  const pickerAttempt = useRef<symbol | null>(null);
  const optionsRef = useRef(options);
  useEffect(() => {
    optionsRef.current = options;
  });

  // Leaving the screen stops what is still going; nothing reports to a screen that is gone.
  useEffect(() => () => {
    pickerAttempt.current = null;
    for (const attempt of Object.values(attempts.current)) attempt?.abort();
    attempts.current = {};
  }, []);

  const patch = useCallback((kind: PickSlot, next: Partial<SlotUpload> | null) => {
    setUploads((current) => {
      if (next === null) {
        const rest = { ...current };
        delete rest[kind];
        return rest;
      }
      const existing = current[kind];
      if (!existing) return current;
      return { ...current, [kind]: { ...existing, ...next } };
    });
  }, []);

  const target = useCallback((kind: RiderDocumentKind) => {
    const { draft, application } = useRiderApply.getState();
    const saved = application?.documents.find((document) => document.kind === kind);
    if (kind === "drivers_license") {
      const expiresOn = optionsRef.current.keepSaved && saved?.expiresOn
        ? saved.expiresOn
        : parseLicenseExpiry(draft.licenseExpiry) ?? saved?.expiresOn ?? undefined;
      return { kind, expiresOn: expiresOn ?? undefined };
    }
    if (kind === "motorcycle_photo") {
      const description = optionsRef.current.keepSaved && saved?.description ? saved.description : draft.description;
      return { kind, description };
    }
    return { kind };
  }, []);

  const send = useCallback(async (kind: PickSlot, upload: SlotUpload) => {
    const attempt = new AbortController();
    attempts.current[kind]?.abort();
    attempts.current[kind] = attempt;
    const isCurrent = () => attempts.current[kind] === attempt;
    const purpose = purposeFor(kind);
    let fileId = upload.fileId;
    try {
      if (!fileId) {
        const started = startUpload(
          upload.file,
          purpose,
          (progress) => {
            if (isCurrent() && !attempt.signal.aborted) patch(kind, { progress, preparing: false });
          },
          { idempotencyKey: upload.key },
        );
        attempt.signal.addEventListener("abort", started.cancel, { once: true });
        try {
          fileId = (await started.done).fileId;
        } finally {
          attempt.signal.removeEventListener("abort", started.cancel);
        }
        if (!isCurrent()) return;
        patch(kind, { fileId, progress: 1, preparing: false });
      }
      if (!isCurrent()) return;
      if (attempt.signal.aborted) throw new api.ApiError(0, { error: "upload_cancelled" });
      if (kind === "payout_qr") {
        optionsRef.current.onPayoutStored?.(fileId, upload.file);
        patch(kind, null);
        return;
      }
      await api.attachRiderDocument(fileId, attachBody(target(kind)), attempt.signal);
      if (!isCurrent()) return;
      useRiderApply.getState().setPreview(kind, {
        uri: upload.file.uri,
        pdf: upload.file.mimeType === "application/pdf",
      });
      const userId = useSession.getState().user?.id;
      if (userId) await useRiderApply.getState().load(userId);
      if (isCurrent()) patch(kind, null);
    } catch (caught) {
      if (!isCurrent()) return;
      const error = attempt.signal.aborted ? new api.ApiError(0, { error: "upload_cancelled" }) : caught;
      const failure = uploadFailure(error, upload.file.size, RIDER_UPLOAD_LIMITS[purpose]);
      const code = api.apiErrorCode(error);
      // Definitive file conflicts need a new upload key. A lost reply keeps
      // the original file ID and retries the binding.
      const unusable = ["file_already_attached", "file_not_ready", "file_not_found", "idempotency_file_unavailable"]
        .includes(code ?? "");
      patch(kind, {
        error: failure?.message ?? documentUploadMessage(error),
        retryable: failure?.retryable ?? true,
        fileId: unusable ? null : fileId,
        key: unusable ? newUploadKey() : upload.key,
      });
      const userId = useSession.getState().user?.id;
      if (userId && fileId) void useRiderApply.getState().load(userId);
    } finally {
      if (isCurrent()) delete attempts.current[kind];
    }
  }, [patch, target]);

  const pick = useCallback(async (source: "camera" | "file") => {
    const kind = choosing;
    if (!kind || pickerAttempt.current) return;
    const token = Symbol();
    pickerAttempt.current = token;
    setPickError(null);
    const picked = await pickRiderDocument(kind, source);
    if (pickerAttempt.current !== token) return;
    pickerAttempt.current = null;
    if (!picked.ok) {
      const message = documentPickFailure(picked.reason, kind);
      if (message) setPickError(message);
      return;
    }
    setChoosing(null);
    const issue = picked.issue && uploadFailure(uploadSizeError(picked.issue), picked.file.size, RIDER_UPLOAD_LIMITS[purposeFor(kind)]);
    const upload: SlotUpload = {
      file: picked.file,
      key: newUploadKey(),
      fileId: null,
      progress: null,
      preparing: !issue,
      error: issue ? issue.message : null,
      retryable: issue ? issue.retryable : undefined,
    };
    setUploads((current) => ({ ...current, [kind]: upload }));
    if (!issue) await send(kind, upload);
  }, [choosing, send]);

  const retry = useCallback((kind: PickSlot) => {
    const upload = uploads[kind];
    if (!upload?.error || upload.retryable === false || attempts.current[kind]) return;
    const again = { ...upload, error: null, progress: upload.fileId ? 1 : null, preparing: !upload.fileId };
    setUploads((current) => ({ ...current, [kind]: again }));
    void send(kind, again);
  }, [uploads, send]);

  return {
    choosing,
    uploads,
    sending: Object.values(uploads).some(isSending),
    pickError,
    open: (kind) => {
      pickerAttempt.current = null;
      setPickError(null);
      setChoosing(kind);
    },
    cancel: () => {
      pickerAttempt.current = null;
      setChoosing(null);
    },
    pick,
    retry,
    stop: (kind) => attempts.current[kind]?.abort(),
    cameraAvailable: Platform.OS !== "web",
  };
}
