import { Platform } from "react-native";

import * as api from "@/lib/api";
import { appHeaders } from "@/lib/appIdentity";

/**
 * The fast photo upload, the same four honest stages gridgo-client uses
 * (`lib/upload/policy.ts` there):
 *
 * 1. preparing — a big photo is made smaller on the phone;
 * 2. sending — bytes leaving, with a percentage;
 * 3. checking — every byte is out and GRIDGO is storing and reading the file;
 * 4. ready — GRIDGO answered `201` with a file id.
 *
 * The bar reaching the end is never success and never shown as "100%": it is
 * the moment the wait moves from the phone to GRIDGO (gridgo-api
 * `docs/STORAGE_API.md`). A failure keeps the picked photo, so Try again sends
 * the same picture under the same Idempotency-Key without the picker.
 */

export type UploadStage = "preparing" | "sending" | "checking";

export type PickedPhoto = {
  uri: string;
  name: string;
  mimeType: string;
  size: number | null;
  width?: number | null;
  height?: number | null;
};

/** No upload may take longer than this, however small the file. */
const UPLOAD_MIN_TOTAL_MS = 90_000;
/** A slow mobile uplink, in bytes a second. */
const UPLOAD_SLOW_LINK_BYTES_PER_SECOND = 32 * 1024;

/** How long one upload may take from send to answer: at least 90 s, longer for a big file on a slow line. */
export function uploadTotalTimeoutMs(bytes: number | null | undefined): number {
  if (!bytes || bytes <= 0) return UPLOAD_MIN_TOTAL_MS;
  const transfer = Math.ceil((bytes / UPLOAD_SLOW_LINK_BYTES_PER_SECOND) * 1000 * 1.5);
  return Math.max(UPLOAD_MIN_TOTAL_MS, transfer);
}

/** Everything sent means GRIDGO is checking it; a platform that never reports a total stays "sending". */
export function uploadStage(progress: number | null | undefined, preparing = false): UploadStage {
  if (preparing) return "preparing";
  return progress != null && progress >= 1 ? "checking" : "sending";
}

/** The one line under a running upload. Never "100%". */
export function uploadStageLine(stage: UploadStage, progress: number | null | undefined): string {
  switch (stage) {
    case "preparing":
      return "Preparing photo…";
    case "checking":
      return "Checking photo…";
    case "sending": {
      if (progress == null) return "Sending…";
      // Rounding can reach 100 before the last byte is out; hold it at 99.
      const percent = Math.min(99, Math.max(0, Math.floor(progress * 100)));
      return `Sending · ${percent}%`;
    }
  }
}

/** A long edge of 2048 px at JPEG 0.8 keeps a QR readable and turns a 3–5 MB camera photo into about half a megabyte. */
export const PHOTO_LONG_EDGE = 2048;
export const PHOTO_JPEG_QUALITY = 0.8;
/** A photo under this size is sent as it is: re-encoding a small picture costs more than it saves. */
export const COMPRESS_MIN_BYTES = 1_000_000;

/** True when this photo is worth making smaller before it is sent. HEIC is always re-encoded (GRIDGO refuses it). */
export function shouldShrink(photo: Pick<PickedPhoto, "mimeType" | "name" | "size" | "width" | "height">): boolean {
  const type = photo.mimeType.toLowerCase();
  const heic = /heic|heif/.test(type) || /\.(heic|heif)$/i.test(photo.name);
  if (heic) return true;
  if (!/^image\/(jpeg|jpg|png|webp)$/.test(type)) return false;
  const big = photo.size != null && photo.size >= COMPRESS_MIN_BYTES;
  const wide = Math.max(photo.width ?? 0, photo.height ?? 0) > PHOTO_LONG_EDGE;
  return big || wide;
}

/** The resize for an image of this shape, or null when it is already small enough. */
export function resizeTarget(
  width: number,
  height: number,
  longEdge: number = PHOTO_LONG_EDGE,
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

type ImageManipulatorModule = typeof import("expo-image-manipulator");

function imageManipulator(): ImageManipulatorModule | null {
  // A browser upload is not the slow path, and the native module is not there.
  if (Platform.OS === "web") return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { requireOptionalNativeModule } = require("expo-modules-core") as {
      requireOptionalNativeModule: (name: string) => unknown;
    };
    // An installed app built before this module shipped sends the photo as picked.
    if (!requireOptionalNativeModule("ExpoImageManipulator")) return null;
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require("expo-image-manipulator") as ImageManipulatorModule;
  } catch {
    return null;
  }
}

/** A retry of the same picked photo reuses the smaller copy already made. */
const prepared = new Map<string, PickedPhoto>();

/**
 * Make a big photo smaller on the phone. Anything that goes wrong here sends
 * the photo as picked: a photo that could not be shrunk is still a photo
 * GRIDGO can take.
 */
