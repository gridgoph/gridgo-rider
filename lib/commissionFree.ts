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

/** A status read older than this says nothing about now: a Super Admin can switch the week off. */
export const COMMISSION_FREE_FRESH_MS = 60_000;

/**
 * One read of `GET /me/rider-commission-free`. `ok: false` is a read that
 * failed; `perk: null` with `ok: true` is an API without the week.
 */
export type CommissionFreeRead = { ok: boolean; perk: CommissionFree | null; atMs: number };

/**
 * The two instants a held read changes meaning: after `staleAtMs` it is too
 * old to trust, and after `endsAtMs` its active week is over. Both belong to
 * the rider's status, not to any one offer; `useCommissionFree` turns each
 * into state at that exact instant, so a memoised render sees it change.
 */
export function commissionFreeInstants(read: CommissionFreeRead | null): {
  staleAtMs: number | null;
  endsAtMs: number | null;
} {
  if (!read) return { staleAtMs: null, endsAtMs: null };
  const perk = read.perk;
  const end = perk?.state === "active" && perk.commissionFreeEndDate ? Date.parse(perk.commissionFreeEndDate) : NaN;
  return { staleAtMs: read.atMs + COMMISSION_FREE_FRESH_MS, endsAtMs: Number.isFinite(end) ? end : null };
}

/**
 * What an offer may rely on: the rider's last status read, whether it is
 * already too old to trust, and whether its active week is already over.
 * `stale` and `ended` are inputs, never computed from a clock inside the pay
 * calculation, which the React Compiler memoises (review of gridgo-rider#254).
 */
export type CommissionFreeView = { read: CommissionFreeRead | null; stale: boolean; ended: boolean };

/** The view of `read` at `nowMs`. For a first render and for tests; the hook keeps it current. */
export function commissionFreeViewAt(read: CommissionFreeRead | null, nowMs: number): CommissionFreeView {
  const { staleAtMs, endsAtMs } = commissionFreeInstants(read);
  return {
    read,
    stale: staleAtMs != null && nowMs > staleAtMs,
    ended: endsAtMs != null && nowMs > endsAtMs,
  };
}

/** Whether a fresh status read rules the uplift out: the week is off, absent from the API, or over. */
function upliftRuledOut(view: CommissionFreeView | null): boolean {
  if (!view?.read?.ok || view.stale) return false;
  const read = view.read;
  const perk = read.perk;
  if (!perk || !perk.enabled || perk.state === "ended") return true;
  return perk.state === "active" && view.ended;
}

export type OfferPayLines = {
  label: "You earn" | "You earn at least";
  earnedMinor: number;
  detail: string | null;
};

/**
 * What an offer says the rider takes home.
 *
 * The offer carries the normal share (`riderPayoutMinor`, `riderCommissionBps`).
 * The commission-free uplift is decided by the server when the delivery
 * completes, and whether this rider and this order qualify is not on the
 * offer (gridgo-api `docs/RIDER_COMMISSION_FREE_API.md`). So the app promises
 * no uplift and names no date (review of gridgo-rider#254):
 *
 * - the normal line — the payout and its share of the fee — when the uplift
 *   cannot apply: a review order, or a fresh status read that says the week is
 *   off or over by the current clock;
 * - otherwise "You earn at least" the payout, beside the delivery fee and with
 *   no percentage. True for every rider: the payout is the floor either way.
 *
 * Never a figure above the server's `riderPayoutMinor`; nothing is computed.
 *
 * Pass the whole `CommissionFreeView` from `useCommissionFree`: its `stale` and
 * `ended` flags flip at those instants, so a memoised call is recomputed then.
 */
export function offerPayLines(
  offer: Parameters<typeof riderPay>[0] & { reviewData?: boolean },
  view: CommissionFreeView | null,
): OfferPayLines {
  const pay = riderPay(offer);
  if (!pay.split || offer.reviewData === true || upliftRuledOut(view)) {
    return { label: "You earn", earnedMinor: pay.earnedMinor, detail: riderPayDetail(pay) };
  }
  return {
    label: "You earn at least",
    earnedMinor: pay.earnedMinor,
    detail: `Of the ${formatPhp(pay.deliveryFeeMinor)} delivery fee`,
  };
}
