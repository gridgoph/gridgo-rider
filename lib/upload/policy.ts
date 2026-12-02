/**
 * The rules a rider upload follows, kept pure so they can be tested. The same
 * module as gridgo-client's `lib/upload/policy.ts` (gridgo-client#497): keep
 * the stages, clocks and copy in step across the apps.
 *
 * An upload is four honest stages: preparing (a big photo is made smaller on
 * the phone), sending (bytes leaving, with a percentage), checking (every byte
 * is sent and GRIDGO is storing and reading the file) and ready (GRIDGO
 * answered with a file id). The bar reaching the end is never success, and is
 * never shown as "100%": it is the moment the wait moves from the phone to
 * GRIDGO. See gridgo-api `docs/STORAGE_API.md`.
 */

/** No progress for this long while bytes are still going: the line is dead. */
export const UPLOAD_STALL_MS = 30_000;

const MIB = 1024 * 1024;

/** File bytes, excluding multipart framing. Keep these in step with the storage contract. */
export const RIDER_UPLOAD_LIMITS = {
  rider_verification_document: 20 * MIB,
  rider_payout_qr: 5 * MIB,
  delivery_photo: 20 * MIB,
  delivery_package_photo: 20 * MIB,
  fulfilment_proof: 200 * MIB,
  packing_photo: 200 * MIB,
  handoff_signature: 2 * MIB,
  acknowledgement_signature: 2 * MIB,
} as const;

export type RiderUploadPurpose = keyof typeof RIDER_UPLOAD_LIMITS;

export type UploadSizeIssue =
  | { code: "file_too_large"; size: number; maxBytes: number }
  | { code: "file_empty" | "upload_unreadable" };

export function uploadSizeIssue(size: number | null, maxBytes: number): UploadSizeIssue | undefined {
  if (size == null) return { code: "upload_unreadable" };
  if (size === 0) return { code: "file_empty" };
  if (size > maxBytes) return { code: "file_too_large", size, maxBytes };
  return undefined;
}

function sizeLabel(bytes: number) {
  return `${Number((bytes / MIB).toFixed(2))} MiB`;
}

export function uploadSizeMessage(size: number | null, maxBytes: number): string {
  const limit = sizeLabel(maxBytes);
  if (size == null) return `The limit for this upload is ${limit}.`;
  // A file even one byte over must not read as the same size as the limit.
  const file = size > maxBytes && sizeLabel(size) === limit
    ? `${size.toLocaleString("en")} bytes`
    : sizeLabel(size);
  return `This file is ${file}. The limit for this upload is ${limit}.`;
}

/** Local checking budget. The hosting edge can answer 524 before this expires. */
export const UPLOAD_CHECK_TIMEOUT_MS = 135_000;

/** Checking this long earns a calmer line ("Still checking…"), never a failure. */
export const UPLOAD_SLOW_CHECK_MS = 45_000;

/** The shortest whole-request budget, however small the file. */
const UPLOAD_MIN_TOTAL_MS = 90_000;
/** A slow mobile uplink, in bytes a second. */
const UPLOAD_SLOW_LINK_BYTES_PER_SECOND = 32 * 1024;

/**
 * How long one transfer may take before checking: at least 90 s, longer for
 * a big file on a slow line. A file with no known size gets the floor.
 */
export function uploadTotalTimeoutMs(bytes: number | null | undefined): number {
  if (!bytes || bytes <= 0) return UPLOAD_MIN_TOTAL_MS;
  const transfer = Math.ceil((bytes / UPLOAD_SLOW_LINK_BYTES_PER_SECOND) * 1000 * 1.5);
  return Math.max(UPLOAD_MIN_TOTAL_MS, transfer);
}

export type UploadStage = "preparing" | "sending" | "checking";

/**
 * Where a running upload is, from the last progress the transport reported.
 * Everything sent means GRIDGO is checking it; a platform that never reports
 * a total stays "sending" until the answer.
 */
export function uploadStage(progress: number | null | undefined, preparing = false): UploadStage {
  if (preparing) return "preparing";
  return progress != null && progress >= 1 ? "checking" : "sending";
}

/**
 * The one line under a running upload. Never "100%": once the bytes are sent
 * the line says what GRIDGO is doing instead.
 */
export function uploadStageLine(
  stage: UploadStage,
  progress: number | null | undefined,
  { slow = false, noun = "file" }: { slow?: boolean; noun?: string } = {},
): string {
  switch (stage) {
    case "preparing":
      return `Preparing ${noun}…`;
    case "checking":
      return slow ? "Still checking… Keep this screen open." : `Checking ${noun}…`;
    case "sending": {
      if (progress == null) return "Sending…";
      // Rounding can reach 100 before the last byte is out; hold it at 99.
      const percent = Math.min(99, Math.max(0, Math.floor(progress * 100)));
      return `Sending · ${percent}%`;
    }
  }
}

/**
 * Photo uploads made smaller on the phone before sending: a long edge of
 * 2048 px at JPEG 0.8 keeps a licence, a plate or a payout QR readable and
 * turns a 3–5 MB camera photo into roughly half a megabyte.
 *
 * Only the rider's own documents and payout QR are listed. A PDF is never
 * touched, and neither is a signature (it stays PNG).
 */
const PHOTO_PURPOSES: Record<string, number> = {
  rider_verification_document: 2048,
  rider_payout_qr: 2048,
};

export const PHOTO_JPEG_QUALITY = 0.8;

/**
 * A photo under this size is sent as it is. Re-encoding a small picture costs
 * more time on the phone than it saves on the line, and nothing may be slower
 * than it was.
 */
export const COMPRESS_MIN_BYTES = 1_000_000;

const COMPRESSIBLE_TYPES = /^image\/(jpeg|jpg|png|heic|heif|webp)$/i;
const COMPRESSIBLE_NAMES = /\.(jpe?g|png|heic|heif|webp)$/i;

export type PhotoPlan = { longEdge: number; quality: number };

/**
 * How to shrink this file before sending, or null to send it as picked.
 * HEIC is always re-encoded (GRIDGO refuses it); anything else only when it is
 * big enough for the saving to matter.
 */
export function photoPlan(
  purpose: string,
  file: { mimeType?: string | null; name?: string | null; size?: number | null },
): PhotoPlan | null {
  const longEdge = PHOTO_PURPOSES[purpose];
  if (!longEdge) return null;
  const type = (file.mimeType ?? "").toLowerCase();
  const isImage = type ? COMPRESSIBLE_TYPES.test(type) : COMPRESSIBLE_NAMES.test(file.name ?? "");
  if (!isImage) return null;
  const heic = /heic|heif/.test(type) || /\.(heic|heif)$/i.test(file.name ?? "");
  if (!heic && (file.size == null || file.size < COMPRESS_MIN_BYTES)) return null;
  return { longEdge, quality: PHOTO_JPEG_QUALITY };
}

/** The resize for an image of this shape, or null when it is already small enough. */
export function resizeTarget(
  width: number,
  height: number,
  longEdge: number,
): { width: number } | { height: number } | null {
  if (!(width > 0 && height > 0)) return null;
  if (Math.max(width, height) <= longEdge) return null;
  return width >= height ? { width: longEdge } : { height: longEdge };
}

/** The picked name with a `.jpg` ending, once the bytes are JPEG. */
export function jpegName(name: string): string {
  const base = name.replace(/\.(jpe?g|png|heic|heif|webp)$/i, "");
  return `${base || "photo"}.jpg`;
}
