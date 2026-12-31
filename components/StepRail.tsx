import { Check, X } from "lucide-react-native";
import { Text, View } from "react-native";

import { useThemeColors } from "@/hooks/useTheme";
import type { JobStepStatus } from "@/lib/jobProgress";

/** Disc diameter. */
const DISC = 28;

type Props = {
  steps: readonly { key: string; label: string; status: JobStepStatus }[];
  /** The whole rail in one sentence for a screen reader. */
  accessibilityLabel: string;
  /** One step per line, for text too large to fit side by side. */
  stacked?: boolean;
};

/**
 * A numbered sequence of steps on one rail.
 *
 * The current step takes `actionYellow` — the stepper allowance in the yellow
 * rule — because it is the same step the yellow button beside it performs.
 * Done is a filled disc with a tick, upcoming an outline with its number, and
 * a step held by a failed check an error outline with a cross: nothing on it
 * can be performed, so it gives the yellow back. Each reads in greyscale.
 *
 * `stacked` turns the same rail on its side, with labels at full text size.
 */
export function StepRail({ steps, accessibilityLabel, stacked = false }: Props) {
  const reached = steps.reduce((last, item, index) => (item.status === "upcoming" ? last : index), -1);

  if (stacked) {
    return (
      <View accessibilityRole="progressbar" accessibilityLabel={accessibilityLabel}>
        {steps.map((item, index) => {
          const last = index === steps.length - 1;
          return (
            <View key={item.key} className="flex-row gap-3">
              <View className="items-center">
                <StepDisc status={item.status} number={index + 1} />
                {last ? null : <View className={index < reached ? "w-0.5 flex-1 bg-accent" : "w-0.5 flex-1 bg-outline"} />}
              </View>
              <View style={{ minHeight: DISC }} className={last ? "min-w-0 flex-1 justify-center" : "mb-3 min-w-0 flex-1 justify-center"}>
                <Text className={LABEL[item.status]}>{item.label}</Text>
              </View>
            </View>
          );
        })}
      </View>
    );
  }

  return (
    <View
      className="flex-row items-start"
      accessibilityRole="progressbar"
      accessibilityLabel={accessibilityLabel}
    >
      {steps.map((item, index) => {
        return (
          <View key={item.key} className="flex-1 items-center gap-2">
            <View style={{ height: DISC }} className="w-full items-center justify-center">
              {/* Rail halves behind the disc: dark up to the step reached, quiet after it. */}
              <View className="absolute inset-x-0 top-1/2 h-0.5 flex-row">
                <View
                  className={index === 0 ? "flex-1" : index <= reached ? "flex-1 bg-accent" : "flex-1 bg-outline"}
                />
                <View
                  className={
                    index === steps.length - 1
                      ? "flex-1"
                      : index < reached
                        ? "flex-1 bg-accent"
                        : "flex-1 bg-outline"
                  }
                />
              </View>

              <StepDisc status={item.status} number={index + 1} />
            </View>

            <Text
              numberOfLines={2}
              maxFontSizeMultiplier={1.4}
              className={`text-center ${LABEL[item.status]}`}
            >
              {item.label}
            </Text>
          </View>
        );
      })}
    </View>
  );
}

const LABEL = {
  now: "text-caption font-bold text-text-primary",
  held: "text-caption font-bold text-text-primary",
  done: "text-caption text-text-secondary",
  upcoming: "text-caption text-text-muted",
} as const satisfies Record<JobStepStatus, string>;

function StepDisc({ status, number }: { status: JobStepStatus; number: number }) {
  const colors = useThemeColors();
  const done = status === "done";
  const now = status === "now";
  const held = status === "held";

  return (
    <View
      style={{
        width: DISC,
        height: DISC,
        ...(now ? { backgroundColor: colors.actionYellow } : null),
      }}
      className={
        done
          ? "items-center justify-center rounded-pill bg-accent"
          : now
            ? "items-center justify-center rounded-pill"
            : held
              ? "items-center justify-center rounded-pill border-2 border-error bg-surface"
              : "items-center justify-center rounded-pill border border-outline bg-surface"
      }
    >
      {done ? (
        <Check size={14} color={colors.accentOn} strokeWidth={3} />
      ) : held ? (
        <X size={14} color={colors.error} strokeWidth={3} />
      ) : (
        <Text
          maxFontSizeMultiplier={1.2}
          className={now ? "text-caption font-bold" : "text-caption font-bold text-text-muted"}
          style={now ? { color: colors.actionYellowOn } : undefined}
        >
          {number}
        </Text>
      )}
    </View>
  );
}
