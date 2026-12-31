import type { ReactNode } from "react";
import { Text, View } from "react-native";

type Props = {
  label: string;
  /** A string sets the plain value; a node (e.g. `EarningAmount`) renders as given. */
  value: string | ReactNode;
  /** Drop the hairline on the last row so it does not double the card edge. */
  last?: boolean;
  /** Stack label over value so long values stay readable at large text sizes. */
  stacked?: boolean;
};

/**
 * One line of a specification: what it is on the left, what it is set to on
 * the right, closed by a hairline. Used wherever the app states the agreed
 * facts of a job — size, material, quantity, deadline.
 */
export function SpecRow({ label, value, last = false, stacked = false }: Props) {
  return (
    <View
      className={
        stacked
          ? last
            ? "gap-1 py-3"
            : "gap-1 border-b border-outline-subtle py-3"
          : last
            ? "flex-row items-baseline justify-between gap-4 py-3"
            : "flex-row items-baseline justify-between gap-4 border-b border-outline-subtle py-3"
      }
    >
      <Text className="text-body text-text-secondary">{label}</Text>
      {typeof value === "string" ? (
        <Text className={stacked ? "text-body text-text-primary" : "shrink text-body text-text-primary"}>{value}</Text>
      ) : (
        value
      )}
    </View>
  );
}
