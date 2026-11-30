import { useState } from "react";
import { Platform } from "react-native";

import {
  documentPickFailure,
  documentUploadMessage,
  pickRiderDocument,
  uploadRiderDocument,
} from "@/lib/riderDocumentUpload";
import { parseLicenseExpiry, type RiderDocumentKind } from "@/lib/riderOnboarding";
import { useRiderApply } from "@/store/riderApply";
import { useSession } from "@/store/session";

export type DocumentUpload = {
  /** The slot whose source choice is open, if any. */
  choosing: RiderDocumentKind | null;
  /** The slot being sent, if any. */
  sending: RiderDocumentKind | null;
  error: string | null;
  open: (kind: RiderDocumentKind) => void;
  cancel: () => void;
  pick: (source: "camera" | "file") => Promise<void>;
  /** A browser has no camera picker of its own; the file dialog is the way in. */
  cameraAvailable: boolean;
};

/**
 * Pick → upload → attach → re-read, for the documents step and the re-upload
 * screen alike. A card turns "Added" only from the re-read, never from the
 * upload having finished.
 */
export function useDocumentUpload(options: {
  /** A re-upload keeps the licence's saved expiry and the saved description. */
  keepSaved?: boolean;
} = {}): DocumentUpload {
  const [choosing, setChoosing] = useState<RiderDocumentKind | null>(null);
  const [sending, setSending] = useState<RiderDocumentKind | null>(null);
  const [error, setError] = useState<string | null>(null);

  function target(kind: RiderDocumentKind) {
    const { draft, application } = useRiderApply.getState();
    const saved = application?.documents.find((document) => document.kind === kind);
    if (kind === "drivers_license") {
      const expiresOn = options.keepSaved && saved?.expiresOn
        ? saved.expiresOn
        : parseLicenseExpiry(draft.licenseExpiry) ?? saved?.expiresOn ?? undefined;
      return { kind, expiresOn: expiresOn ?? undefined };
    }
    if (kind === "motorcycle_photo") {
      const description = options.keepSaved && saved?.description ? saved.description : draft.description;
      return { kind, description };
    }
    return { kind };
  }

  async function pick(source: "camera" | "file") {
    const kind = choosing;
    if (!kind || sending) return;
    setError(null);
    const picked = await pickRiderDocument(kind, source);
    if (!picked.ok) {
      const message = documentPickFailure(picked.reason, kind);
      if (message) setError(message);
      return;
    }
    setChoosing(null);
    setSending(kind);
    try {
      await uploadRiderDocument(picked.file, target(kind));
      useRiderApply.getState().setPreview(kind, {
        uri: picked.file.uri,
        pdf: picked.file.mimeType === "application/pdf",
      });
    } catch (caught) {
      setError(documentUploadMessage(caught));
    } finally {
      const userId = useSession.getState().user?.id;
      if (userId) await useRiderApply.getState().load(userId);
      setSending(null);
    }
  }

  return {
    choosing,
    sending,
    error,
    open: (kind) => {
      // One document at a time: the next waits until GRIDGO has the last.
      if (sending) return;
      setError(null);
      setChoosing(kind);
    },
    cancel: () => setChoosing(null),
    pick,
    cameraAvailable: Platform.OS !== "web",
  };
}
