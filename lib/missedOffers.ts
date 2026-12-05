import type { Notification } from "@/lib/api";
import { DISPATCH_OFFER_TYPES } from "@/lib/push";

/**
 * Offers this rider was sent and never saw (review of gridgo-rider#250).
 *
 * An offer that ran out while GRIDGO was in the background, or while a read
 * stalled, never reached a screen, so nothing on screen can say it left. The
 * evidence is the server's own: each offer writes a dispatch notification to
 * this rider's inbox (gridgo-api `docs/RIDER_MAP_HOME_API.md`), and that row
 * stays after the offer ends. A row older than the longest countdown
 * Operations can set is an offer that has certainly ended. What became of the
 * job after it is not known here, so the copy does not say.
 */

/** `riderOfferTimeoutSeconds` is at most 120: past that, any offer has ended. */
export const OFFER_WINDOW_MAX_MS = 120_000;
/** How far back a fresh launch looks: long enough for a missed offer, short enough to be news. */
export const MISSED_OFFER_LOOKBACK_MS = 10 * 60_000;

export function missedOffers(input: {
  items: readonly Notification[];
  sinceMs: number;
  nowMs: number;
  /** Offers that reached a screen, or that the rider answered, this session. */
  known: ReadonlySet<string>;
  /** Notification rows already reported. */
  reported: ReadonlySet<string>;
  tripOrderId: string | null;
}): Notification[] {
  return input.items.filter((item) => {
    if (!item.type || !DISPATCH_OFFER_TYPES.has(item.type) || !item.orderId) return false;
    if (item.read || input.reported.has(item.id) || input.known.has(item.orderId)) return false;
    if (item.orderId === input.tripOrderId) return false;
    const at = Date.parse(item.at);
    return Number.isFinite(at) && at >= input.sinceMs && at + OFFER_WINDOW_MAX_MS <= input.nowMs;
  });
}

export function missedOfferLine(count: number): string {
  return count === 1
    ? "A job offer came in while GRIDGO was not in front, and it is no longer available."
    : `${count} job offers came in while GRIDGO was not in front, and they are no longer available.`;
}
