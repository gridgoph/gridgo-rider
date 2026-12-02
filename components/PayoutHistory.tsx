import { ChevronDown, ChevronUp } from "lucide-react-native";
import { useState } from "react";
import { Text, View } from "react-native";

import { InlineNotice } from "@/components/InlineNotice";
import { Pressable } from "@/components/Pressable";
import { SecondaryButton } from "@/components/SecondaryButton";
import { SkeletonText } from "@/components/Skeleton";
import { StatusChip } from "@/components/StatusChip";
import { useThemeColors } from "@/hooks/useTheme";
import * as api from "@/lib/api";
import { orderReference } from "@/lib/orderReference";
import { dayLabel, deliveriesLabel, payoutChip, payoutNote, payoutWhenLine } from "@/lib/riderPayouts";

type Props = {
  payouts: api.RiderPayout[] | null;
  error: string | null;
  /** More rows on the server; Show more reads them. */
  hasMore: boolean;
  loadingMore: boolean;
  onMore: () => void;
  onRetry: () => void;
  /** Order titles the rider already knows, so a payout line reads as a job. */
  titles: ReadonlyMap<string, string>;
};

/**
 * Every payout attempt, newest first: Paid with its date, time and transfer
 * reference; Being sent while Operations makes the transfer; Not paid when it
 * could not be sent. A row opens to the deliveries it covered — each one's
 * amount as the server recorded it, commission-free ones named.
 */
export function PayoutHistory({ payouts, error, hasMore, loadingMore, onMore, onRetry, titles }: Props) {
  return (
    <View className="gap-3" testID="payout-history">
      <Text className="text-h3 text-text-primary" accessibilityRole="header">
        Payouts
      </Text>
      {error && !payouts ? (
        <InlineNotice tone="error" icon="circle-x" title="Payouts did not load" body={error} actionLabel="Try again" onAction={onRetry} />
      ) : null}
      {payouts === null && !error ? (
        <View className="gg-card gap-3" accessibilityLabel="Loading your payouts">
          <SkeletonText width="40%" />
          <SkeletonText width="70%" />
          <SkeletonText width="55%" />
        </View>
      ) : null}
      {payouts && payouts.length === 0 ? (
        <Text className="text-body text-text-secondary">
          No payouts yet. Your first one is prepared at the payout time after your first delivery.
        </Text>
      ) : null}
      {payouts && payouts.length ? (
        <View className="gg-card-flush">
          {payouts.map((payout, index) => (
            <PayoutRow key={payout.id} payout={payout} last={index === payouts.length - 1} titles={titles} />
          ))}
        </View>
      ) : null}
      {hasMore ? (
        <SecondaryButton label={loadingMore ? "Loading…" : "Show older payouts"} onPress={onMore} disabled={loadingMore} />
      ) : null}
    </View>
  );
}

function PayoutRow({ payout, last, titles }: { payout: api.RiderPayout; last: boolean; titles: ReadonlyMap<string, string> }) {
  const colors = useThemeColors();
  const [open, setOpen] = useState(false);
  const chip = payoutChip(payout);
  const when = payoutWhenLine(payout);
  const note = payoutNote(payout);
  const amount = api.formatPhp(payout.amountMinor);
  const Chevron = open ? ChevronUp : ChevronDown;

  return (
    <View className={last ? "" : "border-b border-outline-subtle"} testID="payout-row">
      <Pressable
        onPress={() => setOpen((value) => !value)}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        aria-expanded={open}
        accessibilityLabel={`${chip.label}, ${amount}, ${deliveriesLabel(payout.deliveryCount)}, ${when}${payout.simulated ? ", test payout" : ""}`}
        accessibilityHint={open ? "Hides the deliveries" : "Shows the deliveries"}
        className="min-h-14 flex-row items-start gap-3 p-4"
        style={({ pressed }) => (pressed ? { opacity: 0.7 } : undefined)}
      >
        <View className="min-w-0 flex-1 gap-0.5">
          <Text className="text-body-lg font-bold text-text-primary" style={{ fontVariant: ["tabular-nums"] }}>
            {amount}
          </Text>
          <Text className="text-body text-text-secondary">{when}</Text>
          <Text className="text-caption text-text-muted">
            {payout.simulated ? `${deliveriesLabel(payout.deliveryCount)} · Test, no money moved` : deliveriesLabel(payout.deliveryCount)}
          </Text>
        </View>
        <View className="items-end gap-2">
          <StatusChip tone={chip.tone} icon={chip.icon} label={chip.label} />
          <Chevron size={18} color={colors.textMuted} />
        </View>
      </Pressable>

      {note ? <Text className="-mt-2 px-4 pb-3 text-body text-text-secondary">{note}</Text> : null}

      {open ? (
        <View className="gap-2 px-4 pb-4" testID="payout-orders">
          {payout.orders.map((order) => {
            const reference = orderReference(order.orderId);
            const title = titles.get(order.orderId);
            return (
              <View
                key={order.orderId}
                className="flex-row items-start justify-between gap-3 rounded-field bg-surface-variant px-3 py-2"
                accessibilityRole="text"
                accessibilityLabel={`${title ?? "Delivery"}, ${reference ?? ""}, ${api.formatPhp(order.amountMinor)}${order.commissionFree ? ", commission-free" : ""}${order.onHold ? ", on hold" : ""}`}
              >
                <View className="min-w-0 flex-1 gap-0.5">
                  <Text className="text-body text-text-primary" numberOfLines={1}>
                    {title ?? reference ?? "Delivery"}
                  </Text>
                  <Text className="text-caption text-text-muted">
                    {[title ? reference : null, dayLabel(order.completedAt)].filter(Boolean).join(" · ")}
                  </Text>
                </View>
                <View className="items-end gap-0.5">
                  <Text className="text-body font-bold text-text-primary" style={{ fontVariant: ["tabular-nums"] }}>
                    {api.formatPhp(order.amountMinor)}
                  </Text>
                  {order.commissionFree ? <Text className="text-caption font-bold text-success">Commission-free</Text> : null}
                  {order.onHold ? <Text className="text-caption font-bold text-text-primary">On hold</Text> : null}
                </View>
              </View>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}
