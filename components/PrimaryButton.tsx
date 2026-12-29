import { useDesignPreview } from "@/hooks/useDesignPreview";
import type { Ref } from "react";
import { Pressable, Text, View, type PressableProps } from "react-native";

type Props = {
  /** A clear verb. "Approve & Continue", not "Submit". */
  label: string;
  onPress?: PressableProps["onPress"];
  disabled?: boolean;
  /**
   * Large target for outdoor, one-handed trip actions (well above 44dp).
   * Use on Active primary CTAs only.
   */
  size?: "default" | "large";
  /** For a screen that has to move focus onto its one action. */
  ref?: Ref<View>;
};

/**
 * The one primary action on a screen or bounded panel.
 *
 * Yellow is a finite attention budget. If a screen already has a
 * PrimaryButton, every other action on it is a SecondaryButton.
 */
export function PrimaryButton({ label, onPress, disabled, size = "default", ref }: Props) {
  /*
    A disabled CTA gives its yellow back. Fading the fill instead leaves a pale
    slab with grey-on-cream text that fails contrast and still spends the
    screen's one loud element on something the rider cannot press.
  */
  const preview = useDesignPreview();
  const large = size === "large";
  const box = disabled
    ? `${large ? "min-h-14" : "h-11 min-w-11"} flex-row items-center justify-center rounded-field border border-outline bg-surface-variant px-4`
    : large
      ? "min-h-14 flex-row items-center justify-center rounded-field bg-action-yellow px-4"
      : "gg-btn-primary";

  const trialBox = [
    large ? "min-h-14 min-w-11 flex-row items-center justify-center rounded-field px-4 py-1" : "gg-preview-button",
    disabled ? "border border-outline bg-surface-variant" : "bg-action-yellow",
  ].join(" ");

  return (
    <Pressable
      ref={ref}
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled: Boolean(disabled) }}
      className={preview ? trialBox : box}
    >
      {({ pressed }) => (
        <>
          <Text
            style={preview ? { textAlign: "center", flexShrink: 1 } : undefined}
            className={[
              large ? "text-body-lg font-bold" : "text-button",
              disabled ? "text-text-muted" : "text-action-yellow-on",
            ].join(" ")}
          >
            {label}
          </Text>
          {pressed ? <View className="gg-pressed absolute inset-0 rounded-field" /> : null}
        </>
      )}
    </Pressable>
  );
}
