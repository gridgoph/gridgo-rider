import { tripDestination } from "@/lib/tripNav";
import type { Order, WalletDelivery } from "@/lib/api";
import { riderPay, riderPayDetail } from "@/lib/riderPay";

/** Order states that mean the delivery happened and the fee is earned. */
export const DELIVERED_STATES = [
  "delivered",
  "issue_window_open",
  "completed",
  "payout_released",
] as const;

export type EarningsEntry = {
  orderId: string;
  title: string;
  /** Where it went, for recognising the job in a list. */
  dropoff: string;
  /** ISO timestamp of the delivery, best available from the order. */
  at: string;
  /** What the rider earned for this job — their share of the fee — in centavos. */
  feeMinor: number;
  /** The gross delivery fee the client paid, in centavos. */
  deliveryFeeMinor: number;
  /** "85% of the ₱25.00 delivery fee", or null when the rider kept it all. */
  detail: string | null;
};

export type EarningsSummary = {
  /** Earnings from deliveries completed today, in centavos. */
  todayMinor: number;
  /** Number of deliveries completed today. */
  todayCount: number;
  /** Earnings from every completed delivery this account has, in centavos. */
  allTimeMinor: number;
  /** GRIDGO kept a share of at least one fee, so the footnote says so. */
  split: boolean;
  /** Newest first. */
  entries: EarningsEntry[];
};

export function isDeliveredState(state: string): boolean {
  return (DELIVERED_STATES as readonly string[]).includes(state);
}

/** When the delivery actually landed, from the timeline where possible. */
export function deliveredAt(order: Order): string {
  const proof = order.deliveryEvidence;
  if (proof?.recordedAt && proof.riderId === order.riderId) return proof.recordedAt;
  // Collection by the client can open the issue window days after the rider left.
  if (!order.cash) {
    const hub = order.timeline.find((entry) => entry.state === "awaiting_collection");
    if (hub) return hub.at;
  }
  const delivered = [...order.timeline]
    .reverse()
    .find((entry) => entry.state === "delivered" || entry.state === "issue_window_open");
  return delivered?.at ?? order.updatedAt;
}

/** Same calendar day in the phone's own timezone. */
export function isSameLocalDay(iso: string, nowMs: number): boolean {
  const then = new Date(iso);
  if (Number.isNaN(then.getTime())) return false;
  const now = new Date(nowMs);
  return (
    then.getFullYear() === now.getFullYear() &&
    then.getMonth() === now.getMonth() &&
    then.getDate() === now.getDate()
  );
}

/**
 * Build the earnings view for one rider.
 *
 * The wallet lists the last 100 completed deliveries, one row per order.
 * Match by order so collection, payout and repeated reads never add a second
 * fare. Older deliveries and the map still use the order projection.
 */
export function summariseEarnings(
  orders: Order[],
  riderId: string | null,
  nowMs: number = Date.now(),
  deliveries: readonly WalletDelivery[] = [],
): EarningsSummary {
  const entries: EarningsEntry[] = [];
  const saved = new Map(deliveries.map((row) => [row.orderId, row]));

  for (const order of orders) {
    if (!riderId || order.riderId !== riderId) continue;
    const row = saved.get(order.id);
    // A cash return also enters awaiting_collection. The advance and any
    // later repayment are wallet movements, never proof of a delivery.
    if (order.cash && !row?.redeliveryId && !order.activeTrip && order.cash.status !== "collected") continue;
    const hub = !order.cash && order.state === "awaiting_collection";
    if (!row && !hub && !isDeliveredState(order.state)) continue;

    const pay = riderPay(row ?? order);
    entries.push({
      orderId: order.id,
      title: order.title,
      dropoff: tripDestination(order).label,
      at: row?.completedAt ?? deliveredAt(order),
      feeMinor: pay.earnedMinor,
      deliveryFeeMinor: pay.deliveryFeeMinor,
      detail: riderPayDetail(pay),
    });
  }

  entries.sort((a, b) => (a.at < b.at ? 1 : -1));

  const today = entries.filter((entry) => isSameLocalDay(entry.at, nowMs));

  return {
    todayMinor: today.reduce((sum, entry) => sum + entry.feeMinor, 0),
    todayCount: today.length,
    allTimeMinor: entries.reduce((sum, entry) => sum + entry.feeMinor, 0),
    split: entries.some((entry) => entry.detail !== null),
    entries,
  };
}

/** Short date for an earnings row: "Today", "Yesterday", or "8 Aug". */
export function earningsDayLabel(iso: string, nowMs: number = Date.now()): string {
  const then = new Date(iso);
  if (Number.isNaN(then.getTime())) return "";
  if (isSameLocalDay(iso, nowMs)) return "Today";
  if (isSameLocalDay(iso, nowMs - 24 * 60 * 60 * 1000)) return "Yesterday";
  return then.toLocaleDateString("en-PH", { day: "numeric", month: "short" });
}
