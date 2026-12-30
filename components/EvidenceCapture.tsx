import { Sticker } from "@/components/Sticker";
import { useDesignPreview } from "@/hooks/useDesignPreview";
import { Image } from "expo-image";
import { useRef, useState } from "react";
import { Text, View } from "react-native";

import { InlineNotice } from "@/components/InlineNotice";
import { WhyWeAsk } from "@/components/legal/WhyWeAsk";
import { SecondaryButton } from "@/components/SecondaryButton";
import { SignaturePad, type SignaturePadHandle } from "@/components/SignaturePad";
import { StatusChip } from "@/components/StatusChip";
import { useSlowCheck } from "@/components/upload/UploadBar";
import { useUploadAnnouncement } from "@/hooks/useUploadAnnouncement";
import { useThemeColors } from "@/hooks/useTheme";
import {
  type EvidenceUpload,
  isUploadInFlight,
  type ProofEvidence,
  uploadProgressFraction,
  uploadStatusLine,
} from "@/lib/proofEvidence";

type Props = {
  /** What the evidence is of, in the rider's words. */
  title: string;
  photoLabel?: string;
  instruction: string;
  /** Why GRIDGO asks for it, in one line (`WhyWeAsk`). */
  purpose?: string;
  evidence: ProofEvidence | null;
  upload: EvidenceUpload;
  captureError: string | null;
  cameraBlocked: boolean;
  onTakePhoto: () => void;
  onRetry: () => void;
  onClear: () => void;
  onStop?: () => void;
  /** Signature is the delivery fallback; a failed pickup check is photo only. */
  onSignature?: (uri: string) => void;
  /** After a refusal that names a missing step: the way to it. */
  failureAction?: { label: string; onPress: () => void } | null;
  disabled?: boolean;
};

/**
 * Capture a photo, watch it reach the server, and prove it got there.
 *
 * Three states are kept visibly distinct, because collapsing them is how an
 * app ends up claiming proof it does not hold: sending (bytes moving), saving
 * (bytes sent, server still writing), and saved (the server confirmed it).
 *
 * The signature pad only appears when it is asked for. A photo is the default
 * evidence; signing is the way out when the camera will not run, not a peer
 * option to pick between at the door.
 */
