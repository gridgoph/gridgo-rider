/**
 * One upload, the way the rider's documents and payout QR are sent. The same
 * shape as gridgo-client's `lib/upload/send.ts` (gridgo-client#497).
 *
 * - A big photo is made smaller first (`preparePhoto`); a PDF never is.
 * - The request carries an `Idempotency-Key`. A retry of the same file passes
 *   the same key back in, so a GRIDGO that replays keys answers with the file
 *   it already stored. One that does not yet stores the bytes again, which is
 *   harmless: the slot binds only the newest id.
 * - Two clocks: a stalled line (no progress for 30 s while sending) is retried
 *   once automatically with the same key; the whole request has a budget
 *   sized to the file (`uploadTotalTimeoutMs`).
 *
 * `onProgress` reaching 1 means every byte left the phone. The screen then
 * says GRIDGO is checking the file (`uploadStage`), never "100%".
 */

import * as api from "@/lib/api";
import { preparePhoto, type PreparedAsset } from "@/lib/upload/compress";
import { UPLOAD_STALL_MS, uploadTotalTimeoutMs } from "@/lib/upload/policy";

export type StartedUpload = api.UploadHandle & {
  /** The idempotency key this upload sent. Pass it back in to retry the same file. */
  key: string;
};

/**
 * A fresh idempotency key: a v4 UUID from a secure random source only. With
 * none, the request goes without a key rather than with a guessable one.
 */
export function newUploadKey(): string {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const made = (require("expo-crypto") as { randomUUID?: () => string }).randomUUID?.();
    if (made) return made.toLowerCase();
  } catch {
    // No native crypto module in this runtime: try the platform's own.
  }
  try {
    const made = globalThis.crypto?.randomUUID?.();
    if (made) return made.toLowerCase();
  } catch {
    // Not a secure context.
  }
  return "";
}

export function startUpload(
  asset: PreparedAsset,
  purpose: string,
  onProgress?: (fraction: number | null) => void,
  { idempotencyKey }: { idempotencyKey?: string | null } = {},
): StartedUpload {
  const key = idempotencyKey || newUploadKey();
  let cancelled = false;
  let current: api.UploadHandle | null = null;

  const send = (file: PreparedAsset) => {
    current = api.uploadFile(file, purpose, onProgress, {
      idempotencyKey: key || undefined,
      stallMs: UPLOAD_STALL_MS,
      totalMs: uploadTotalTimeoutMs(file.size ?? asset.size),
    });
    return current.done;
  };

  const done = (async () => {
    const file = await preparePhoto(asset, purpose);
    if (cancelled) throw new api.ApiError(0, { error: "upload_cancelled" });
    try {
      return await send(file);
    } catch (error) {
      if (cancelled || api.apiErrorCode(error) !== "upload_stalled") throw error;
      // The line went quiet mid-send. Once more, same file, same key.
      onProgress?.(0);
      return await send(file);
    }
  })();

  return {
    key,
    done,
    cancel: () => {
      cancelled = true;
      current?.cancel();
    },
  };
}
