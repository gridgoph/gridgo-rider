import { Text, View } from "react-native";
import { EarningAmount } from "@/components/EarningAmount";
import { PrimaryButton } from "@/components/PrimaryButton";
import { Sticker } from "@/components/Sticker";
import type { Order } from "@/lib/api";
import { returnFare, type CashStage } from "@/lib/cash";
import { riderPay } from "@/lib/riderPay";
import { tripStepNote } from "@/lib/tripSteps";

/** No order, location or proof needs to survive the active trip refresh. */
export function deliverySummary(order: Order, cash: CashStage) {
  const note = tripStepNote(order, "complete", "done", cash);
  return {
    owner: order.riderId,
    title: order.title,
    heading: note === "Delivered." ? "Delivered" : note,
    earnedMinor: cash === "returned" ? returnFare(order)?.minor ?? null : riderPay(order).earnedMinor,
  };
}

export function DeliveryTicket({ summary, onDone }: {
  summary: ReturnType<typeof deliverySummary>;
  onDone: () => void;
}) {
  return (
    <View className="gap-3 rounded-t-xl border border-b-0 border-outline bg-surface p-4" testID="trip-panel">
      <View className="flex-row items-center gap-3" accessibilityRole="alert">
        <Sticker name="done" size={54} />
        <View className="min-w-0 flex-1">
          <Text className="text-h2 text-text-primary">{summary.heading}</Text>
          <Text className="text-body text-text-secondary" numberOfLines={2}>{summary.title}</Text>
        </View>
      </View>
      {summary.earnedMinor !== null ? (
        <View>
          <Text className="text-body text-text-secondary">You earned</Text>
          <EarningAmount minor={summary.earnedMinor} size="display" className="self-start" />
        </View>
      ) : null}
      <PrimaryButton label="Back to the map" onPress={onDone} size="large" />
    </View>
  );
}
