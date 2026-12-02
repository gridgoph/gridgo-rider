import * as api from "@/lib/api";
import { preparePhoto, type PreparedAsset } from "@/lib/upload/compress";
import { uploadSizeError } from "@/lib/upload/failure";
import {
  RIDER_UPLOAD_LIMITS,
  UPLOAD_CHECK_TIMEOUT_MS,
  UPLOAD_STALL_MS,
  uploadSizeIssue,
  uploadTotalTimeoutMs,
  type RiderUploadPurpose,
} from "@/lib/upload/policy";
import { uploadAssetSize } from "@/lib/upload/size";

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

/** Prepare once, then retry with the same payload and key. */
export function startUpload(
  asset: PreparedAsset,
  purpose: RiderUploadPurpose,
  onProgress?: (fraction: number | null) => void,
  { idempotencyKey }: { idempotencyKey?: string | null } = {},
): StartedUpload {
  const key = idempotencyKey || newUploadKey();
  const controller = new AbortController();
  const cancelled = new api.ApiError(0, { error: "upload_cancelled" });
  let current: api.UploadHandle | null = null;

  const checkSize = (file: PreparedAsset) => {
    const size = uploadAssetSize(file);
    const issue = uploadSizeIssue(size, RIDER_UPLOAD_LIMITS[purpose]);
    if (issue) throw uploadSizeError(issue);
    return size!;
  };

  const run = async () => {
    const size = checkSize(asset);
    const file = await preparePhoto(asset, purpose);
    const finalSize = file === asset ? size : checkSize(file);
    if (controller.signal.aborted) throw cancelled;
    onProgress?.(0);
    let retriesLeft = 3;
    let retryStall = true;
    for (;;) {
      if (controller.signal.aborted) throw cancelled;
      current = api.uploadFile({ ...file, size: finalSize }, purpose, onProgress, {
        idempotencyKey: key || undefined,
        stallMs: UPLOAD_STALL_MS,
        totalMs: uploadTotalTimeoutMs(finalSize),
        checkingMs: UPLOAD_CHECK_TIMEOUT_MS,
      });
      try {
        return await current.done;
      } catch (error) {
        if (controller.signal.aborted) throw cancelled;
        const code = api.apiErrorCode(error);
        if (code === "file_too_large" && error instanceof api.ApiError && error.status === 413) {
          throw new api.ApiError(413, { ...(error.body as Record<string, unknown>), size: finalSize });
        }
        if (code === "upload_stalled" && retryStall) {
          retryStall = false;
        } else if (code === "upload_in_progress" && error instanceof api.ApiError && retriesLeft > 0) {
          const delay = error.retryAfterMs ?? 1000;
          if (delay > 30_000) throw error;
          retriesLeft -= 1;
          onProgress?.(1);
          await waitForRetry(delay, controller.signal);
        } else {
          throw error;
        }
        onProgress?.(0);
      } finally {
        current = null;
      }
    }
  };

  return {
    key,
    done: run(),
    cancel: () => {
      controller.abort();
      current?.cancel();
    },
  };
}

function waitForRetry(delay: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(finish, delay);
    signal.addEventListener("abort", finish, { once: true });
  });
}
