import * as WebBrowser from "expo-web-browser";
import { ExternalLink, FileImage, FileText } from "lucide-react-native";
import { memo, useCallback, useEffect, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";

import { ArtworkPreview } from "@/components/ArtworkPreview";
import { SkeletonBlock } from "@/components/Skeleton";
import { useThemeColors } from "@/hooks/useTheme";
import { getFile, getDownloadUrl, type Order, type StoredFile } from "@/lib/api";
import { describeArtwork, isArtworkImage, readOrderArtwork, orderArtwork, type ArtworkReference, type PreviewLink } from "@/lib/orderArtwork";

/** All production files, each with independent loading and recovery. */
export const ArtworkPanel = memo(function ArtworkPanel({ order }: { order: Order }) {
  const files = orderArtwork(order);
  if (!files.length) {
    return <Text className="text-body text-text-secondary">{order.artworkName
      ? `“${order.artworkName}” is recorded, but no stored file is available. Ask Operations for the production file.`
      : "No artwork or reference picture is attached yet. Ask Operations for the production file."}</Text>;
  }
  return <View className="gap-3">{files.map((file) => (
    <ArtworkFile key={`${order.id}:${file.fileId}`} orderId={order.id} reference={file} />
  ))}</View>;
});

type FileState =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "ready"; file: StoredFile; preview: PreviewLink | null };

function ArtworkFile({ orderId, reference }: { orderId: string; reference: ArtworkReference }) {
  const colors = useThemeColors();
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<FileState>({ kind: "loading" });
  const [previewFailed, setPreviewFailed] = useState(false);
  const [opening, setOpening] = useState(false);
  const [openError, setOpenError] = useState<string | null>(null);
  const openingRef = useRef(false);
  const mounted = useRef(false);
  const { fileId, kind } = reference;
  const onPreviewFailed = useCallback(() => setPreviewFailed(true), []);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    let current = true;
    async function load() {
      try {
        const loaded = await readOrderArtwork({ fileId, kind }, orderId, { getFile, getDownloadUrl });
        if (current) setState({ kind: "ready", ...loaded });
      } catch {
        if (current) setState({ kind: "error", message: "This attachment could not load. Retry, or ask Operations to check file access." });
      }
    }
    void load();
    return () => { current = false; };
  }, [fileId, orderId, kind, attempt]);

  function retry() {
    setState({ kind: "loading" });
    setPreviewFailed(false);
    setOpenError(null);
    setAttempt((value) => value + 1);
  }

  async function open() {
    if (state.kind !== "ready" || openingRef.current) return;
    openingRef.current = true;
    setOpening(true);
    setOpenError(null);
    try {
      // Fetch a fresh capability for every open, including PDF/Photoshop files.
      const link = await getDownloadUrl(fileId);
      if (mounted.current) await WebBrowser.openBrowserAsync(link.url);
    } catch {
      if (mounted.current) setOpenError("The file could not open. Check your connection and try Open file again.");
    } finally {
      openingRef.current = false;
      if (mounted.current) setOpening(false);
    }
  }

  const file = state.kind === "ready" ? state.file : null;
  const image = Boolean(file && isArtworkImage(file));
  return (
    <View className="overflow-hidden rounded-card border border-outline bg-surface">
      <View className="h-44 items-center justify-center bg-surface-variant">
        {state.kind === "loading" ? <SkeletonBlock /> : state.kind === "ready" && state.preview && !previewFailed ? (
          // Renews its own signed link when it expires (gridgo-supplier#84).
          <ArtworkPreview
            fileId={fileId}
            initial={state.preview}
            accessibilityLabel={`${kind === "mockup" ? "Reference mockup" : "Artwork"}: ${state.file.originalFilename}`}
            onFailed={onPreviewFailed}
          />
        ) : (
          <View className="items-center gap-2 px-4">
            {image ? <FileImage size={32} color={colors.textMuted} /> : <FileText size={32} color={colors.textMuted} />}
            <Text className="text-center text-body text-text-secondary">{state.kind === "error" ? "Attachment unavailable" : previewFailed ? "Preview unavailable" : "Open the original document to inspect it"}</Text>
          </View>
        )}
      </View>
      <View className="gap-2 p-3">
        {reference.itemName ? <Text className="text-body font-medium text-text-primary">{reference.itemName}</Text> : null}
        <Text className="text-overline text-text-muted">{kind === "mockup" ? "REFERENCE MOCKUP" : "ARTWORK"}</Text>
        <Text className="text-body font-medium text-text-primary">{file?.originalFilename ?? (state.kind === "error" ? "File could not load" : "Loading attachment…")}</Text>
        {file ? <Text className="text-caption text-text-muted">{describeArtwork(file)}</Text> : null}
        {state.kind === "error" ? <Text accessibilityRole="alert" className="text-body text-error">{state.message}</Text> : null}
        {openError ? <Text accessibilityRole="alert" className="text-body text-error">{openError}</Text> : null}
        {state.kind === "error" || previewFailed ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Retry attachment" onPress={retry} className="gg-btn-secondary">
            <Text className="text-button text-text-primary">Retry attachment</Text>
          </Pressable>
        ) : null}
        {file ? (
          <Pressable accessibilityRole="button" accessibilityLabel={`Open ${file.originalFilename}`} accessibilityState={{ disabled: opening, busy: opening }} onPress={() => void open()} disabled={opening} className="gg-btn-secondary flex-row gap-2">
            <ExternalLink size={18} color={colors.textPrimary} />
            <Text className="text-button text-text-primary">{opening ? "Opening…" : "Open file"}</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}
