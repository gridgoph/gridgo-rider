import * as ImagePicker from "expo-image-picker";
import { useCallback, useEffect, useRef, useState } from "react";

import { newIdempotencyKey } from "@/lib/cash";
import {
  PhotoUploadError,
  preparePhoto,
  uploadPhoto,
  uploadStage,
  type PickedPhoto,
  type UploadStage,
} from "@/lib/photoUpload";
import { PAYOUT_QR_MAX_BYTES, PAYOUT_QR_PURPOSE } from "@/lib/riderPayoutAccount";

export type QrUploadPhase = "idle" | "working" | "ready" | "failed";

export type QrUpload = {
  phase: QrUploadPhase;
  /** Where a running upload is; null unless `working`. */
  stage: UploadStage | null;
  progress: number | null;
  /** The picture on this phone, drawn while it travels and after it fails. */
  photo: PickedPhoto | null;
  /** GRIDGO's id for the picture, only once it answered 201. */
  fileId: string | null;
  error: string | null;
};

const IDLE: QrUpload = { phase: "idle", stage: null, progress: null, photo: null, fileId: null, error: null };
const TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"]);

function asPhoto(result: ImagePicker.ImagePickerResult): PickedPhoto | null {
  if (result.canceled || !result.assets?.length) return null;
  const asset = result.assets[0]!;
  const mimeType = (asset.mimeType === "image/jpg" ? "image/jpeg" : asset.mimeType) || "image/jpeg";
  const extension = mimeType === "image/png" ? "png" : mimeType === "image/webp" ? "webp" : "jpg";
  return {
    uri: asset.uri,
    name: asset.fileName || `payout-qr-${Date.now()}.${extension}`,
    mimeType,
    size: asset.fileSize ?? null,
    width: asset.width || null,
    height: asset.height || null,
  };
}

/**
 * The payout QR picture: picked, made smaller on the phone, sent with its
 * progress, and held as a file id only once GRIDGO stored it.
 *
 * One Idempotency-Key per picked picture, kept across Try again, so a retry
 * after a lost reply names the same upload. A new pick starts a new key and
 * drops the old id. In memory only: the camera cache can be reclaimed.
 */
export function usePayoutQrUpload() {
  const [state, setState] = useState<QrUpload>(IDLE);
  const generation = useRef(0);
  const key = useRef<string | null>(null);
  const abort = useRef<{ aborted: boolean; onabort?: (() => void) | null } | null>(null);

  useEffect(
    () => () => {
      ++generation.current;
      if (abort.current) {
        abort.current.aborted = true;
        abort.current.onabort?.();
      }
    },
    [],
  );

  const send = useCallback(async (photo: PickedPhoto) => {
    const mine = ++generation.current;
    const signal: { aborted: boolean; onabort?: (() => void) | null } = { aborted: false };
    abort.current = signal;
    key.current ??= newIdempotencyKey("payout-qr");
    const live = () => mine === generation.current;
    setState({ phase: "working", stage: "preparing", progress: null, photo, fileId: null, error: null });
    try {
      const prepared = await preparePhoto(photo);
      if (!live()) return;
      if (prepared.size != null && prepared.size > PAYOUT_QR_MAX_BYTES) {
        throw new PhotoUploadError("That picture is larger than the 5 MB GRIDGO takes. Take a screenshot of the QR and choose that.");
      }
      setState((current) => ({ ...current, stage: "sending", progress: 0 }));
      const fileId = await uploadPhoto(prepared, {
        purpose: PAYOUT_QR_PURPOSE,
        idempotencyKey: key.current,
        signal,
        onProgress: (fraction) => {
          if (!live()) return;
          setState((current) => ({ ...current, stage: uploadStage(fraction), progress: fraction }));
        },
      });
      if (!live()) return;
      setState({ phase: "ready", stage: null, progress: null, photo, fileId, error: null });
    } catch (e) {
      if (!live()) return;
      setState({
        phase: "failed",
        stage: null,
        progress: null,
        photo,
        fileId: null,
        error: e instanceof Error && e.message ? e.message : "The picture did not reach GRIDGO. Try again.",
      });
    }
  }, []);

  const pick = useCallback(
    async (source: "camera" | "library") => {
      try {
        if (source === "camera") {
          const permission = await ImagePicker.requestCameraPermissionsAsync();
          if (!permission.granted) {
            setState((current) => ({
              ...current,
              error: "GRIDGO cannot open the camera. Allow camera access in your phone settings, or choose a screenshot instead.",
            }));
            return;
          }
        }
        const result =
          source === "camera"
            ? await ImagePicker.launchCameraAsync({ mediaTypes: ["images"], quality: 0.8, allowsEditing: false, exif: false })
            : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 1, allowsMultipleSelection: false });
        const photo = asPhoto(result);
        if (!photo) return;
        if (!TYPES.has(photo.mimeType)) {
          setState((current) => ({ ...current, error: "GRIDGO takes a JPEG, PNG or WebP picture. Choose another one." }));
          return;
        }
        key.current = null;
        await send(photo);
      } catch {
        setState((current) => ({
          ...current,
          error:
            source === "camera"
              ? "The camera would not start on this phone. Choose a screenshot of the QR instead."
              : "Your photos would not open. Try again.",
        }));
      }
    },
    [send],
  );

  const retry = useCallback(() => {
    if (state.photo) void send(state.photo);
  }, [send, state.photo]);

  /** Forget the upload (the account was saved, or the rider started again). */
  const reset = useCallback(() => {
    ++generation.current;
    key.current = null;
    setState(IDLE);
  }, []);

  /** GRIDGO refused the stored id on save: keep the picture, send it again under a new key. */
  const refused = useCallback((message: string) => {
    ++generation.current;
    key.current = null;
    setState((current) => ({ ...current, phase: current.photo ? "failed" : "idle", fileId: null, error: message }));
  }, []);

  return { ...state, pick, retry, reset, refused };
}
