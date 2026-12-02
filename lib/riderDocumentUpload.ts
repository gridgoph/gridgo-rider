import * as DocumentPicker from "expo-document-picker";
import * as ImagePicker from "expo-image-picker";
import { Platform } from "react-native";

import * as api from "@/lib/api";
import type { RiderDocumentKind } from "@/lib/riderOnboarding";
import { canPickOnWeb, pickFileOnWeb } from "@/lib/webFilePick";

/**
 * Picking and storing a rider document (gridgo-api `docs/RIDER_ONBOARDING_API.md`).
 *
 * Two server steps, as for every GRIDGO file: `POST /files` under the private
 * `rider_verification_document` purpose, then `POST /files/:id/attach` naming
 * the slot. A card only reads "Added" once the attach has answered — the
 * screen re-reads the application rather than trusting the upload.
 *
 * Bytes go through `lib/upload/send.ts` — a big photo shrunk on the phone
 * first, streamed from its URI, never read into JavaScript.
 *
 * The payout QR is picked the same way but stored under its own private
 * purpose and bound through the payout account, not a document slot.
 */

export const RIDER_DOCUMENT_PURPOSE = "rider_verification_document";
export const RIDER_PAYOUT_QR_PURPOSE = "rider_payout_qr";

/** What can be picked: a document slot, or the payout QR. */
export type PickSlot = RiderDocumentKind | "payout_qr";

/** The API's limit for each purpose. */
export const RIDER_DOCUMENT_MAX_BYTES = 20 * 1024 * 1024;
export const RIDER_PAYOUT_QR_MAX_BYTES = 5 * 1024 * 1024;

const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];

/** OR/CR and the resume may be a PDF; the photos and the QR may not. */
export function acceptsPdf(kind: PickSlot): boolean {
  return kind === "or_cr" || kind === "resume";
}

export function acceptedTypes(kind: PickSlot): string[] {
  return acceptsPdf(kind) ? [...IMAGE_TYPES, "application/pdf"] : IMAGE_TYPES;
}

export function purposeFor(kind: PickSlot): string {
  return kind === "payout_qr" ? RIDER_PAYOUT_QR_PURPOSE : RIDER_DOCUMENT_PURPOSE;
}

function maxBytes(kind: PickSlot): number {
  return kind === "payout_qr" ? RIDER_PAYOUT_QR_MAX_BYTES : RIDER_DOCUMENT_MAX_BYTES;
}

export type PickedDocument = {
  uri: string;
  name: string;
  mimeType: string;
  size: number | null;
};

export type DocumentPick =
  | { ok: true; file: PickedDocument }
  | { ok: false; reason: "cancelled" | "permission_denied" | "unavailable" | "unsupported" | "too_large" };

function normalisedType(mimeType: string | null | undefined, name: string): string {
  const type = (mimeType || "").toLowerCase();
  if (type === "image/jpg") return "image/jpeg";
  if (type) return type;
  const extension = name.split(".").pop()?.toLowerCase();
  if (extension === "pdf") return "application/pdf";
  if (extension === "png") return "image/png";
  if (extension === "webp") return "image/webp";
  return "image/jpeg";
}

function checked(file: PickedDocument, kind: PickSlot): DocumentPick {
  if (!acceptedTypes(kind).includes(file.mimeType)) return { ok: false, reason: "unsupported" };
  // A photo is made smaller on the phone before it goes (`lib/upload`), so
  // only a PDF is held to the limit as picked.
  const photo = file.mimeType.startsWith("image/") && Platform.OS !== "web";
  if (!photo && file.size != null && file.size > maxBytes(kind)) return { ok: false, reason: "too_large" };
  return { ok: true, file };
}

function fromImagePicker(result: ImagePicker.ImagePickerResult, kind: PickSlot): DocumentPick {
  if (result.canceled || !result.assets?.length) return { ok: false, reason: "cancelled" };
  const asset = result.assets[0]!;
  const mimeType = normalisedType(asset.mimeType, asset.fileName ?? "");
  const extension = mimeType === "image/png" ? "png" : mimeType === "image/webp" ? "webp" : "jpg";
  return checked(
    {
      uri: asset.uri,
      name: asset.fileName || `${kind}-${Date.now()}.${extension}`,
      mimeType,
      size: asset.fileSize ?? null,
    },
    kind,
  );
}

