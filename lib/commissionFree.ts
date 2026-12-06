import type { WalletDelivery } from "@/lib/api";
import { formatPhp } from "@/lib/api";
import { riderPay, riderPayDetail } from "@/lib/riderPay";
import type { CommissionFree } from "@/lib/riderOnboarding";

/**
 * The commission-free week on the Wallet tab (issue report 0B4E7B07,
 * gridgo-api `docs/RIDER_COMMISSION_FREE_API.md`).
 *
 * Everything here is read from the server: the state, the day, the start date
 * and the end timestamp. The app never counts days itself and never decides a
 * delivery was free — a row is free only when the wallet's own delivery row
 * says so, because the incentive is decided when the delivery completes.
 *
 * While a Super Admin has the period switched off (`enabled: false`, as in
 * production until the release owner turns it on) the card does not exist.
 */

const MANILA = "Asia/Manila";
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export type FreeWeekCard = {
  state: CommissionFree["state"];
  /** "Day 1 of 7", "7 days" before the first delivery, "Ended" after. */
  dayLabel: string;
  title: string;
  /** One flag per day of the period: true is a day already reached. */
  segments: boolean[];
  footer: string;
};

/** "Nov 27" from a Manila calendar date (`YYYY-MM-DD`). */
export function calendarDateLabel(date: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) return "";
  return `${MONTHS[Number(match[2]) - 1]} ${Number(match[3])}`;
}

/** "Dec 4" — the Manila date of an instant, so a 15:59Z end reads as that evening in Manila. */
export function manilaDateLabel(iso: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "";
  return new Intl.DateTimeFormat("en-US", { timeZone: MANILA, month: "short", day: "numeric" }).format(at);
}

/** "Dec 4, 11:59 PM" — the end of the period, in Manila time. */
export function freeUntilLabel(endIso: string): string {
  const at = new Date(endIso);
  if (Number.isNaN(at.getTime())) return "";
  const time = new Intl.DateTimeFormat("en-US", { timeZone: MANILA, hour: "numeric", minute: "2-digit" }).format(at);
  return `${manilaDateLabel(endIso)}, ${time}`;
}

/** The Wallet card, or null when the period is switched off or the API did not answer. */
export function freeWeekCard(perk: CommissionFree | null | undefined): FreeWeekCard | null {
  if (!perk?.enabled) return null;
  const total = perk.totalDays > 0 ? perk.totalDays : 7;
  const day = Math.min(total, Math.max(0, perk.day));
  const end = perk.commissionFreeEndDate ? freeUntilLabel(perk.commissionFreeEndDate) : "";
  const start = perk.commissionFreeStartDate ? calendarDateLabel(perk.commissionFreeStartDate) : "";

  if (perk.state === "active" && end) {
    return {
      state: "active",
      dayLabel: `Day ${Math.max(1, day)} of ${total}`,
      title: `You keep 100% until ${end}`,
      segments: Array.from({ length: total }, (_, index) => index < Math.max(1, day)),
      footer: start ? `Started ${start}, your first delivery.` : "Started on your first delivery.",
    };
  }
  if (perk.state === "ended") {
    return {
      state: "ended",
      dayLabel: "Ended",
      title: end ? `Your commission-free week ended ${end}` : "Your commission-free week has ended",
      segments: Array.from({ length: total }, () => true),
      footer: "The normal rider share applies to new deliveries.",
    };
  }
  return {
    state: "before_first_delivery",
    dayLabel: `${total} days`,
    title: `Keep 100% for your first ${total} days`,
    segments: Array.from({ length: total }, () => false),
    footer: `Your ${total} days start on your first delivery.`,
  };
}

/** "80%" from basis points, or null when the server did not say. */
function percent(bps: number | null | undefined): string | null {
  if (typeof bps !== "number" || !Number.isFinite(bps) || bps <= 0 || bps > 10_000) return null;
  return `${Math.round(bps / 100)}%`;
}

/**
 * The line under the deliveries while the period runs: "After Dec 4, the
 * normal 80% rider share applies. We'll remind you a day before." The rate is
 * the configured normal one from `GET /settings`; without it the sentence
 * simply drops the number rather than guess one.
 */
export function afterFreeWeekNote(perk: CommissionFree | null | undefined, normalBps: number | null | undefined): string | null {
  const card = freeWeekCard(perk);
  if (card?.state !== "active" || !perk?.commissionFreeEndDate) return null;
  const rate = percent(normalBps);
  const share = rate ? `the normal ${rate} rider share` : "the normal rider share";
  return `After ${manilaDateLabel(perk.commissionFreeEndDate)}, ${share} applies. We'll remind you a day before.`;
}

/** Wallet delivery rows the server marked commission-free, by order. A redelivery leg is its own row and is left out. */
export function freeDeliveriesByOrder(deliveries: readonly WalletDelivery[] | null | undefined): Map<string, WalletDelivery> {
  const rows = new Map<string, WalletDelivery>();
  for (const row of deliveries ?? []) {
    if (row.commissionFree && !row.redeliveryId && !rows.has(row.orderId)) rows.set(row.orderId, row);
  }
  return rows;
}

/**
 * Whether a delivery completed now may be commission-free. The server decides
 * that at completion, not at the offer: on while a Super Admin has it on, for
 * the rider's first delivery (which starts the week) and until the week's
 * end. Review-data accounts never earn it, and the app cannot see that, so
 * this is "may", never "will".
 */
function mayBeFreeAtDelivery(perk: CommissionFree | null | undefined, nowMs: number): boolean {
  if (!perk?.enabled) return false;
  if (perk.state === "before_first_delivery") return true;
  if (perk.state !== "active" || !perk.commissionFreeEndDate) return false;
  const end = Date.parse(perk.commissionFreeEndDate);
  return Number.isFinite(end) && nowMs <= end;
}

export type OfferPayLines = {
  label: "You earn" | "You earn at least";
  earnedMinor: number;
  detail: string | null;
};

/**
 * What an offer says the rider takes home.
 *
 * The offer carries the normal share (`riderPayoutMinor`, `riderCommissionBps`
 * snapshotted at checkout); the commission-free uplift to the whole fee is
 * applied only when the delivery completes (gridgo-api
 * `docs/RIDER_COMMISSION_FREE_API.md`, "Completion snapshots"). So while the
 * week may apply, the normal share is the floor, not the answer: the card
 * says "at least" and names the whole fee as the ceiling, instead of "80% of
 * the fee" — which during the week was simply untrue (6 Dec end-to-end test).
 * Nothing here computes a payout: both figures are the server's.
 */
export function offerPayLines(
  offer: Parameters<typeof riderPay>[0],
  perk: CommissionFree | null | undefined,
  nowMs: number,
): OfferPayLines {
  const pay = riderPay(offer);
  if (!pay.split || !mayBeFreeAtDelivery(perk, nowMs)) {
    return { label: "You earn", earnedMinor: pay.earnedMinor, detail: riderPayDetail(pay) };
  }
  const fee = formatPhp(pay.deliveryFeeMinor);
  const when =
    perk?.state === "active" && perk.commissionFreeEndDate
      ? `Commission-free until ${freeUntilLabel(perk.commissionFreeEndDate)}`
      : "Your first delivery is commission-free";
  return {
    label: "You earn at least",
    earnedMinor: pay.earnedMinor,
    detail: `${when}: up to the whole ${fee} fee. GRIDGO confirms it at delivery.`,
  };
}
