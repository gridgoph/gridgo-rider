import { ChevronLeft } from "lucide-react-native";
import type { ReactNode } from "react";
import { Pressable, Text, View } from "react-native";

import { FormScroll } from "@/components/FormScroll";
import { PrimaryButton } from "@/components/PrimaryButton";
import { Screen } from "@/components/Screen";
import { useThemeColors } from "@/hooks/useTheme";

export const APPLY_STEP_COUNT = 4;

type Props = {
  /**
   * 1–4. Null off the sign-up path (a Starter rider adding documents from
   * the map): no step bar, and `eyebrow` names the screen instead.
   */
  step: number | null;
  /** "1 MIN" — how long this step takes, said beside the count. */
  duration?: string;
  /** The overline when `step` is null: "UNLOCK MORE ORDERS". */
  eyebrow?: string;
  title: string;
  /** The line under the title; on the first two steps it opens in Bisaya. */
  lede: string;
  onBack: () => void;
  /** One line above the button: what is still missing. */
  note?: string | null;
  actionLabel: string;
  onAction: () => void;
  actionDisabled?: boolean;
  /** Errors and anything else that belongs with the action. */
  footerExtra?: ReactNode;
  children: ReactNode;
};

/**
 * One sign-up step (issue report 3D146B7C): a round back control and the
 * four-part progress bar, "STEP X OF 4 · N MIN", the title and its line, the
 * fields, and one yellow button pinned to the foot of the screen.
 *
 * The step's content scrolls when the keyboard needs room; the button does
 * not move, so it is always where the thumb left it.
 */
export function StepFrame({
  step,
  duration,
  eyebrow,
  title,
  lede,
  onBack,
  note,
  actionLabel,
  onAction,
  actionDisabled,
  footerExtra,
  children,
}: Props) {
  const colors = useThemeColors();

  return (
    <Screen>
      <View className="flex-1">
        <View className="gg-page flex-row items-center gap-4 pb-2 pt-3">
          <Pressable
            onPress={onBack}
            accessibilityRole="button"
            accessibilityLabel="Back"
            hitSlop={4}
            className="h-11 w-11 items-center justify-center rounded-pill border border-outline bg-surface"
          >
            {({ pressed }) => (
              <>
                <ChevronLeft size={20} color={colors.textPrimary} strokeWidth={2.25} />
                {pressed ? <View className="gg-pressed absolute inset-0 rounded-pill" /> : null}
              </>
            )}
          </Pressable>
          {step != null ? (
            <View
              className="flex-1 flex-row gap-1"
              accessible
              accessibilityRole="progressbar"
              accessibilityLabel={`Step ${step} of ${APPLY_STEP_COUNT}`}
              accessibilityValue={{ min: 0, max: APPLY_STEP_COUNT, now: step }}
            >
              {Array.from({ length: APPLY_STEP_COUNT }, (_, index) => (
                <View
                  key={index}
                  className={index < step ? "h-1 flex-1 rounded-pill bg-accent" : "h-1 flex-1 rounded-pill bg-outline"}
                />
              ))}
            </View>
          ) : null}
        </View>

        <FormScroll contentClassName="gg-page gap-4 pb-4 pt-2">
          <View className="gap-1">
            <Text className="text-overline font-bold text-text-muted">
              {step != null ? `STEP ${step} OF ${APPLY_STEP_COUNT}${duration ? ` · ${duration}` : ""}` : (eyebrow ?? "")}
            </Text>
            <Text className="text-h1 text-text-primary" accessibilityRole="header">
              {title}
            </Text>
            <Text className="text-body text-text-secondary">{lede}</Text>
          </View>
          {children}
        </FormScroll>

        <View className="gg-page gap-3 pb-4 pt-2">
          {footerExtra}
          {note ? (
            <Text className="text-center text-caption font-bold text-text-secondary">{note}</Text>
          ) : null}
          <PrimaryButton label={actionLabel} onPress={onAction} disabled={actionDisabled} size="large" />
        </View>
      </View>
    </Screen>
  );
}

/** A labelled field as the steps draw it: bold label, control, one quiet line. */
export function StepField({
  label,
  hint,
  error,
  children,
}: {
  label: string;
  hint?: string | null;
  error?: string | null;
  children: ReactNode;
}) {
  return (
    <View className="gap-2">
      <Text className="text-body font-bold text-text-primary">{label}</Text>
      {children}
      {error ? (
        <Text className="text-caption text-error">{error}</Text>
      ) : hint ? (
        <Text className="text-caption text-text-muted">{hint}</Text>
      ) : null}
    </View>
  );
}
