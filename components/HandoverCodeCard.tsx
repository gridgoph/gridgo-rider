import { CodeField } from "@/components/CodeField";
import { useDesignPreview } from "@/hooks/useDesignPreview";
import { useEffect, useRef, useState } from "react";
import { Text, TextInput, View } from "react-native";

import { fieldInputStyle } from "@/constants/theme";
import { useThemeColors } from "@/hooks/useTheme";

type Props = {
  /** What was typed before this field opened; it then keeps its own text. */
  otp: string;
  /** Every change, digits only and at most six. */
  onChange: (otp: string) => void;
  /** The text as it stands when the field closes, so reopening it carries on. */
  onDraft?: (otp: string) => void;
  disabled?: boolean;
  /** Open the keypad at once, as the full-screen prompt does on arrival. */
  autoFocus?: boolean;
  /** A group order: the host holds the code, and a backup receiver uses the same one. */
  group?: boolean;
};

/**
 * One real field preserves leading zeroes and lets the rider correct any digit.
 *
 * The digits as typed live here, not on the delivery screen: the screen only
 * needs the code once all six are in, and redrawing it — the signature pad,
 * the door photo — for each digit is the per-keystroke cost that froze the
 * receiver's name on a slow phone (gridgo-rider#249, 6 Dec end-to-end test).
 */
export function HandoverCodeCard({ otp, onChange, onDraft, disabled = false, autoFocus = false, group = false }: Props) {
  const preview = useDesignPreview();
  const colors = useThemeColors();
  const [text, setText] = useState(otp);
  const latest = useRef({ text: otp, onDraft });
  useEffect(() => {
    latest.current.onDraft = onDraft;
  }, [onDraft]);
  useEffect(() => {
    const held = latest.current;
    return () => held.onDraft?.(held.text);
  }, []);
  const field = {
    value: text,
    onChangeText: (value: string) => {
      const digits = value.replace(/\D/g, "").slice(0, 6);
      setText(digits);
      latest.current.text = digits;
      onChange(digits);
    },
    autoFocus,
    accessibilityLabel: group ? "The host's six-digit handover code" : "Client's six-digit handover code",
    accessibilityHint: `Enter the code the ${group ? "host" : "client"} reads aloud. GRIDGO checks it when you confirm delivery.`,
  };
  return (
    <View className={preview ? "gap-3 rounded-card border-2 border-accent bg-surface p-4" : "gap-4 rounded-card border-2 border-accent bg-surface p-6"}>
      <View className="gap-1">
        <Text className="text-overline text-text-muted">{group ? "CHECK WITH THE HOST" : "CHECK WITH THE CLIENT"}</Text>
        <Text className="text-h3 text-text-primary">Handover code</Text>
      </View>
      <Text className="text-body-lg text-text-secondary">
        {group
          ? "Ask the host to read their code aloud. A backup receiver uses the same code."
          : "Ask the client to read their code aloud."}
      </Text>
      {preview ? (
        <CodeField {...field} disabled={disabled} autofill={false} testID="handover-digits" />
      ) : (
        <TextInput {...field} className="gg-field text-h2" style={fieldInputStyle}
          keyboardType="number-pad" maxLength={6} autoComplete="off" autoCorrect={false}
          editable={!disabled} placeholder="Six-digit code" placeholderTextColor={colors.textMuted} />
      )}
      <Text className="text-caption text-text-muted">
        They find it in their GRIDGO app. GRIDGO checks it when you confirm delivery. Keep the package until then.
      </Text>
    </View>
  );
}
