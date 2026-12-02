import { Image } from "expo-image";
import { ImageOff, QrCode } from "lucide-react-native";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Text, View } from "react-native";

import { ArtworkPreview } from "@/components/ArtworkPreview";
import { SkeletonBlock } from "@/components/Skeleton";
import { getDownloadUrl } from "@/lib/api";
import { colors as palette } from "@/constants/theme";
import { QR_PAPER } from "@/lib/cash";
import type { PreviewLink } from "@/lib/orderArtwork";

// The plate is white paper in both themes, so its words use the light ink.
const PAPER_TEXT = palette.light.textSecondary;
const PAPER_MUTED = palette.light.textMuted;

type Props = {
  /** The QR GRIDGO holds. */
  fileId: string | null;
  /** The picture on this phone, while it travels or after it failed. Wins over `fileId`. */
  localUri: string | null;
  /** Drawn over the bottom of the plate: the upload bar and its line. */
  overlay?: ReactNode;
};

/**
 * The rider's payout QR, drawn as the plate Operations scans.
 *
 * A QR is read by a camera, not a person, so the frame stays white in the dark
 * theme too: a code drawn on a dark surface is one a wallet app may refuse.
 * Square, because every wallet's code is. GRIDGO's copy is drawn through a
 * signed link that renews itself (`ArtworkPreview`), so a rider who leaves the
 * screen open comes back to their QR, not to "will not load".
 */
export function PayoutQrPlate({ fileId, localUri, overlay }: Props) {
  const empty = !fileId && !localUri;

  return (
    <View
      className="w-full max-w-64 self-center overflow-hidden rounded-card border border-outline"
      style={{ aspectRatio: 1, backgroundColor: QR_PAPER }}
      accessibilityRole="image"
      accessibilityLabel={empty ? "No payout QR yet" : "Your payout QR"}
      testID="payout-qr-plate"
    >
      {localUri ? (
        <Image source={{ uri: localUri }} style={{ width: "100%", height: "100%" }} contentFit="contain" transition={0} />
      ) : fileId ? (
        <StoredQr key={fileId} fileId={fileId} />
      ) : (
        <View className="flex-1 items-center justify-center gap-2 p-4">
          <QrCode size={40} color={PAPER_MUTED} strokeWidth={1.5} />
          <Text className="text-center text-caption" style={{ color: PAPER_TEXT }}>
            No QR yet
          </Text>
        </View>
      )}
      {overlay ? <View className="absolute bottom-0 left-0 right-0 gap-1 bg-surface p-3">{overlay}</View> : null}
    </View>
  );
}

function StoredQr({ fileId }: { fileId: string }) {
  const [link, setLink] = useState<PreviewLink | null>(null);
  const [failed, setFailed] = useState(false);
  const onFailed = useCallback(() => setFailed(true), []);

  useEffect(() => {
    let live = true;
    getDownloadUrl(fileId)
      .then((next) => {
        if (live) setLink({ url: next.url, expiresAt: next.expiresAt ?? null });
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
    };
  }, [fileId]);

  if (failed) {
    return (
      <View className="flex-1 items-center justify-center gap-2 p-4">
        <ImageOff size={24} color={PAPER_MUTED} strokeWidth={2} />
        <Text className="text-center text-caption" style={{ color: PAPER_TEXT }}>
          Your QR will not load here. It is still saved with GRIDGO.
        </Text>
      </View>
    );
  }
  if (!link) return <SkeletonBlock />;
  return <ArtworkPreview fileId={fileId} initial={link} accessibilityLabel="Your payout QR" onFailed={onFailed} />;
}
