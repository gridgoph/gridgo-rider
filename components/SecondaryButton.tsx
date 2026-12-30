import { Sticker } from "@/components/Sticker";
import { useDesignPreview } from "@/hooks/useDesignPreview";
import { Pressable, Text, View, type PressableProps } from "react-native";

type Props = {
  label: string;
  sticker?: import("@/constants/riderStickers").RiderSticker;
  onPress?: PressableProps["onPress"];
  disabled?: boolean;
  /**
   * Match PrimaryButton `large` height and type when the two sit as a pair.
   */
  size?: "default" | "large";
};

/**
 * Every action that is not the screen's primary one.
 *
 * Stays monochrome so the single yellow CTA keeps its meaning.
 */
export function SecondaryButton({ label, sticker, onPress, disabled, size = "default" }: Props) {
  const preview = useDesignPreview();
  const large = size === "large";
  const box = disabled
    ? `${large ? "min-h-14" : "h-11 min-w-11"} flex-row items-center justify-center rounded-field border border-outline bg-surface-variant px-4`
    : large
      ? "min-h-14 flex-row items-center justify-center rounded-field border border-outline bg-surface px-4"
      : "gg-btn-secondary";

  const trialBox = [
    large ? "min-h-14 min-w-11 flex-row items-center justify-center gap-2 rounded-field px-4 py-1" : "gg-preview-button",
    disabled ? "border border-outline bg-surface-variant" : "border border-outline bg-surface",
  ].join(" ");

  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled: Boolean(disabled) }}
      className={preview ? trialBox : disabled ? `${box} gg-disabled` : box}
    >
      {({ pressed }) => (
        <>
          {preview && sticker ? <Sticker name={sticker} size={26} /> : null}
          <Text style={preview ? { textAlign: "center", flexShrink: 1 } : undefined} className={large ? "text-body-lg font-bold text-text-primary" : "text-button text-text-primary"}>
            {label}
          </Text>
          {pressed ? <View className="gg-pressed absolute inset-0 rounded-field" /> : null}
        </>
      )}
    </Pressable>
  );
}
