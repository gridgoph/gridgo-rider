import { Eraser, Undo2 } from "lucide-react-native";
import { useCallback, useState, type Ref } from "react";
import { Text, useWindowDimensions, View } from "react-native";
import { Pressable } from "@/components/Pressable";

import { SignaturePad, type SignaturePadHandle } from "@/components/SignaturePad";
import { StatusChip } from "@/components/StatusChip";
import { TextField } from "@/components/TextField";
import { useThemeColors } from "@/hooks/useTheme";
import { uploadStatusLine, type EvidenceUpload } from "@/lib/proofEvidence";
import type { SignatureStroke } from "@/lib/signature";

export type ReceiptSignatureDraft = { name: string; strokes?: SignatureStroke[]; width?: number };

type Props = {
  padRef: Ref<SignaturePadHandle>;
  /**
   * Every change to the name as typed. The field keeps the text itself, so a
   * letter re-renders the field and nothing around it (gridgo-rider#249).
   */
  onSignerName: (name: string) => void;
  /**
   * What was already entered, when the form comes back after the app was away
   * — the system camera for the door photo (gridgo-rider#261). Read once, on mount.
   */
  restoreDraft?: () => ReceiptSignatureDraft;
  /** Every completed stroke, so the screen can hand them back on the next mount. */
  onStrokes?: (strokes: SignatureStroke[], width: number) => void;
  inked: boolean;
  onSignedChange: (signed: boolean) => void;
  onInkChange: (inked: boolean) => void;
  onDrawingChange: (drawing: boolean) => void;
  upload: EvidenceUpload;
  onClear: () => void;
  onUndo: () => void;
  disabled?: boolean;
};

/**
 * The receiving person signs the receipt on the rider's phone.
 *
 * Their name, then the pad — white paper and dark ink in both themes, because
 * the image leaves the phone (`SignaturePad`). This is the client's
 * acknowledgement and is separate from the shop's handoff signature at
 * pick-up; it never stands in for the door photo or a handover code.
 */
export function ReceiptSignature({
  padRef,
  onSignerName,
  restoreDraft,
  onStrokes,
  inked,
  onSignedChange,
  onInkChange,
  onDrawingChange,
  upload,
  onClear,
  onUndo,
  disabled = false,
}: Props) {
  const colors = useThemeColors();
  const [draft] = useState<ReceiptSignatureDraft>(() => restoreDraft?.() ?? { name: "" });
  const { width } = useWindowDimensions();
  const padHeight = Math.min(260, Math.max(200, Math.round((width - 80) * 0.55)));
  const status = uploadStatusLine(upload, "signature");
  const onStrokesChange = useCallback(
    (strokes: SignatureStroke[], strokeWidth: number) => {
      onStrokes?.(strokes, strokeWidth);
      onInkChange(strokes.length > 0);
    },
    [onInkChange, onStrokes],
  );

  return (
    <View className="gap-3" testID="receipt-signature">
      <View className="gap-2">
        <Text className="text-caption text-text-secondary">Name of the person receiving</Text>
        <SignerNameField initialName={draft.name} onSignerName={onSignerName} editable={!disabled} />
      </View>

      <SignaturePad
        ref={padRef}
        height={padHeight}
        initialStrokes={draft.strokes}
        initialWidth={draft.width}
        baseline
        onSignedChange={onSignedChange}
        onStrokesChange={onStrokesChange}
        onDrawingChange={onDrawingChange}
        hint="Hand the phone over and ask them to sign on the line."
        accessibilityHint="The person receiving the package draws their signature with a finger"
      />

      <View className="flex-row items-center justify-between gap-3">
        {status ? <StatusChip tone={status.tone} label={status.label} icon={status.icon} /> : <View />}
        <View className="flex-row items-center gap-1">
          <PadControl
            label="Undo"
            spoken="Undo the last stroke of the signature"
            onPress={onUndo}
            disabled={disabled || !inked}
            icon={<Undo2 size={16} color={colors.textSecondary} strokeWidth={2} />}
          />
          <PadControl
            label="Clear"
            spoken="Clear the signature"
            onPress={onClear}
            disabled={disabled || !inked}
            icon={<Eraser size={16} color={colors.textSecondary} strokeWidth={2} />}
          />
        </View>
      </View>
      {status?.tone === "error" && status.detail ? <Text className="text-body text-error" accessibilityRole="alert">{status.detail}</Text> : null}
    </View>
  );
}

/**
 * The receiver's name, held here rather than by the delivery screen.
 *
 * Held on the screen, every letter re-rendered the whole handover — the
 * issued receipt row by row, the signature canvas, the door photo — and on a
 * Redmi 9 typing a name was enough for Android to report the app as not
 * responding. The screen hears each change but only re-renders when the name
 * crosses from too short to long enough (`signerNameProblem`).
 */
function SignerNameField({
  initialName,
  onSignerName,
  editable,
}: {
  initialName: string;
  onSignerName: (name: string) => void;
  editable: boolean;
}) {
  const [name, setName] = useState(initialName);
  return (
    <TextField
      value={name}
      onChange={(next) => {
        setName(next);
        onSignerName(next);
      }}
      placeholder="Who is receiving the package"
      accessibilityLabel="Name of the person receiving the package"
      kind="name"
      // "Done" closes the keyboard before the pad below is reached.
      returnKeyType="done"
      editable={editable}
    />
  );
}

function PadControl({
  label,
  spoken,
  icon,
  onPress,
  disabled,
}: {
  label: string;
  spoken: string;
  icon: React.ReactNode;
  onPress: () => void;
  disabled: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={spoken}
      accessibilityState={{ disabled }}
      className={disabled ? "min-h-11 flex-row items-center gap-2 px-2 opacity-40" : "min-h-11 flex-row items-center gap-2 px-2"}
      style={({ pressed }) => (pressed ? { opacity: 0.7 } : undefined)}
    >
      {icon}
      <Text className="text-button text-text-secondary">{label}</Text>
    </Pressable>
  );
}
