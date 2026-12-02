import type { DeliveryPayoutStatus, RiderPayout, RiderPayoutSummary } from "@/lib/api";
import { formatPhp } from "@/lib/api";
import { isSameLocalDay } from "@/lib/riderEarnings";
import type { PayoutHolder, RiderPayoutAccount } from "@/lib/riderOnboarding";

/**
 * Daily rider payouts, said the way a rider asks about them (gridgo-api
 * `docs/RIDER_PAYOUTS_API.md`, gridgo-api#509).
 *
 * Every figure is the server's integer centavos. Nothing is added up here
 * except the one sum the contract itself defines: none. "To be paid" already
 * carries the earnings of a payout that could not be sent, and the commission-
 * free share is whatever the server recorded on each delivery.
 */

/** The copy GRIDGO sends with a failed payout; the rider reads the same words here. */
export const PAYOUT_FAILED_COPY = "We could not pay you today. Check your payout QR.";

export const PAYOUT_HOLD_COPY =
  "A report about this delivery is open. Operations holds the payment until they decide who is responsible.";

export function deliveriesLabel(count: number): string {
  return count === 1 ? "1 delivery" : `${count} deliveries`;
}

/** "4:00 PM" on this phone. */
export function timeLabel(iso: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "";
  return at.toLocaleTimeString("en-PH", { hour: "numeric", minute: "2-digit" });
}

/** "Today", "Tomorrow", "Yesterday", else "2 Dec". */
export function dayLabel(iso: string, nowMs: number = Date.now()): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "";
  const day = 24 * 60 * 60 * 1000;
  if (isSameLocalDay(iso, nowMs)) return "Today";
  if (isSameLocalDay(iso, nowMs + day)) return "Tomorrow";
  if (isSameLocalDay(iso, nowMs - day)) return "Yesterday";
  return at.toLocaleDateString("en-PH", { day: "numeric", month: "short" });
}

/** "Today, 4:00 PM" — when something happened or will happen. */
export function whenLabel(iso: string | null | undefined, nowMs: number = Date.now()): string {
  if (!iso) return "";
  const day = dayLabel(iso, nowMs);
  const time = timeLabel(iso);
  return day && time ? `${day}, ${time}` : day || time;
}

/**
 * When the next payout is prepared. The cutoff is the shop payout time;
 * Operations sends the transfer after it, so the line says "after".
 */
export function nextPayoutLine(summary: Pick<RiderPayoutSummary, "nextCutoffAt">, nowMs: number = Date.now()): string {
  const day = dayLabel(summary.nextCutoffAt, nowMs);
  const time = timeLabel(summary.nextCutoffAt);
  if (!day || !time) return "GRIDGO pays riders once a day.";
  return `Next payout ${day === "Today" || day === "Tomorrow" ? day.toLowerCase() : `on ${day}`} after ${time}`;
}

/** The rule in one sentence, with the server's payout time. */
export function cutoffRuleLine(summary: Pick<RiderPayoutSummary, "nextCutoffAt">): string {
  const time = timeLabel(summary.nextCutoffAt);
  return time
    ? `Deliveries you finish before ${time} go in that day's payout. Later ones go in the next day's.`
    : "Deliveries go in the next daily payout.";
}

export type PayoutChip = {
  label: string;
  tone: "success" | "warning" | "info" | "neutral";
  icon: "circle-check" | "triangle-alert" | "clock" | "info";
};

/** One delivery's place on the ledger, for its earnings row. */
export function deliveryPayoutChip(status: DeliveryPayoutStatus | undefined): PayoutChip | null {
  switch (status) {
    case "paid":
      return { label: "Paid", tone: "success", icon: "circle-check" };
    case "on_hold":
      return { label: "On hold", tone: "warning", icon: "triangle-alert" };
    case "failed":
      return { label: "Next payout", tone: "warning", icon: "clock" };
    case "to_be_paid":
      return { label: "To be paid", tone: "neutral", icon: "clock" };
    default:
      return null;
  }
}

/** A payout attempt's state, for its history row. */
export function payoutChip(payout: Pick<RiderPayout, "status">): PayoutChip {
  switch (payout.status) {
    case "paid":
      return { label: "Paid", tone: "success", icon: "circle-check" };
    case "failed":
      return { label: "Not paid", tone: "warning", icon: "triangle-alert" };
    default:
      return { label: "Being sent", tone: "info", icon: "clock" };
  }
}

/** The line under a history row's amount: when, and the reference once paid. */
export function payoutWhenLine(payout: RiderPayout, nowMs: number = Date.now()): string {
  if (payout.status === "paid") {
    const when = whenLabel(payout.paidAt, nowMs);
    return payout.reference ? `${when} · Ref ${payout.reference}` : when;
  }
  if (payout.status === "failed") return whenLabel(payout.failedAt ?? payout.cutoffAt, nowMs);
  return `Prepared ${whenLabel(payout.createdAt, nowMs)}`;
}

/** What a history row says beyond its numbers. */
export function payoutNote(payout: RiderPayout): string | null {
  if (payout.status === "failed") {
    return `${payout.failureMessage || PAYOUT_FAILED_COPY} The amount moves to the next payout.`;
  }
  if (payout.status === "pending") {
    return payout.orders.some((order) => order.onHold)
      ? "A report about one of these deliveries is open. Operations sends this payout once it is decided."
      : "Operations is sending this payout to your payout QR.";
  }
  return null;
}

/** Whether the Wallet leads with "We could not pay you today". */
export function showsFailedNotice(summary: RiderPayoutSummary | null | undefined): boolean {
  return Boolean(summary && summary.failed.deliveryCount > 0 && summary.failed.amountMinor > 0);
}

export function failedNoticeBody(summary: RiderPayoutSummary): string {
  return `${formatPhp(summary.failed.amountMinor)} for ${deliveriesLabel(summary.failed.deliveryCount)} moves to the next payout. Check that your payout QR is clear and still yours to use.`;
}

export function holdNoticeBody(summary: RiderPayoutSummary): string {
  return summary.onHold.deliveryCount === 1
    ? "A report about one delivery is open. Operations holds its payment until they decide who is responsible."
    : `Reports about ${summary.onHold.deliveryCount} deliveries are open. Operations holds their payment until they decide who is responsible.`;
}

const HOLDER_LABELS: Record<PayoutHolder, string> = {
  mine: "Mine",
  family: "Family",
  other: "Someone else",
};

/** The Payout details row's second line: whose QR GRIDGO pays, or that there is none. */
export function payoutAccountLine(account: RiderPayoutAccount | null | undefined): string {
  if (!account?.qr) return "Add the QR GRIDGO pays you to";
  return account.holder === "mine"
    ? account.accountName
    : `${account.accountName} · ${HOLDER_LABELS[account.holder] ?? "Someone else"}`;
}