export function EvidenceCapture({
  title,
  photoLabel,
  instruction,
  purpose,
  evidence,
  upload,
  captureError,
  cameraBlocked,
  onTakePhoto,
  onRetry,
  onClear,
  onStop,
  onSignature,
  failureAction,
  disabled = false,
}: Props) {
  const preview = useDesignPreview();
  const colors = useThemeColors();
  const [signing, setSigning] = useState(false);
  const [signed, setSigned] = useState(false);
  const [signError, setSignError] = useState<string | null>(null);
  const padRef = useRef<SignaturePadHandle>(null);

  const status = uploadStatusLine(upload, evidence?.kind ?? "photo");
  const progress = uploadProgressFraction(upload);
  const inFlight = isUploadInFlight(upload);
  const slow = useSlowCheck(upload.phase === "processing");
  useUploadAnnouncement(status?.tone === "error" ? status.detail : status?.label ?? null);

  async function acceptSignature() {
    if (!onSignature) return;
    setSignError(null);
    try {
      const uri = await padRef.current?.toPngFile();
      if (!uri) throw new Error("no_file");
      setSigning(false);
      setSigned(false);
      onSignature(uri);
    } catch {
      setSignError("The signature could not be saved. Ask for it again, or try the camera.");
    }
  }

  return (
    <View className="gap-4">
      <View className="gap-1">
        <Text className={preview ? "text-overline text-text-secondary" : "text-overline text-text-muted"}>{title.toUpperCase()}</Text>
        <Text className="text-body text-text-secondary">{instruction}</Text>
        {purpose ? (
          <View className="pt-1">
            <WhyWeAsk>{purpose}</WhyWeAsk>
          </View>
        ) : null}
      </View>

      {evidence ? (
        <View className="gap-3">
          <View className="overflow-hidden rounded-field border border-outline bg-surface-variant">
            <Image
              source={{ uri: evidence.uri }}
              style={{ width: "100%", height: 200 }}
              contentFit="cover"
              accessibilityLabel={
                evidence.kind === "photo"
                  ? "The proof photo you captured"
                  : "The signature you captured"
              }
            />
          </View>

          {status ? (
            <View className="gap-2">
              <View className="flex-row items-center justify-between gap-3">
                <View accessibilityLiveRegion="polite">
                  <StatusChip tone={status.tone} label={status.label} icon={status.icon} />
                </View>
                {progress != null ? (
                  <Text className={preview ? "text-caption text-text-secondary" : "text-caption text-text-muted"}>
                    {Math.round(progress * 100)}%
                  </Text>
                ) : null}
              </View>

              {/*
                A real bar for a real transfer. It is absent, not faked, when
                the platform will not report a total size.
              */}
              {progress != null ? (
                <View
                  className="h-1.5 overflow-hidden rounded-pill bg-surface-variant"
                  accessibilityRole="progressbar"
                  accessibilityValue={{ min: 0, max: 100, now: Math.round(progress * 100) }}
                >
                  <View
                    style={{
                      width: `${Math.round(progress * 100)}%`,
                      backgroundColor: colors.accent,
                      height: "100%",
                    }}
                  />
                </View>
              ) : null}

              {status.detail ? (
                <Text
                  className={
                    status.tone === "error"
                      ? "text-body text-error"
                      : preview ? "text-caption text-text-secondary" : "text-caption text-text-muted"
                  }
                >
                  {slow ? "Still checking… Keep this screen open." : status.detail}
                </Text>
              ) : null}
            </View>
          ) : null}

          <View className="gap-2">
            {upload.phase === "failed" && upload.retryable ? (
              <SecondaryButton label="Send it again" onPress={onRetry} disabled={disabled} />
            ) : null}
            {upload.phase === "failed" && failureAction ? (
              <SecondaryButton label={failureAction.label} onPress={failureAction.onPress} />
            ) : null}
            <SecondaryButton
              label={inFlight && onStop ? "Stop upload" : evidence.kind === "photo" ? "Retake the photo" : "Capture it again"}
              onPress={inFlight && onStop ? onStop : onClear}
              disabled={disabled || (inFlight && !onStop)}
            />
          </View>
        </View>
      ) : signing ? (
        <View className="gap-3">
          <SignaturePad ref={padRef} onSignedChange={setSigned} />
          {signError ? (
            <Text className="text-body text-error">{signError}</Text>
          ) : (
            <Text className={preview ? "text-caption text-text-secondary" : "text-caption text-text-muted"}>
              A signature is accepted only because the camera is unavailable. A photo is
              stronger evidence — use it if the camera starts working.
            </Text>
          )}
          <SecondaryButton
            label={signed ? "Use this signature" : "Sign above to continue"}
            onPress={() => void acceptSignature()}
            disabled={!signed || disabled}
          />
          <SecondaryButton
            label="Back to the camera"
            onPress={() => {
              setSigning(false);
              setSignError(null);
            }}
            disabled={disabled}
          />
        </View>
      ) : (
        <View className="gap-3">
          <View className={preview ? "flex-row items-center gap-3 rounded-card border border-dashed border-outline bg-surface p-3" :
            "items-center gap-2 rounded-field border border-dashed border-outline bg-surface-variant px-4 py-8"}>
            {preview ? <Sticker name="photo" size={36} /> : null}
            {preview ? (
              <Text className="min-w-0 flex-1 text-body text-text-secondary">Take a photo and wait for GRIDGO to save it.</Text>
            ) : <>
            <Text className="text-body-lg text-text-primary">No evidence yet</Text>
            <Text className={preview ? "text-center text-caption text-text-secondary" : "text-center text-caption text-text-muted"}>
              Nothing is recorded until a file reaches the server.
            </Text>
            </>}
          </View>

          <SecondaryButton sticker="h-camera" label={preview && photoLabel ? photoLabel : "Open the camera"} onPress={onTakePhoto} disabled={disabled} />

          {/*
            The signature route appears only after the camera has actually
            failed. Offering it up front as a second button makes signing a peer
            of photographing, and it is not one — it is the way out when the
            camera will not run.
          */}
          {captureError ? (
            <InlineNotice
              tone={cameraBlocked ? "warning" : "neutral"}
              icon={cameraBlocked ? "triangle-alert" : "info"}
              title={cameraBlocked ? "The camera is not available" : "No photo taken"}
              body={captureError}
              actionLabel={onSignature ? "Capture a signature instead" : undefined}
              onAction={onSignature ? () => setSigning(true) : undefined}
            />
          ) : null}
        </View>
      )}
    </View>
  );
}
