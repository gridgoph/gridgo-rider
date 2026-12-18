import { memo } from "react";
import { Text, TextInput, View } from "react-native";

import { StatusChip, type StatusIconName, type StatusTone } from "@/components/StatusChip";
import { fieldInputStyle } from "@/constants/theme";
import { useThemeColors } from "@/hooks/useTheme";
import type { PickupCountItem } from "@/lib/api";
import {
  countVerdict,
  MAX_COUNT_DIGITS,
  parseCount,
  verdictLabel,
  type CountVerdict,
} from "@/lib/pickupCount";

type Props = {
  item: PickupCountItem;
  counted: number | null;
  /** Named by the line, so one stable function serves every field. */
  onChange: (item: PickupCountItem, counted: number | null) => void;
  disabled?: boolean;
};

const VERDICT_STYLE: Record<
  Exclude<CountVerdict["kind"], "pending">,
  { tone: StatusTone; icon: StatusIconName }
> = {
  match: { tone: "success", icon: "circle-check" },
  short: { tone: "error", icon: "circle-x" },
  over: { tone: "warning", icon: "triangle-alert" },
};

/**
 * One line of the order, counted.
 *
 * The number the rider types is the loudest thing on the row; what the order
 * expects sits beside it in the quiet voice, as the thing to count against
 * rather than the answer. The field starts empty — an expected number in the
 * box would be a count nobody made.
 *
 * Once a number is in, the verdict says it in words ("20 short"), so the
 * rider and the supplier can both read the problem off the phone in sunlight
 * and in greyscale.
 *
 * The verdict sits beside the field or above it, never below it, so it is in
 * view whenever the field being typed into is.
 *
 * Memoised: typing on a proof step re-renders the screen around it, and this has nothing new to draw.
 */
export const PickupCountField = memo(function PickupCountField({ item, counted, onChange, disabled = false }: Props) {
  const colors = useThemeColors();
  const verdict = countVerdict(item.expectedQuantity, counted);
  const label = verdictLabel(verdict);
  const expected = item.expectedQuantity.toLocaleString("en-PH");

  return (
    <View className="gap-2 p-3">
      <Text className="text-body-lg text-text-primary" numberOfLines={2}>
        {item.itemName}
      </Text>

      {/*
        The verdict and the field share one wrapping row, verdict first. With
        room, they sit side by side and the verdict is centred on the field;
        without it (large text, a narrow phone), the field wraps to the next
        line, under the verdict. Either way the verdict is never below the
        field. The keyboard controller scrolls only the focused field (plus
        the caret gap) above the keys, and a verdict hanging under a centred
        field stayed behind Gboard until the keyboard was dismissed.
      */}
      <View className="flex-row flex-wrap items-center gap-3">
        <View className="min-w-0 shrink grow flex-row flex-wrap items-center gap-x-3 gap-y-1">
          <Text className="text-body text-text-muted" style={{ fontVariant: ["tabular-nums"] }}>
            Expected {expected}
          </Text>
          {verdict.kind !== "pending" && label ? (
            <StatusChip {...VERDICT_STYLE[verdict.kind]} label={label} />
          ) : null}
        </View>

        <View className={disabled ? "gg-disabled" : undefined}>
          <TextInput
            value={counted == null ? "" : String(counted)}
            onChangeText={(text) => onChange(item, parseCount(text))}
            editable={!disabled}
            keyboardType="number-pad"
            inputMode="numeric"
            returnKeyType="done"
            maxLength={MAX_COUNT_DIGITS}
            placeholder="Count"
            placeholderTextColor={colors.textMuted}
            accessibilityLabel={`Pieces counted of ${item.itemName}, expected ${expected}`}
            className="h-14 w-28 rounded-field border border-outline bg-surface text-h3 text-text-primary"
            style={[fieldInputStyle, { textAlign: "right", fontVariant: ["tabular-nums"] }]}
          />
        </View>
      </View>
    </View>
  );
});
