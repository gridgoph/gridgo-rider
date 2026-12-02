import { ApiError, apiErrorCode } from "@/lib/api";
import { uploadSizeMessage, type UploadSizeIssue } from "@/lib/upload/policy";

export function uploadSizeError(issue: UploadSizeIssue): ApiError {
  if (issue.code === "file_too_large") {
    return new ApiError(413, { error: issue.code, size: issue.size, maxBytes: issue.maxBytes });
  }
  return new ApiError(400, { error: issue.code });
}

/** Size, transport and pending-key refusals shared by documents and trip evidence. */
export function uploadFailure(error: unknown, size: number | null, purposeLimit: number) {
  if (!(error instanceof ApiError)) return null;
  const code = apiErrorCode(error);
  if (error.status === 413) {
    if (code !== "file_too_large") {
      return {
        code: "upload_gateway_limit",
        message: "The connection cannot carry a file this large. Choose a smaller file.",
        retryable: false,
      };
    }
    const body = error.body as { size?: unknown; maxBytes?: unknown };
    const limit = typeof body.maxBytes === "number" && Number.isSafeInteger(body.maxBytes) && body.maxBytes > 0
      ? body.maxBytes
      : purposeLimit;
    const fileSize = typeof body.size === "number" ? body.size : size;
    return { code, message: uploadSizeMessage(fileSize, limit), retryable: false };
  }
  if (error.status === 524) {
    return {
      code: "upload_unconfirmed",
      message: "The server took too long to confirm this file. Try again to check the same upload.",
      retryable: true,
    };
  }
  switch (code) {
    case "file_empty":
      return { code, message: "This file is empty. Choose another file.", retryable: false };
    case "upload_unreadable":
      return { code, message: "GRIDGO could not read this file. Choose another file.", retryable: false };
    case "upload_in_progress":
      return { code, message: "GRIDGO is still checking this file. Wait a moment, then try again.", retryable: true };
    case "upload_stalled":
    case "upload_network":
      return { code, message: "The connection dropped. Your file is kept. Try again.", retryable: true };
    case "upload_timeout":
      return { code, message: "Sending took too long. Your file is kept. Try again.", retryable: true };
    case "upload_unconfirmed":
      return { code, message: "GRIDGO has yet to confirm this file. Try again to check the same upload.", retryable: true };
    case "upload_cancelled":
      return { code, message: "Upload stopped. Your file is kept.", retryable: true };
    default:
      return null;
  }
}
