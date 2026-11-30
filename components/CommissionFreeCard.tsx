import { Text, View } from "react-native";

import type { FreeWeekCard } from "@/lib/commissionFree";

/**
 * The commission-free week at the top of the Wallet (issue report 0B4E7B07):
 * a dark card in both themes, the COMMISSION-FREE badge and the day count on
 * one line, the promise, a seven-segment bar and where it started.
 *
 * The badge and the reached days are yellow, as the report draws them; once
 * the week has ended both go quiet, because there is nothing left to point at.
 * The day count is also written out, so the bar never carries meaning alone.
 */
export function CommissionFreeCard({ card }: { card: FreeWeekCard }) {
  const ended = card.state === "ended";
  return (
    <View
      className="gap-3 rounded-card bg-inverse-surface p-5"
      accessibilityRole="summary"
      accessibilityLabel={`Commission-free. ${card.dayLabel}. ${card.title}. ${card.footer}`}
    >
      <View className="flex-row items-center justify-between gap-3">
        <View className={ended ? "rounded-pill bg-inverse-raised px-3 py-1" : "rounded-pill bg-action-yellow px-3 py-1"}>
          <Text className={ended ? "text-overline font-bold text-inverse-ink-muted" : "text-overline font-bold text-action-yellow-on"}>
            COMMISSION-FREE
          </Text>
        </View>
        <Text className="text-body text-inverse-ink-muted">{card.dayLabel}</Text>
      </View>
      <Text className="text-h3 text-inverse-ink">{card.title}</Text>
      <View className="flex-row gap-1.5" testID="commission-free-days">
        {card.segments.map((reached, index) => (
          <View
            key={index}
            testID={reached ? "commission-free-day-reached" : "commission-free-day"}
            className={
              reached && !ended
                ? "h-1.5 flex-1 rounded-pill bg-action-yellow"
                : reached
                  ? "h-1.5 flex-1 rounded-pill bg-inverse-ink-muted"
                  : "h-1.5 flex-1 rounded-pill bg-inverse-raised"
            }
          />
        ))}
      </View>
      <Text className="text-body text-inverse-ink-muted">{card.footer}</Text>
    </View>
  );
}
