import { File, Paths } from "expo-file-system";
import { copyAsync } from "expo-file-system/legacy";
import * as ImagePicker from "expo-image-picker";

import {
  evidenceFileName,
  UNREADABLE_CAPTURE_MESSAGE,
  type ProofEvidence,
} from "@/lib/proofEvidence";

import { localFileSize } from "@/lib/upload/size";

export type CaptureStep = "pickup" | "packing" | "delivery" | "package" | "failed-attempt";

/**
 * Why a capture produced nothing. The rider needs a different next step for
 * each, so "it didn't work" is not an acceptable answer.
 */
export type CaptureOutcome =
  | { ok: true; evidence: ProofEvidence }
  | { ok: false; reason: "cancelled" }
  | { ok: false; reason: "permission_denied" }
  | { ok: false; reason: "camera_unavailable" }
  | { ok: false; reason: "unreadable" };

function cacheFileReady(file: File): boolean {
  try {
    return file.uri.startsWith("file:") && file.exists;
  } catch {
    return false;
  }
}

function removeIfExists(file: File): void {
  try {
    if (file.exists) file.delete();
  } catch {
    // Best-effort cleanup before or after a copy attempt.
  }
}

const inFlightByDest = new Map<string, Promise<unknown>>();

function serializedByDest<T>(destUri: string, work: () => Promise<T>): Promise<T> {
  const previous = inFlightByDest.get(destUri);
  const run = (previous ? previous.catch(() => {}) : Promise.resolve()).then(work);
  const settled = run.then(
    () => {
      if (inFlightByDest.get(destUri) === settled) inFlightByDest.delete(destUri);
    },
    () => {
      if (inFlightByDest.get(destUri) === settled) inFlightByDest.delete(destUri);
    },
  );
  inFlightByDest.set(destUri, settled);
  return run;
}

/**
 * Copy a capture into app cache as a real `file://` the upload stack can open.
 *
 * Camera URIs on Android 14+ are often `content://` grants. The File class
 * reports those as missing and cannot copy them, and `fetch` cannot read them
 * either. Returning the original URI made the send fail on the phone while the
 * rider was told the connection dropped. `copyAsync` opens the grant through
 * the system content resolver.
 *
 * In Expo SDK 57 `File.copy()` returns a `Promise<void>`: always await it before
 * falling back to `copyAsync`, and serialize concurrent writes to the same cache
 * path so two copies never race into `Destination already exists`.
 */
export async function persistCaptureUri(uri: string, fileName: string): Promise<string> {
  const dest = new File(Paths.cache, fileName);
  const destUri = dest.uri;
  if (!destUri.startsWith("file:")) {
    throw new Error("unreadable_capture");
  }
  if (uri === destUri && cacheFileReady(dest)) return destUri;

  return serializedByDest(destUri, async () => {
    if (uri === destUri && cacheFileReady(dest)) return destUri;

    try {
      const source = new File(uri);
      if (source.exists) {
        removeIfExists(dest);
        await source.copy(dest);
        if (cacheFileReady(dest)) return dest.uri;
        removeIfExists(dest);
      }
    } catch {
      removeIfExists(dest);
      // content:// or a failed File.copy falls through to the resolver copy.
    }

    try {
      removeIfExists(dest);
      await copyAsync({ from: uri, to: destUri });
      if (cacheFileReady(dest)) return dest.uri;
      removeIfExists(dest);
    } catch {
      removeIfExists(dest);
      // The URI could not be opened for a native copy.
    }

    throw new Error("unreadable_capture");
  });
}

/**
 * Capture a proof photo with the device camera.
 *
 * The MIME type is taken from the picker and passed through untouched: iOS
 * reports these unreliably and the server is the one that decides what it
 * accepts, so guessing here only rejects files that would have been fine.
 */
export async function captureProofPhoto(step: CaptureStep): Promise<CaptureOutcome> {
  let permission: ImagePicker.PermissionResponse;
  try {
    permission = await ImagePicker.requestCameraPermissionsAsync();
  } catch {
    return { ok: false, reason: "camera_unavailable" };
  }
  if (!permission.granted) {
    return { ok: false, reason: "permission_denied" };
  }

  let result: ImagePicker.ImagePickerResult;
  try {
    result = await ImagePicker.launchCameraAsync({
      mediaTypes: ["images"],
      quality: 0.6,
      allowsEditing: false,
      exif: false,
    });
  } catch {
    return { ok: false, reason: "camera_unavailable" };
  }

  if (result.canceled || !result.assets?.length) {
    return { ok: false, reason: "cancelled" };
  }

  const asset = result.assets[0]!;
  const extension =
    asset.fileName?.split(".").pop()?.toLowerCase() ||
    (asset.mimeType?.includes("png") ? "png" : "jpg");
  const capturedAtMs = Date.now();
  const fileName = evidenceFileName(step, "photo", capturedAtMs, extension);
  let uri: string;
  try {
    uri = await persistCaptureUri(asset.uri, fileName);
  } catch {
    return { ok: false, reason: "unreadable" };
  }

  return {
    ok: true,
    evidence: {
      kind: "photo",
      uri,
      fileName,
      mimeType: asset.mimeType || (extension === "png" ? "image/png" : "image/jpeg"),
      capturedAt: new Date(capturedAtMs).toISOString(),
      sizeBytes: asset.fileSize ?? localFileSize(uri),
    },
  };
}

/** Copy for each way a capture can fail, with the recovery in the sentence. */
export function captureFailureMessage(
  reason: Exclude<CaptureOutcome, { ok: true }>["reason"],
): string {
  switch (reason) {
    case "cancelled":
      return "No photo taken. Open the camera again, or capture a signature instead.";
    case "permission_denied":
      return "GRIDGO cannot open the camera. Allow camera access in your phone settings, or capture a signature instead.";
    case "camera_unavailable":
      return "The camera would not start on this phone. Capture a signature instead.";
    case "unreadable":
      return UNREADABLE_CAPTURE_MESSAGE;
  }
}

/** Wrap a rendered signature file as evidence. */
export async function signatureEvidence(
  uri: string,
  capturedAtMs: number,
  step: CaptureStep = "delivery",
): Promise<ProofEvidence> {
  const fileName = evidenceFileName(step, "signature", capturedAtMs, "png");
  const persisted = await persistCaptureUri(uri, fileName);
  return {
    kind: "signature",
    uri: persisted,
    fileName,
    mimeType: "image/png",
    capturedAt: new Date(capturedAtMs).toISOString(),
    sizeBytes: localFileSize(persisted),
  };
}

/** The supplier's signature from the pad at the shop counter, as evidence. */
export function handoffSignatureEvidence(uri: string): Promise<ProofEvidence> {
  return signatureEvidence(uri, Date.now(), "pickup");
}

/** The receiving person's signature on the digital acknowledgement receipt, as evidence. */
export function receiptSignatureEvidence(uri: string): Promise<ProofEvidence> {
  return signatureEvidence(uri, Date.now(), "delivery");
}
