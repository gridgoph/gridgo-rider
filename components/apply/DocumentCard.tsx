import { Image } from "expo-image";
import { Bike, CircleX, FileText, FilePlus, QrCode, RotateCw } from "lucide-react-native";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";

import { ArtworkPreview } from "@/components/ArtworkPreview";
import { UploadBar, useSlowCheck } from "@/components/upload/UploadBar";
import type { SlotUpload } from "@/hooks/useDocumentUpload";
import { useThemeColors } from "@/hooks/useTheme";
import { announceUploadOnIOS, useUploadAnnouncement } from "@/hooks/useUploadAnnouncement";
import { getDownloadUrl } from "@/lib/api";
import type { PreviewLink } from "@/lib/orderArtwork";
import { uploadStage, uploadStageLine } from "@/lib/upload/policy";

/**
 * What a thumbnail shows: the file picked on this phone, else the stored file
 * GRIDGO holds (`fileId`), a PDF icon, or an empty tinted tile.
 */
export type Thumb = { uri: string | null; pdf: boolean; fileId?: string | null } | null;

/**
 * The stored document, through a signed link that renews itself. A file that
 * will not draw as a picture (a PDF resume or OR/CR) shows the document icon.
 */
export function StoredThumb({ fileId, label }: { fileId: string; label: string }) {
  const colors = useThemeColors();
  // Remembered against the file it was read for, so a new file starts clean.
  const [read, setRead] = useState<{ fileId: string; link: PreviewLink | null } | null>(null);
  const [failedFor, setFailedFor] = useState<string | null>(null);
  const onFailed = useCallback(() => setFailedFor(fileId), [fileId]);

  useEffect(() => {
    let live = true;
    getDownloadUrl(fileId)
      .then((next) => { if (live) setRead({ fileId, link: { url: next.url, expiresAt: next.expiresAt ?? null } }); })
      .catch(() => { if (live) setFailedFor(fileId); });
    return () => { live = false; };
  }, [fileId]);

  if (failedFor === fileId) return <FileText size={20} color={colors.textSecondary} />;
  const link = read?.fileId === fileId ? read.link : null;
  if (!link) return null;
  return <ArtworkPreview fileId={fileId} initial={link} accessibilityLabel={label} onFailed={onFailed} />;
}

type Props = {
  title: string;
  /** Green once added; muted while still to do; warning when it needs action. */
  status: string;
  tone: "done" | "todo" | "attention";
  /** One or two thumbnails (the licence has a front and a back). */
  thumbs: Thumb[];
  /** Shown before anything is added, in place of thumbnails. */
  icon?: "file" | "bike" | "qr";
  actionLabel: string;
  onAction: () => void;
  disabled?: boolean;
  /** A file on its way to GRIDGO for this card, or one that failed. */
  upload?: SlotUpload | null;
  /** Send the failed file again: same file, same key. */
  onRetry?: () => void;
  onStop?: () => void;
  /** Pressing a thumbnail retakes that side (the licence). */
  onThumb?: (index: number) => void;
  thumbLabels?: string[];
  /** Fields and choices that belong inside the card. */
  children?: ReactNode;
};

function ThumbTile({ thumb, icon, label, onPress }: {
  thumb: Thumb;
  icon?: "file" | "bike" | "qr";
  label?: string;
  onPress?: () => void;
}) {
  const colors = useThemeColors();
  const tile = "h-10 w-12 items-center justify-center overflow-hidden rounded-field bg-surface-variant";
  let body: ReactNode = null;
  if (thumb?.uri && !thumb.pdf) {
    body = <Image source={{ uri: thumb.uri }} style={{ width: "100%", height: "100%" }} contentFit="cover" />;
  } else if (thumb?.fileId && !thumb.pdf) {
    body = <StoredThumb fileId={thumb.fileId} label={label ?? "Document"} />;
  } else if (thumb?.pdf) {
    body = <FileText size={20} color={colors.textSecondary} />;
  } else if (!thumb && icon === "bike") {
    body = <Bike size={22} color={colors.textSecondary} />;
  } else if (!thumb && icon === "qr") {
    body = <QrCode size={22} color={colors.textSecondary} />;
  } else if (!thumb && icon === "file") {
    body = <FilePlus size={20} color={colors.textSecondary} />;
  }
  if (!onPress) return <View className={tile}>{body}</View>;
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} className={tile}>
      {body}
    </Pressable>
  );
}

/**
 * Where a file on its way stands: "Sending · 42%", then "Checking photo…"
 * with a travelling band once every byte is out, then the card's own
 * "Added" from the server. A failure says why and offers Try again with the
 * same file. The bar is monochrome: yellow stays for the step's one button.
 */
