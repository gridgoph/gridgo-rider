import type { Notification } from "@/lib/api";
import { missedOfferLine, missedOffers, OFFER_WINDOW_MAX_MS } from "@/lib/missedOffers";

/**
 * Offers that ended without reaching a screen, read from the rider's own
 * inbox — server evidence that the offer was made — and said with only what
 * is known (review of gridgo-rider#250).
 */
const NOW = Date.parse("2026-12-06T03:00:00.000Z");

function alert(partial: Partial<Notification>): Notification {
  return {
    id: "n1",
    userId: "user_rider",
    title: "New job offer",
    body: "A job near you",
    read: false,
    at: new Date(NOW - OFFER_WINDOW_MAX_MS - 1000).toISOString(),
    type: "rider_job_offered",
    orderId: "ord_1",
    ...partial,
  };
}

const base = { sinceMs: NOW - 10 * 60_000, nowMs: NOW, known: new Set<string>(), reported: new Set<string>(), tripOrderId: null };

it("finds an offer alert whose longest possible countdown has passed and that never reached a screen", () => {
  expect(missedOffers({ ...base, items: [alert({})] }).map((n) => n.id)).toEqual(["n1"]);
});

it("leaves alone an offer still within its window, seen, answered, read, reported, or the rider's own job", () => {
  const items = [alert({})];
  expect(missedOffers({ ...base, items: [alert({ at: new Date(NOW - 30_000).toISOString() })] })).toEqual([]);
  expect(missedOffers({ ...base, items, known: new Set(["ord_1"]) })).toEqual([]);
  expect(missedOffers({ ...base, items: [alert({ read: true })] })).toEqual([]);
  expect(missedOffers({ ...base, items, reported: new Set(["n1"]) })).toEqual([]);
  expect(missedOffers({ ...base, items, tripOrderId: "ord_1" })).toEqual([]);
});

it("ignores other alerts and anything before the window it looks back over", () => {
  expect(missedOffers({ ...base, items: [alert({ type: "order_delivered" })] })).toEqual([]);
  expect(missedOffers({ ...base, items: [alert({ orderId: undefined })] })).toEqual([]);
  expect(missedOffers({ ...base, items: [alert({ at: new Date(base.sinceMs - 1).toISOString() })] })).toEqual([]);
});

it("says only what is known: it is no longer available, not where the job went", () => {
  expect(missedOfferLine(1)).toBe("A job offer came in while GRIDGO was not in front, and it is no longer available.");
  expect(missedOfferLine(2)).toBe("2 job offers came in while GRIDGO was not in front, and they are no longer available.");
  expect(missedOfferLine(1)).not.toMatch(/next rider/);
});
