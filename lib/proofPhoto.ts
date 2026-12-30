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
    // Best-effort cleanup of a partial file created by this operation.
  }
}

let captureSeq = 0;
const reservedDestUris = new Set<string>();

function numberedCacheName(fileName: string, seq: number): string {
  const dot = fileName.lastIndexOf(".");
  const stem = dot > 0 ? fileName.slice(0, dot) : fileName;
  const ext = dot > 0 ? fileName.slice(dot) : "";
  return `${stem}-${seq}${ext}`;
}

function fileExistsSafe(file: File): boolean {
  try {
    return file.exists;
  } catch {
    return false;
  }
}

/**
 * Allocate a fresh cache destination that does not exist on disk and is not
 * reserved by another in-flight capture, so separate captures never overwrite
 * or delete an earlier valid file.
 */
function allocateCaptureDest(fileName: string): File {
  for (let attempt = 0; attempt < 64; attempt += 1) {
    const candidateName = attempt === 0 ? fileName : numberedCacheName(fileName, ++captureSeq);
    const candidate = new File(Paths.cache, candidateName);
    if (!candidate.uri.startsWith("file:")) {
      throw new Error("unreadable_capture");
    }
    if (!reservedDestUris.has(candidate.uri) && !fileExistsSafe(candidate)) {
      reservedDestUris.add(candidate.uri);
      return candidate;
    }
  }
  throw new Error("unreadable_capture");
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
 * falling back to `copyAsync`, and allocate a distinct unused destination per
 * capture so concurrent or repeated captures never race into
 * `Destination already exists` or overwrite/delete an earlier valid capture.
 */
export async function persistCaptureUri(uri: string, fileName: string): Promise<string> {
  const requested = new File(Paths.cache, fileName);
  if (!requested.uri.startsWith("file:")) {
    throw new Error("unreadable_capture");
  }
  if (uri === requested.uri && cacheFileReady(requested)) return requested.uri;

  const dest = allocateCaptureDest(fileName);
  const destUri = dest.uri;

  try {
    try {
      const source = new File(uri);
      if (source.exists) {
        await source.copy(dest);
        if (cacheFileReady(dest)) return destUri;
        removeIfExists(dest);
      }
    } catch {
      removeIfExists(dest);
      // content:// or a failed File.copy falls through to the resolver copy.
    }

    try {
      await copyAsync({ from: uri, to: destUri });
      if (cacheFileReady(dest)) return destUri;
      removeIfExists(dest);
    } catch {
      removeIfExists(dest);
      // The URI could not be opened for a native copy.
    }

    throw new Error("unreadable_capture");
  } finally {
    reservedDestUris.delete(destUri);
  }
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
