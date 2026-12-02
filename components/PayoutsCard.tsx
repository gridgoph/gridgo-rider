import { QrCode, TriangleAlert } from "lucide-react-native";
import { Text, View } from "react-native";

import { DestinationRow } from "@/components/DestinationRow";
import { EarningAmount } from "@/components/EarningAmount";
import { InlineNotice } from "@/components/InlineNotice";
import { StatusChip } from "@/components/StatusChip";
import { useThemeColors } from "@/hooks/useTheme";
import * as api from "@/lib/api";
import {
  cutoffRuleLine,
  deliveriesLabel,
  failedNoticeBody,
  holdNoticeBody,
  nextPayoutLine,
  PAYOUT_FAILED_COPY,
  payoutAccountLine,
  showsFailedNotice,
} from "@/lib/riderPayouts";

type Props = {
  summary: api.RiderPayoutSummary;
  /** Undefined while it loads; null when the rider has none yet. */
  account: api.RiderPayoutAccount | null | undefined;
  onPayoutDetails: () => void;
};

/**
 * Where the rider's prepaid earnings stand (gridgo-api#509): To be paid, On
 * hold and Paid, with the next payout time and the way to the payout QR.
 *
 * To be paid is the rider's own money, so it takes the earnings mark; On hold
 * and Paid stay ink. A payout that could not be sent, and a missing QR, lead
 * with a warning that names the fix and opens it. Every figure is the
 * server's, and To be paid already includes a payout that failed.
 */
export function PayoutsCard({ summary, account, onPayoutDetails }: Props) {
  const colors = useThemeColors();
  const failed = showsFailedNotice(summary);
  const noQr = account === null || (account !== undefined && !account.qr);

  return (
    <View className="gap-3" testID="payouts-card">
      {failed ? (
        <InlineNotice
          tone="warning"
          icon="triangle-alert"
          title={PAYOUT_FAILED_COPY}
          body={failedNoticeBody(summary)}
          actionLabel="Check payout QR"
          onAction={onPayoutDetails}
        />
      ) : noQr ? (
        <InlineNotice
          tone="warning"
          icon="triangle-alert"
          title="Add your payout QR"
          body="GRIDGO pays what you earn to a QR once a day. Without one, your payout waits."
          actionLabel="Add payout QR"
          onAction={onPayoutDetails}
        />
      ) : null}

      <View className="gg-card gap-4">
        <View className="gap-1">
          <View className="flex-row items-center justify-between gap-3">
            <Text className="text-overline text-text-muted">TO BE PAID</Text>
            {summary.simulated ? <StatusChip tone="neutral" icon="info" label="Test payouts" /> : null}
          </View>
          <EarningAmount minor={summary.toBePaid.amountMinor} size="display" className="self-start" />
          <Text className="text-body text-text-secondary" testID="payouts-next">
            {summary.toBePaid.deliveryCount
              ? `${deliveriesLabel(summary.toBePaid.deliveryCount)} · ${nextPayoutLine(summary)}`
              : `Nothing waiting. ${nextPayoutLine(summary)}.`}
          </Text>
        </View>

        <View className="gap-3 border-t border-outline-subtle pt-3">
          {summary.onHold.deliveryCount > 0 ? (
            <View className="gap-1" testID="payouts-on-hold">
              <TotalRow label="On hold" total={summary.onHold} />
              <View className="flex-row items-start gap-2">
                <View className="pt-0.5">
                  <TriangleAlert size={16} color={colors.warning} strokeWidth={2} />
                </View>
                <Text className="min-w-0 flex-1 text-body text-text-secondary">{holdNoticeBody(summary)}</Text>
              </View>
            </View>
          ) : null}
          <TotalRow label="Paid" total={summary.paid} />
          <Text className="text-caption text-text-muted">{cutoffRuleLine(summary)}</Text>
        </View>
      </View>

      <View className="gg-card-flush">
        <DestinationRow
          icon={QrCode}
          label="Payout details"
          detail={account === undefined ? "Loading…" : payoutAccountLine(account)}
          onPress={onPayoutDetails}
          last
        />
      </View>
    </View>
  );
}

function TotalRow({ label, total }: { label: string; total: api.RiderPayoutTotal }) {
  const amount = api.formatPhp(total.amountMinor);
  return (
    <View
      className="flex-row items-center justify-between gap-3"
      accessibilityRole="text"
      accessibilityLabel={`${label}, ${amount}, ${deliveriesLabel(total.deliveryCount)}`}
    >
      <View className="min-w-0 flex-1">
        <Text className="text-body-lg text-text-primary">{label}</Text>
        <Text className="text-caption text-text-muted">{deliveriesLabel(total.deliveryCount)}</Text>
      </View>
      <Text className="text-body-lg font-bold text-text-primary" style={{ fontVariant: ["tabular-nums"] }}>
        {amount}
      </Text>
    </View>
  );
}
