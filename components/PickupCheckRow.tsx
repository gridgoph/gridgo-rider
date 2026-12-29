import { useDesignPreview } from "@/hooks/useDesignPreview";
import { Check, X } from "lucide-react-native";
import { memo } from "react";
import { Text, View } from "react-native";
import { Pressable } from "@/components/Pressable";

import { useThemeColors } from "@/hooks/useTheme";
import type { CheckAnswer, PickupCheckDefinition } from "@/lib/pickupChecklist";

type Props = {
  index: number;
  check: PickupCheckDefinition;
  answer: CheckAnswer;
  /** Named by the check, so one stable function serves every row. */
  onAnswer: (code: PickupCheckDefinition["code"], passed: boolean) => void;
  disabled?: boolean;
  /**
   * An answer given another way, in place of Pass / Problem. The quantity
   * check takes the count here: its answer is read off the numbers.
   */
  children?: React.ReactNode;
};

/**
 * One of the six checks, with its two answers.
 *
 * Numbered, because this genuinely is a sequence a rider works down at a
 * counter and "which one am I on" is a real question. The two answers are
 * separate targets rather than a toggle: a toggle has a default, and a default
 * on a quality check is an answer nobody gave.
 *
 * The chosen answer is a filled pill with a glyph and a word, so it survives
 * greyscale and a phone held in sunlight. Neither answer is yellow — the
 * screen's one yellow is the button that commits all six.
 *
 * Memoised: a digit typed into the count re-renders the pickup screen, and
 * the five rows it did not touch have nothing new to draw.
 */
export const PickupCheckRow = memo(function PickupCheckRow({
  index,
  check,
  answer,
  onAnswer,
  disabled = false,
  children,
}: Props) {
  const preview = useDesignPreview();
  const colors = useThemeColors();

  return (
    <View className={preview && answer === true
      ? "gap-3 border-b border-outline bg-notice-tint p-4"
      : "gap-3 border-b border-outline-subtle p-4"}>
      <View className="flex-row gap-3">
        {preview ? (
          <View className={answer === true ? "h-7 w-7 items-center justify-center rounded-pill bg-action-yellow" :
            "h-7 w-7 items-center justify-center rounded-pill border border-outline bg-surface"}>
            <Text maxFontSizeMultiplier={1.3} className={answer === true ? "text-body font-bold text-action-yellow-on" : "text-body font-bold text-text-primary"}>{index + 1}</Text>
          </View>
        ) : <Text className="text-body text-text-muted">{index + 1}</Text>}
        <View className="min-w-0 flex-1 gap-0.5">
          <Text className={preview ? "text-body-lg font-bold text-text-primary" : "text-body-lg text-text-primary"}>{check.label}</Text>
          <Text className="text-caption text-text-muted">{check.verify}</Text>
        </View>
      </View>

      {children ?? (
        <View
          className="flex-row gap-2"
          accessibilityRole="radiogroup"
          accessibilityLabel={check.label}
        >
          <Answer
            label="Pass"
            selected={answer === true}
            disabled={disabled}
            onPress={() => onAnswer(check.code, true)}
            icon={<Check size={16} color={answer === true ? colors.accentOn : colors.textSecondary} strokeWidth={3} />}
          />
          <Answer
            label="Problem"
            selected={answer === false}
            disabled={disabled}
            onPress={() => onAnswer(check.code, false)}
            icon={<X size={16} color={answer === false ? colors.accentOn : colors.textSecondary} strokeWidth={3} />}
          />
        </View>
      )}
    </View>
  );
});

function Answer({
  label,
  selected,
  disabled,
  onPress,
  icon,
}: {
  label: string;
  selected: boolean;
  disabled: boolean;
  onPress: () => void;
  icon: React.ReactNode;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="radio"
      accessibilityState={{ selected, disabled }}
      accessibilityLabel={label}
      className={
        selected
          ? "min-h-11 flex-1 flex-row items-center justify-center gap-2 rounded-pill bg-accent px-4 py-2"
          : "min-h-11 flex-1 flex-row items-center justify-center gap-2 rounded-pill border border-outline bg-surface px-4 py-2"
      }
      style={({ pressed }) => (pressed ? { opacity: 0.7 } : undefined)}
    >
      {icon}
      <Text className={selected ? "text-button text-accent-on" : "text-button text-text-secondary"}>
        {label}
      </Text>
    </Pressable>
  );
}