export async function preparePhoto(photo: PickedPhoto): Promise<PickedPhoto> {
  if (!shouldShrink(photo)) return photo;
  const cached = prepared.get(photo.uri);
  if (cached) return cached;
  const manipulator = imageManipulator();
  if (!manipulator) return photo;
  try {
    const { ImageManipulator, SaveFormat } = manipulator;
    const context = ImageManipulator.manipulate(photo.uri);
    const target =
      photo.width && photo.height ? resizeTarget(photo.width, photo.height) : null;
    if (target) context.resize(target);
    const image = await context.renderAsync();
    const saved = await image.saveAsync({ compress: PHOTO_JPEG_QUALITY, format: SaveFormat.JPEG });
    const result: PickedPhoto = {
      uri: saved.uri,
      name: jpegName(photo.name),
      mimeType: "image/jpeg",
      size: null,
      width: saved.width,
      height: saved.height,
    };
    prepared.set(photo.uri, result);
    return result;
  } catch {
    return photo;
  }
}

/** Test hook: forget the smaller copies made so far. */
export function forgetPreparedPhotos(): void {
  prepared.clear();
}

export type UploadOptions = {
  purpose: string;
  idempotencyKey: string;
  onProgress?: (fraction: number) => void;
  /** Set by the caller to abandon the upload; the promise then rejects. */
  signal?: { aborted: boolean; onabort?: (() => void) | null };
};

/** A failed upload, with the server's error code when it gave one. */
export class PhotoUploadError extends Error {
  code: string | null;
  status: number | null;
  constructor(message: string, code: string | null = null, status: number | null = null) {
    super(message);
    this.name = "PhotoUploadError";
    this.code = code;
    this.status = status;
  }
}

/**
 * `POST /files` with progress. The bytes stream from the file through
 * XMLHttpRequest — never read into JavaScript on a phone — and only a `201`
 * carrying `file.fileId` is success.
 */
export async function uploadPhoto(photo: PickedPhoto, options: UploadOptions): Promise<string> {
  const token = await api.resolveBearer();
  if (!token) throw new PhotoUploadError("Sign in again to send this photo.", "unauthorized", 401);
  const form = new FormData();
  form.append("purpose", options.purpose);
  if (Platform.OS === "web") {
    const blob = await (await fetch(photo.uri)).blob();
    form.append("file", blob, photo.name);
  } else {
    form.append("file", { uri: photo.uri, name: photo.name, type: photo.mimeType } as unknown as Blob);
  }

  const response = await new Promise<{ status: number; text: string }>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${api.getApiBase()}/files`);
    xhr.timeout = uploadTotalTimeoutMs(photo.size);
    xhr.setRequestHeader("Accept", "application/json");
    xhr.setRequestHeader("Authorization", `Bearer ${token}`);
    xhr.setRequestHeader("X-GRIDGO-Role", "rider");
    xhr.setRequestHeader("Idempotency-Key", options.idempotencyKey);
    for (const [name, value] of Object.entries(appHeaders())) xhr.setRequestHeader(name, value);
    if (xhr.upload && options.onProgress) {
      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable && event.total > 0) options.onProgress?.(event.loaded / event.total);
      };
    }
    xhr.onload = () => resolve({ status: xhr.status, text: xhr.responseText });
    xhr.onerror = () => reject(new PhotoUploadError("The photo did not reach GRIDGO. Move to a spot with signal and try again."));
    xhr.ontimeout = () => reject(new PhotoUploadError("The photo took too long to send. Move to a spot with signal and try again."));
    xhr.onabort = () => reject(new PhotoUploadError("The upload was stopped.", "aborted"));
    if (options.signal) {
      if (options.signal.aborted) {
        reject(new PhotoUploadError("The upload was stopped.", "aborted"));
        return;
      }
      options.signal.onabort = () => xhr.abort();
    }
    xhr.send(form);
  });

  type UploadBody = { file?: { fileId?: string }; error?: string };
  let body: UploadBody | null;
  try {
    body = JSON.parse(response.text) as UploadBody;
  } catch {
    body = null;
  }
  if (response.status === 201 && body?.file?.fileId) return body.file.fileId;
  api.reportUpdateRequired(response.status, body);
  const code = typeof body?.error === "string" ? body.error : null;
  throw new PhotoUploadError(uploadErrorMessage(code, response.status), code, response.status);
}

/** A refusal from `POST /files`, said so the rider knows what to do next. Never the raw code. */
export function uploadErrorMessage(code: string | null, status: number): string {
  switch (code) {
    case "heic_not_supported":
    case "file_type_mismatch":
    case "content_type_not_allowed":
    case "purpose_media_type_not_allowed":
      return "GRIDGO takes a JPEG, PNG or WebP picture. Take a screenshot of the QR and choose that.";
    case "file_too_large":
      return "That picture is too large. Take a screenshot of the QR and choose that.";
    case "file_empty":
    case "file_required":
    case "invalid_multipart":
      return "The picture did not arrive in one piece. Try again.";
    case "unauthorized":
      return "Your session has expired. Sign in again, then send the picture.";
    case "app_update_required":
      return "Update GRIDGO to send this picture.";
    case "minio_unavailable":
    case "storage_initializing":
      return "GRIDGO cannot store pictures right now. Try again in a few minutes.";
    default:
      return status >= 500
        ? "GRIDGO could not store the picture. Try again in a moment."
        : "The picture was not accepted. Try again.";
  }
}