function fromDocumentPicker(result: DocumentPicker.DocumentPickerResult, kind: PickSlot): DocumentPick {
  if (result.canceled || !result.assets?.length) return { ok: false, reason: "cancelled" };
  const asset = result.assets[0]!;
  return checked(
    {
      uri: asset.uri,
      name: asset.name || `${kind}-${Date.now()}`,
      mimeType: normalisedType(asset.mimeType, asset.name ?? ""),
      size: asset.size ?? null,
    },
    kind,
  );
}

/**
 * Take a photo now, or choose a file already on the phone. A slot that takes
 * a PDF (OR/CR, resume) chooses through the phone's document picker, which
 * offers photos and PDFs alike; the photo-only slots choose from the photo
 * library. In a browser the file dialog is the only picker there is.
 */
export async function pickRiderDocument(
  kind: PickSlot,
  source: "camera" | "file",
): Promise<DocumentPick> {
  try {
    if (Platform.OS === "web" && canPickOnWeb()) {
      const picked = await pickFileOnWeb(acceptedTypes(kind).join(","));
      if (!picked) return { ok: false, reason: "cancelled" };
      return checked(
        {
          uri: picked.uri,
          name: picked.name,
          mimeType: normalisedType(picked.mimeType, picked.name),
          size: picked.size,
        },
        kind,
      );
    }
    if (source === "camera") {
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (!permission.granted) return { ok: false, reason: "permission_denied" };
      return fromImagePicker(
        // Full quality here: the one JPEG pass that matters is the shrink to
        // 2048 px at 0.8 just before sending (`lib/upload/policy.ts`).
        await ImagePicker.launchCameraAsync({ mediaTypes: ["images"], quality: 1, allowsEditing: false, exif: false }),
        kind,
      );
    }
    if (acceptsPdf(kind)) {
      return fromDocumentPicker(
        await DocumentPicker.getDocumentAsync({
          type: acceptedTypes(kind),
          copyToCacheDirectory: true,
          multiple: false,
        }),
        kind,
      );
    }
    return fromImagePicker(
      await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 1, allowsMultipleSelection: false }),
      kind,
    );
  } catch {
    return { ok: false, reason: "unavailable" };
  }
}

/** What to say for a pick that produced nothing. Null when the rider simply closed it. */
export function documentPickFailure(
  reason: Exclude<DocumentPick, { ok: true }>["reason"],
  kind: PickSlot,
): string | null {
  switch (reason) {
    case "cancelled":
      return null;
    case "permission_denied":
      return "GRIDGO cannot open the camera. Allow camera access in your phone settings, then try again.";
    case "unsupported":
      return acceptsPdf(kind)
        ? "GRIDGO takes a PDF or a JPEG, PNG or WebP photo. Choose another file."
        : "GRIDGO takes a JPEG, PNG or WebP photo. Choose another one.";
    case "too_large":
      return kind === "payout_qr"
        ? "That file is larger than the 5 MB GRIDGO accepts. Take a screenshot of the QR instead."
        : "That file is larger than the 20 MB GRIDGO accepts. Take a new photo instead.";
    default:
      return "The camera or your files would not open. Try again.";
  }
}

export type DocumentTarget = {
  kind: RiderDocumentKind;
  /** Driver's license front only, `YYYY-MM-DD`. */
  expiresOn?: string;
  /** Motorcycle photo only. */
  description?: string;
};

/** The attach body for one slot: the licence front carries its expiry, the motorcycle its description. */
export function attachBody(target: DocumentTarget): { riderDocumentType: string; expiresOn?: string; description?: string } {
  return {
    riderDocumentType: target.kind,
    ...(target.kind === "drivers_license" && target.expiresOn ? { expiresOn: target.expiresOn } : {}),
    ...(target.kind === "motorcycle_photo" ? { description: target.description?.trim() ?? "" } : {}),
  };
}

/** Recovery copy for a refused document, in the rider's terms. */
export function documentUploadMessage(error: unknown): string {
  if (error instanceof api.ApiError) {
    const code = (error.body as { error?: string } | null)?.error;
    switch (code) {
      case "document_expired":
        return "This license has expired. Check the expiry date on Your motorcycle.";
      case "invalid_application":
        return "Check the license expiry date and the motorcycle description, then add it again.";
      case "approval_state_conflict":
        return "Your application is with Operations now, so this document cannot change.";
      case "file_too_large":
        return "That file is larger than GRIDGO accepts. Take a new photo instead.";
      case "heic_not_supported":
      case "file_type_mismatch":
      case "content_type_not_allowed":
      case "purpose_media_type_not_allowed":
        return "GRIDGO could not read that file type. Take a photo instead.";
      default:
        break;
    }
  }
  return api.apiErrorMessage(error, "That document did not reach GRIDGO. Check your connection and try again.");
}
