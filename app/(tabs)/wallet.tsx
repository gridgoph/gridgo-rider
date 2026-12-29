import { Sticker } from "@/components/Sticker";
import { useDesignPreview } from "@/hooks/useDesignPreview";
import { QrCode } from "lucide-react-native";
import { useReadVersion } from "@/hooks/useReadVersion";
import { useLiveRefresh } from "@/hooks/useLiveRefresh";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useMemo, useState } from "react";
import { RefreshControl, ScrollView, Text, View } from "react-native";

import { ApprovalChip } from "@/components/ApprovalChip";
import { ApprovalNotice } from "@/components/ApprovalNotice";
import { DestinationRow } from "@/components/DestinationRow";
import { CommissionFreeCard } from "@/components/CommissionFreeCard";
import { EarningAmount } from "@/components/EarningAmount";
import { EmptyState } from "@/components/EmptyState";
import { PayoutHistory } from "@/components/PayoutHistory";
import { PayoutsCard } from "@/components/PayoutsCard";
import { StatusChip } from "@/components/StatusChip";
import { WalletCard } from "@/components/WalletCard";
import { InlineNotice } from "@/components/InlineNotice";
import { Screen } from "@/components/Screen";
import { EarningsSkeleton } from "@/components/SkeletonScreens";
import { ScreenHeader } from "@/components/ScreenHeader";
import { useThemeColors } from "@/hooks/useTheme";
import * as api from "@/lib/api";
import type { RiderPayoutAccount } from "@/lib/riderOnboarding";
import { useApproval } from "@/hooks/useApproval";
import { cashEnabled, chipPesos } from "@/lib/cash";
import { afterFreeWeekNote, freeDeliveriesByOrder, freeWeekCard } from "@/lib/commissionFree";
import { earningsDayLabel, summariseEarnings } from "@/lib/riderEarnings";
import { deliveryPayoutChip, PAYOUT_HOLD_COPY, payoutAccountLine, timeLabel } from "@/lib/riderPayouts";
import { useSession } from "@/store/session";

/**
 * The rider's money: the cash wallet, then what they earned.
 *
 * The wallet (gridgo-api#360, `GET /me/rider-wallet`) is what cash jobs draw
 * on — accepting one holds GRIDGO's share of it — so it leads, with its
 * balance, top-up and every movement (`WalletCard`). While a Super Admin has
 * cash switched off, top-up and the cash wording go but the balance and its
 * history stay readable: money already in a wallet does not vanish with the
 * setting. Earnings stay below it as they were.
 *
 * While a Super Admin has the commission-free week on, its card leads
 * (`CommissionFreeCard`, gridgo-api `docs/RIDER_COMMISSION_FREE_API.md`) and a
 * delivery the server marked free shows its fee and GRIDGO's share of it,
 * which is zero. Switched off, none of it shows, past free deliveries included.
 *
 * Daily payouts (gridgo-api#509, `docs/RIDER_PAYOUTS_API.md`) lead when the
 * API reports them: To be paid, On hold and Paid from the wallet read, the way
 * to Payout details, and the payout history from `GET /me/rider-payouts`. Each
 * delivery row then says where its earning stands. While cash is off, the cash
 * wallet steps aside unless it holds money or history — a ₱0.00 balance beside
 * "To be paid" only asks which one is the rider's pay.
 *
 * Match the rider's orders with the wallet's saved deliveries. Each
 * figure is the rider's share of the fee (`riderPayoutMinor`); the gross the
 * client paid is secondary, under it.
 */
/** Payouts read per page; a rider is paid at most once a day. */
const PAYOUT_PAGE = 20;