export function UploadLine({ upload, onRetry }: { upload: SlotUpload; onRetry?: () => void }) {
  const colors = useThemeColors();
  const stage = uploadStage(upload.progress, upload.preparing);
  const slow = useSlowCheck(!upload.error && stage === "checking");
  const noun = upload.file.mimeType === "application/pdf" ? "file" : "photo";
  const phaseLabel = uploadStageLine(stage, null);
  useUploadAnnouncement(upload.error || phaseLabel);
  if (upload.error) {
    return (
      <View className="gap-2">
        <Text className="text-caption text-text-secondary" numberOfLines={1}>{upload.file.name}</Text>
        <View className="flex-row items-start gap-2">
          <CircleX size={16} color={colors.error} strokeWidth={2.25} style={{ marginTop: 2 }} />
          <Text className="min-w-0 flex-1 text-body text-error" accessibilityRole="alert">
            {`Not sent. ${upload.error}`}
          </Text>
        </View>
        {onRetry && upload.retryable !== false ? (
          <Pressable
            onPress={onRetry}
            accessibilityRole="button"
            accessibilityLabel={`Try sending the same ${noun} again`}
            className="min-h-11 flex-row items-center justify-center gap-2 rounded-field border border-outline bg-surface px-3"
          >
            <RotateCw size={16} color={colors.textPrimary} strokeWidth={2.25} />
            <Text className="text-button text-text-primary">Try again</Text>
          </Pressable>
        ) : null}
      </View>
    );
  }
  return (
    <View className="gap-1.5">
      <Text className="text-caption font-medium text-text-secondary">
        <Text accessibilityLiveRegion="polite">
          {stage === "sending" && upload.progress != null ? "Sending" : uploadStageLine(stage, null, { slow })}
        </Text>
        {stage === "sending" && upload.progress != null ? uploadStageLine(stage, upload.progress).slice("Sending".length) : null}
      </Text>
      <UploadBar stage={stage} progress={upload.progress} height="h-1.5" />
    </View>
  );
}

/**
 * One document: thumbnail, name, where it stands, and one button — black
 * "Add" until it is there, outlined "Retake" after. A card still to do has a
 * dashed edge, so the gap reads at a glance in grayscale. While a file is on
 * its way the card shows the picked photo at once and the upload line under it.
 */
export function DocumentCard({
  title,
  status,
  tone,
  thumbs,
  icon,
  actionLabel,
  onAction,
  disabled,
  upload,
  onRetry,
  onStop,
  onThumb,
  thumbLabels,
  children,
}: Props) {
  const empty = thumbs.every((thumb) => !thumb);
  const statusClass =
    tone === "done" ? "text-body font-bold text-success"
    : tone === "attention" ? "text-body font-bold text-warning"
    : "text-body text-text-muted";
  const going = Boolean(upload && !upload.error);
  const stoppingAllowed = going && Boolean(onStop);
  const replacing = Boolean(upload?.error);
  const label = stoppingAllowed ? "Stop" : replacing ? "Replace" : actionLabel;
  const primaryAction = label === "Add";
  const actionDisabled = Boolean(disabled || (going && !stoppingAllowed));
  const picked = Boolean(upload);
  const wasPicked = useRef(false);
  useEffect(() => {
    if (wasPicked.current && !picked && tone === "done") announceUploadOnIOS(`${title} added`);
    wasPicked.current = picked;
  }, [picked, title, tone]);

  return (
    <View
      className={
        empty
          ? "gap-3 rounded-card border border-dashed border-outline bg-surface px-3 py-3"
          : "gap-3 rounded-card border border-outline bg-surface px-3 py-3"
      }
    >
      <View className="flex-row items-center gap-3">
        <View className="flex-row gap-2">
          {empty && icon ? (
            <ThumbTile thumb={null} icon={icon} />
          ) : (
            thumbs.map((thumb, index) => (
              <ThumbTile
                key={index}
                thumb={thumb}
                label={thumbLabels?.[index]}
                onPress={onThumb && !going ? () => onThumb(index) : undefined}
              />
            ))
          )}
        </View>
        <View className="min-w-0 flex-1">
          <Text className="text-body-lg font-bold text-text-primary">{title}</Text>
          <Text className={statusClass} accessibilityLiveRegion="polite">{status}</Text>
        </View>
        <Pressable
          onPress={stoppingAllowed ? onStop : onAction}
          disabled={actionDisabled}
          accessibilityRole="button"
          accessibilityLabel={stoppingAllowed ? `Stop ${title} upload` : `${label} ${title}`}
          accessibilityState={{ disabled: actionDisabled }}
          className={
            actionDisabled
              ? "min-h-11 min-w-16 items-center justify-center rounded-field border border-outline bg-surface-variant px-3"
              : primaryAction
                ? "min-h-11 min-w-16 items-center justify-center rounded-field bg-accent px-3"
                : "min-h-11 min-w-16 items-center justify-center rounded-field border border-outline bg-surface px-3"
          }
        >
          <Text
            className={
              actionDisabled
                ? "text-button text-text-muted"
                : primaryAction
                  ? "text-button text-accent-on"
                  : "text-button text-text-primary"
            }
          >
            {label}
          </Text>
        </Pressable>
      </View>
      {upload ? <UploadLine upload={upload} onRetry={onRetry} /> : null}
      {children}
    </View>
  );
}

/** Take a photo or choose a file — shown inside a card once its button is pressed. */
export function SourceChoice({
  prompt,
  onCamera,
  onFile,
  onCancel,
  cameraAvailable,
}: {
  prompt: string;
  onCamera: () => void;
  onFile: () => void;
  onCancel: () => void;
  cameraAvailable: boolean;
}) {
  const button = "min-h-11 flex-1 items-center justify-center rounded-field border border-outline bg-surface px-3";
  return (
    <View className="gap-2">
      <Text className="text-caption text-text-muted">{prompt}</Text>
      <View className="flex-row gap-2">
        {cameraAvailable ? (
          <Pressable onPress={onCamera} accessibilityRole="button" className={button}>
            <Text className="text-button text-text-primary">Take photo</Text>
          </Pressable>
        ) : null}
        <Pressable onPress={onFile} accessibilityRole="button" className={button}>
          <Text className="text-button text-text-primary">Choose file</Text>
        </Pressable>
        <Pressable onPress={onCancel} accessibilityRole="button" className="min-h-11 items-center justify-center px-3">
          <Text className="text-button text-text-secondary">Cancel</Text>
        </Pressable>
      </View>
    </View>
  );
}
