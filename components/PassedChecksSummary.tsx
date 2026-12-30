import { Check } from "lucide-react-native";
import { Text, useWindowDimensions, View } from "react-native";

import { useThemeColors } from "@/hooks/useTheme";
import type { HandoverFlow } from "@/lib/api";
import { pickupChecksFor } from "@/lib/pickupChecklist";
import type { RecordedCountLine } from "@/lib/pickupCount";

type Props = {
  /** When the sixth answer was given, already formatted. Null if unknown. */
  checkedAt: string | null;
  /** The pieces counted per line. Null on an API without counts. */
  counts?: RecordedCountLine[] | null;
  /** Words the six as this job's counter does: unpacked on `rider_packs`. */
  office?: boolean;
  flow?: HandoverFlow | null;
};

/**
 * The six checks, passed, at a glance.
 *
 * Sits above the signature pad so the person signing sees what they are
 * signing for without scrolling back. Two columns of six short rows rather
 * than the checklist's full rows: the checking is done, and this is the
 * receipt for it. A label wraps inside its column rather than truncating, and
 * under large text on a narrow phone the six stack in one column
 * (`passedCheckColumns`) so no word is split. Each row is a glyph and a label so it survives greyscale;
 * the green is the app's success token and the only colour on the card.
 *
 * Under the six, the count: each line with the number counted against the
 * number ordered, so the signer puts their name to the figures and not only
 * to a list of ticks.
 */
/**
 * Narrowest window, in text-scaled points, that still fits two columns.
 *
 * A half-width column on a 320pt phone holds "Specification" at 1x and no
 * more: at 1.35x it split mid-word ("Specificati / on"). Dividing by the
 * font scale asks how wide the window is in the units the labels are set in.
 */
export const TWO_COLUMN_MIN_TEXT_WIDTH = 320;

export function passedCheckColumns(windowWidth: number, fontScale: number): 1 | 2 {
  const scale = fontScale > 0 ? fontScale : 1;
  return windowWidth / scale >= TWO_COLUMN_MIN_TEXT_WIDTH ? 2 : 1;
}

export function PassedChecksSummary({ checkedAt, counts, flow = null, office = false }: Props) {
  const colors = useThemeColors();
  const { width, fontScale } = useWindowDimensions();
  const columns = passedCheckColumns(width, fontScale);

  return (
    <View className="gg-card gap-3" accessibilityRole="summary">
      <View className="flex-row flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <Text className="text-body-lg text-text-primary">Six checks passed</Text>
        {checkedAt ? (
          <Text className="text-caption text-text-muted">Checked at {checkedAt}</Text>
        ) : null}
      </View>

      <View className="flex-row flex-wrap">
        {pickupChecksFor(flow, office).map((check) => (
          <View
            key={check.code}
            className={`${columns === 2 ? "w-1/2" : "w-full"} flex-row items-start gap-2 py-1 pr-2`}
            accessibilityLabel={`${check.label}: passed`}
          >
            {/* The glyph sits on the label's first line however many lines it wraps to. */}
            <View
              className="mt-0.5 h-5 w-5 items-center justify-center rounded-pill"
              style={{ backgroundColor: colors.success }}
            >
              <Check size={12} color={colors.accentOn} strokeWidth={3} />
            </View>
            {/*
              Wraps, never truncates: "Specification matches" and "Box and wrap
              ready" lost their ends to an ellipsis in a half-width column even
              at 1x, and this card is what the shop signs under.
            */}
            <Text className="min-w-0 flex-1 text-body text-text-secondary">
              {check.label}
            </Text>
          </View>
        ))}
      </View>

      {counts?.length ? (
        <View className="gap-2 border-t border-outline-subtle pt-3">
          <Text className="text-caption text-text-muted">
            {flow === "rider_packs" ? "Counted together, unpacked" : "Counted together"}
          </Text>
          {counts.map((line) => {
            const counted = line.countedQuantity.toLocaleString("en-PH");
            const expected = line.expectedQuantity.toLocaleString("en-PH");
            return (
              <View
                key={line.key}
                // Under large text on a narrow phone the figure goes under the
                // name, so the name is never squeezed into broken syllables.
                className={columns === 2 ? "flex-row items-baseline gap-3" : "gap-1"}
                accessibilityLabel={`${line.itemName}: counted ${counted} of ${expected}`}
              >
                <Text
                  className={`${columns === 2 ? "min-w-0 flex-1 " : ""}text-body text-text-secondary`}
                  numberOfLines={2}
                >
                  {line.itemName}
                </Text>
                <Text
                  className="text-body-lg font-bold text-text-primary"
                  style={{ fontVariant: ["tabular-nums"] }}
                >
                  {counted}
                  <Text className="text-body text-text-muted"> of {expected}</Text>
                </Text>
              </View>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}