export default function WalletScreen() {
  const preview = useDesignPreview();
  const router = useRouter();
  const colors = useThemeColors();
  const beginRead = useReadVersion();
  const user = useSession((s) => s.user);
  const approval = useApproval();

  const [orders, setOrders] = useState<api.Order[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [wallet, setWallet] = useState<Awaited<ReturnType<typeof api.getRiderWallet>> | null>(null);
  const [walletError, setWalletError] = useState<string | null>(null);
  const [cashOn, setCashOn] = useState(false);
  const [normalShareBps, setNormalShareBps] = useState<number | null>(null);
  // Undefined until read; null when the rider has not added a payout QR.
  const [payoutAccount, setPayoutAccount] = useState<RiderPayoutAccount | null | undefined>(undefined);
  const [payoutPage, setPayoutPage] = useState<api.RiderPayoutPage | null>(null);
  const [payoutError, setPayoutError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const beginWalletRead = useReadVersion();
  const beginMoreRead = useReadVersion();
  const canWork = approval.canWork;

  // Approved riders only: the route answers 403 to anyone else, and an
  // unapproved account sees its approval notice instead.
  const reloadWallet = useCallback(async () => {
    const isCurrent = beginWalletRead();
    if (!canWork) return;
    const [settings, next, account, page] = await Promise.allSettled([
      api.getSettings(),
      api.getRiderWallet(),
      api.getRiderPayoutAccount(),
      api.listRiderPayouts({ limit: PAYOUT_PAGE }),
    ]);
    if (!isCurrent()) return;
    // A new first page replaces any older pages a Show more had added.
    beginMoreRead();
    setLoadingMore(false);
    if (account.status === "fulfilled") setPayoutAccount(account.value.payoutAccount);
    if (page.status === "fulfilled") {
      setPayoutPage(page.value);
      setPayoutError(null);
    } else {
      setPayoutError(
        api.apiErrorMessage(page.reason, "Your payouts did not load. Check the phone's connection and pull down to try again."),
      );
    }
    if (settings.status === "fulfilled") {
      setCashOn(cashEnabled(settings.value));
      setNormalShareBps(settings.value.riderCommissionBps ?? null);
    }
    if (next.status === "fulfilled") {
      setWallet(next.value);
      setWalletError(null);
    } else {
      setWalletError(
        api.apiErrorMessage(next.reason, "Your wallet did not load. Check the phone's connection and pull down to try again."),
      );
    }
  }, [beginWalletRead, beginMoreRead, canWork]);

  const loadMorePayouts = useCallback(async () => {
    const offset = payoutPage?.nextOffset;
    if (offset == null || loadingMore) return;
    const isCurrent = beginMoreRead();
    setLoadingMore(true);
    try {
      const next = await api.listRiderPayouts({ limit: PAYOUT_PAGE, offset });
      if (!isCurrent()) return;
      setPayoutPage((current) => ({
        payouts: [
          ...(current?.payouts ?? []),
          ...next.payouts.filter((row) => !current?.payouts.some((held) => held.id === row.id)),
        ],
        nextOffset: next.nextOffset,
      }));
    } catch (e) {
      if (!isCurrent()) return;
      setPayoutError(api.apiErrorMessage(e, "Older payouts did not load. Try again."));
    } finally {
      if (isCurrent()) setLoadingMore(false);
    }
  }, [beginMoreRead, loadingMore, payoutPage?.nextOffset]);

  const reload = useCallback(async () => {
    const isCurrent = beginRead();
    try {
      const next = await api.listOrders();
      if (!isCurrent()) return;
      setOrders(next);
      setError(null);
    } catch (e) {
      if (!isCurrent()) return;
      setError(
        api.apiErrorMessage(
          e,
          "Your earnings did not load. Check the phone's connection and pull down to try again.",
        ),
      );
      setOrders((current) => current ?? []);
    }
  }, [beginRead]);

  /*
    The pull gesture owns `refreshing`. Setting it on focus spun the
    pull-to-refresh control over the title every time the rider opened this
    tab, with no pull behind it. The figures still re-fetch on focus — quietly,
    under the totals already on screen.
  */
  const pullToRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await Promise.all([reload(), reloadWallet()]);
    } finally {
      setRefreshing(false);
    }
  }, [reload, reloadWallet]);

  useLiveRefresh(["orders", "payouts", "identity"], reload);
  useLiveRefresh(["orders", "payouts", "settings", "identity"], reloadWallet);

  useFocusEffect(
    useCallback(() => {
      void reload();
      void reloadWallet();
    }, [reload, reloadWallet]),
  );

  const summary = useMemo(
    () => summariseEarnings(orders ?? [], user?.id ?? null, Date.now(), wallet?.deliveries),
    [orders, user?.id, wallet?.deliveries],
  );
  const freeCard = approval.canWork ? freeWeekCard(wallet?.wallet.commissionFree) : null;
  const freeOn = freeCard !== null;
  // Switched off, a delivery that was free keeps its 100% payout but stops naming the week.
  const freeRows = useMemo(
    () => freeDeliveriesByOrder(freeOn ? wallet?.deliveries : null),
    [freeOn, wallet?.deliveries],
  );
  const freeNote = approval.canWork ? afterFreeWeekNote(wallet?.wallet.commissionFree, normalShareBps) : null;
  const payoutSummary = approval.canWork ? (wallet?.wallet.payouts ?? null) : null;
  const payoutByOrder = useMemo(() => {
    const map = new Map<string, api.DeliveryPayoutStatus>();
    for (const row of wallet?.deliveries ?? []) {
      if (row.payoutStatus && !row.redeliveryId) map.set(row.orderId, row.payoutStatus);
    }
    return map;
  }, [wallet?.deliveries]);
  const orderTitles = useMemo(
    () => new Map((orders ?? []).map((order) => [order.id, order.title] as const)),
    [orders],
  );
  // With cash off, an empty cash wallet is noise beside the payouts: show it only when it holds something.
  const cashWalletShown =
    cashOn ||
    !payoutSummary ||
    !wallet ||
    wallet.wallet.balanceMinor !== 0 ||
    wallet.wallet.reservedMinor !== 0 ||
    wallet.activity.length > 0 ||
    wallet.incidents.length > 0;

  return (
    <Screen edges={preview ? ["top", "left", "right"] : ["top"]}>
      <ScrollView
        className="flex-1"
        contentContainerClassName="gg-page gap-6 pb-10 pt-3"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void pullToRefresh()}
            tintColor={colors.textMuted}
          />
        }
      >
        <ScreenHeader
          title="Wallet"
          subtitle={preview ? null :
            cashOn
              ? "Your cash wallet, and what you earned."
              : payoutSummary
                ? "What you earned, and when GRIDGO pays you."
                : "Your balance, and what you earned."
          }
          status={<ApprovalChip />}
        />

        {!approval.canWork ? <ApprovalNotice /> : null}

        {preview && orders !== null && approval.canWork && !error ? (
          <View className="gap-1 rounded-card bg-action-yellow p-4" testID="today-ticket">
            <Text className="text-overline text-action-yellow-on">EARNED TODAY</Text>
            <Text className="text-display text-action-yellow-on" adjustsFontSizeToFit numberOfLines={1}>
              {api.formatPhp(summary.todayMinor)}
            </Text>
            <Text className="text-body text-action-yellow-on">
              {summary.todayCount === 0 ? "No deliveries closed yet today." :
                `${summary.todayCount} ${summary.todayCount === 1 ? "delivery" : "deliveries"} closed today.`}
            </Text>
          </View>
        ) : null}

        {freeCard ? <CommissionFreeCard card={freeCard} /> : null}

        {payoutSummary ? (
          <PayoutsCard
            summary={payoutSummary}
            account={payoutAccount}
            onPayoutDetails={() => router.push("/wallet/payout")}
          />
        ) : null}

        {approval.canWork && cashWalletShown ? (
          <WalletCard
            wallet={wallet}
            error={walletError}
            cashOn={cashOn}
            onRetry={() => void reloadWallet()}
            onTopup={(amountMinor) =>
              router.push({ pathname: "/wallet/topup", params: amountMinor ? { amount: String(amountMinor) } : {} })
            }
          />
        ) : null}

        {approval.canWork ? (
          <View className="gg-card-flush">
            <DestinationRow
              icon={QrCode} sticker="wallet"
              label="Payout details"
              detail={payoutAccount === undefined ? "The QR GRIDGO pays your deliveries to" : payoutAccountLine(payoutAccount)}
              onPress={() => router.push("/wallet/payout")}
              last
            />
          </View>
        ) : null}

        {!preview && orders !== null && approval.canWork ? (
          <Text className="pt-2 text-h3 text-text-primary" accessibilityRole="header">
            Earnings
          </Text>
        ) : null}

        {error && approval.canWork ? (
          <InlineNotice
            tone="error"
            icon="circle-x"
            title="Earnings did not load"
            body={error}
            actionLabel="Try again"
            onAction={() => void reload()}
          />
        ) : null}

        {orders === null && approval.canWork ? <EarningsSkeleton /> : null}

        {orders !== null && approval.canWork ? (
          <>
            {/* Today, as one number. The reason a rider opens this tab. */}
            {!preview ? <View className="gg-card gap-1">
              <Text className="text-overline text-text-muted">EARNED TODAY</Text>
              <EarningAmount minor={summary.todayMinor} size="display" className="self-start" />
              <Text className="text-body text-text-secondary">
                {summary.todayCount === 0
                  ? "No deliveries closed yet today."
                  : summary.todayCount === 1
                    ? "1 delivery closed today."
                    : `${summary.todayCount} deliveries closed today.`}
              </Text>
            </View> : null}

            {summary.entries.length ? (
              <View className="gap-3">
                <Text className="text-overline text-text-muted">DELIVERIES</Text>
                <View className="gg-card-flush">
                  {summary.entries.map((entry, index) => {
                    const free = freeRows.get(entry.orderId);
                    const payoutStatus = payoutByOrder.get(entry.orderId);
                    const payoutTag = deliveryPayoutChip(payoutStatus);
                    return (
                      <View
                        key={entry.orderId}
                        className={
                          index === summary.entries.length - 1
                            ? "min-h-14 flex-row items-start justify-between gap-4 p-4"
                            : "min-h-14 flex-row items-start justify-between gap-4 border-b border-outline-subtle p-4"
                        }
                        accessibilityRole="text"
                        accessibilityLabel={`${entry.title}, ${earningsDayLabel(entry.at)}, you earned ${api.formatPhp(entry.feeMinor)}${
                          free
                            ? `, delivery fee ${chipPesos(free.deliveryFeeMinor)}, GRIDGO share ${chipPesos(free.gridgoDeliveryShareMinor)}`
                            : entry.detail
                              ? `, ${entry.detail}`
                              : ""
                        }${payoutTag ? `, ${payoutTag.label}` : ""}`}
                      >
                        {preview ? <Sticker name="document" size={30} /> : null}
                        <View className="min-w-0 flex-1 gap-0.5">
                          <Text className="text-body-lg text-text-primary" numberOfLines={1}>
                            {entry.title}
                          </Text>
                          <Text className="text-body text-text-secondary" numberOfLines={1}>
                            {entry.dropoff}
                          </Text>
                          <Text className="text-caption text-text-muted">
                            {free
                              ? `${earningsDayLabel(entry.at)} · Delivery fee ${chipPesos(free.deliveryFeeMinor)}`
                              : earningsDayLabel(entry.at)}
                          </Text>
                          {payoutTag ? (
                            <View className="flex-row pt-1">
                              <StatusChip tone={payoutTag.tone} icon={payoutTag.icon === "info" ? "clock" : payoutTag.icon} label={payoutTag.label} />
                            </View>
                          ) : null}
                          {payoutStatus === "on_hold" ? (
                            <Text className="pt-1 text-caption text-text-secondary">{PAYOUT_HOLD_COPY}</Text>
                          ) : null}
                        </View>
                        <View className={preview ? "max-w-[46%] items-end gap-0.5" : "items-end gap-0.5"}>
                          <EarningAmount minor={entry.feeMinor} size="h3" />
                          {free ? (
                            <Text className="text-caption font-bold text-success">
                              {`GRIDGO share ${chipPesos(free.gridgoDeliveryShareMinor)}`}
                            </Text>
                          ) : entry.detail ? (
                            <Text className="text-caption text-text-muted">
                              {`of ${api.formatPhp(entry.deliveryFeeMinor)}`}
                            </Text>
                          ) : null}
                        </View>
                      </View>
                    );
                  })}
                </View>
                <Text className="text-caption text-text-muted">
                  {`${api.formatPhp(summary.allTimeMinor)} across ${summary.entries.length} ${summary.entries.length === 1 ? "delivery" : "deliveries"} on this account${summary.split ? ", after GRIDGO's share of each delivery fee" : ""}. ${
                    payoutSummary
                      ? `GRIDGO pays what is to be paid to your payout QR once a day, after ${timeLabel(payoutSummary.nextCutoffAt) || "the payout time"}.`
                      : "Operations settles the payout."
                  }`}
                </Text>
              </View>
            ) : null}

            {freeNote ? <Text className="text-body text-text-secondary">{freeNote}</Text> : null}

            {payoutSummary ? (
              <PayoutHistory
                payouts={payoutPage?.payouts ?? null}
                error={payoutError}
                hasMore={payoutPage?.nextOffset != null}
                loadingMore={loadingMore}
                onMore={() => void loadMorePayouts()}
                onRetry={() => void reloadWallet()}
                titles={orderTitles}
              />
            ) : null}

            {!summary.entries.length && !error ? (
              <EmptyState
                icon="earnings"
                title="Nothing earned yet"
                body="Every delivery you close adds your share of its fee here. The fee is banded by how far the drop-off is from the shop."
              />
            ) : null}
          </>
        ) : null}
      </ScrollView>
    </Screen>
  );
}
