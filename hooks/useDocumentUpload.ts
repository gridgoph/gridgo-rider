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
  dismiss: (kind: PickSlot) => void;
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
  const cancels = useRef<Partial<Record<PickSlot, () => void>>>({});
  const optionsRef = useRef(options);
  useEffect(() => {
    optionsRef.current = options;
  });

  // Leaving the screen stops what is still going; nothing reports to a screen that is gone.
  useEffect(() => () => {
    for (const cancel of Object.values(cancels.current)) cancel?.();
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
    let fileId = upload.fileId;
    try {
      if (!fileId) {
        const started = startUpload(
          { uri: upload.file.uri, name: upload.file.name, mimeType: upload.file.mimeType, size: upload.file.size },
          purposeFor(kind),
          (progress) => patch(kind, { progress, preparing: false }),
          { idempotencyKey: upload.key },
        );
        cancels.current[kind] = started.cancel;
        patch(kind, { preparing: false });
        fileId = (await started.done).fileId;
        patch(kind, { fileId, progress: 1 });
      }
      if (kind === "payout_qr") {
        optionsRef.current.onPayoutStored?.(fileId, upload.file);
        patch(kind, null);
        return;
      }
      await api.attachRiderDocument(fileId, attachBody(target(kind)));
      useRiderApply.getState().setPreview(kind, {
        uri: upload.file.uri,
        pdf: upload.file.mimeType === "application/pdf",
      });
      const userId = useSession.getState().user?.id;
      if (userId) await useRiderApply.getState().load(userId);
      patch(kind, null);
    } catch (caught) {
      // A refused bind of a stored file: forget the file only when GRIDGO
      // says it cannot be used again; otherwise Try again binds the same one.
      const code = api.apiErrorCode(caught);
      const unusable = ["file_already_attached", "file_not_ready", "file_not_found"].includes(code ?? "");
      patch(kind, { error: documentUploadMessage(caught), fileId: unusable ? null : fileId });
      const userId = useSession.getState().user?.id;
      if (userId && fileId) void useRiderApply.getState().load(userId);
    } finally {
      delete cancels.current[kind];
    }
  }, [patch, target]);

  const pick = useCallback(async (source: "camera" | "file") => {
    const kind = choosing;
    if (!kind) return;
    setPickError(null);
    const picked = await pickRiderDocument(kind, source);
    if (!picked.ok) {
      const message = documentPickFailure(picked.reason, kind);
      if (message) setPickError(message);
      return;
    }
    setChoosing(null);
    cancels.current[kind]?.();
    // The key is made once per picked file and kept for every retry of it.
    const upload: SlotUpload = {
      file: picked.file,
      key: newUploadKey(),
      fileId: null,
      progress: null,
      preparing: true,
      error: null,
    };
    setUploads((current) => ({ ...current, [kind]: upload }));
    await send(kind, upload);
  }, [choosing, send]);

  const retry = useCallback((kind: PickSlot) => {
    const upload = uploads[kind];
    if (!upload || !upload.error) return;
    const again = { ...upload, error: null, progress: upload.fileId ? 1 : null, preparing: !upload.fileId };
    setUploads((current) => ({ ...current, [kind]: again }));
    void send(kind, again);
  }, [uploads, send]);

  const dismiss = useCallback((kind: PickSlot) => {
    cancels.current[kind]?.();
    patch(kind, null);
  }, [patch]);

  return {
    choosing,
    uploads,
    sending: Object.values(uploads).some(isSending),
    pickError,
    open: (kind) => {
      setPickError(null);
      setChoosing(kind);
    },
    cancel: () => setChoosing(null),
    pick,
    retry,
    dismiss,
    cameraAvailable: Platform.OS !== "web",
  };
}
