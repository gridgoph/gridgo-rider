import * as api from "@/lib/api";
import { traceStartup } from "@/lib/startupTrace";
import { endOfferCheck } from "@/store/liveOffer";

/**
 * One `GET /dispatch/offers` where two callers want the same answer.
 *
 * A rider who taps a job-offer alert with the app closed starts two reads at
 * nearly the same moment: the alert's own check that the offer is really
 * theirs, and the map's read as it comes into focus. Each is a full bearer +
 * network + server round trip, and the second only superseded the first. So
 * a read made with `join` shares one already in flight for the same account,
 * and a read that finished before anyone joined it is handed to exactly one
 * late joiner within `REUSE_MS` — the map mounting just after the alert's
 * read landed.
 *
 * Reads that react to a change (a live invalidation, after Accept or
 * Decline) never join: they must start after the change. `forgetOfferRead`
 * drops anything held when the rider acts on an offer.
 */

export type OfferRead = {
  offers: api.Order[];
  serverTime: string | null;
  /** Phone clock when the request left and when its answer arrived. */
  sentAt: number;
  receivedAt: number;
};

/** How long a finished read may still serve one late joiner. */
export const REUSE_MS = 10_000;

type Entry = {
  userId: string | null;
  promise: Promise<OfferRead>;
  settledAt: number | null;
  joined: boolean;
};

let last: Entry | null = null;

/**
 * The newest answer that carried an offer, kept apart from `last`
 * (gridgo-rider#248). The app shell keeps reading while the map is covered,
 * so by the time the map comes back into focus a newer read may already be
 * in flight — slow, or about to fail — while an answer that found a live
 * offer is in hand. A joining read is given that answer at once rather than
 * waiting out the offer's clock on the newer one.
 */
let lastWithOffer: { userId: string | null; read: OfferRead; at: number } | null = null;

export function readDispatchOffers(userId: string | null, options: { join?: boolean } = {}): Promise<OfferRead> {
  const held = last;
  const found = lastWithOffer;
  if (options.join && found && found.userId === userId && Date.now() - found.at <= REUSE_MS) {
    const newerSettled = held && held.userId === userId && held.settledAt != null && held.settledAt > found.at;
    if (!newerSettled) {
      traceStartup("offer_read_start", { via: "joined" });
      return Promise.resolve(found.read);
    }
  }
  if (options.join && held && held.userId === userId) {
    if (held.settledAt == null) {
      held.joined = true;
      traceStartup("offer_read_start", { via: "joined" });
      return held.promise;
    }
    if (!held.joined && Date.now() - held.settledAt <= REUSE_MS) {
      held.joined = true;
      traceStartup("offer_read_start", { via: "joined" });
      return held.promise;
    }
  }
  const sentAt = Date.now();
  traceStartup("offer_read_start", { via: "fresh" });
  const promise = api.listDispatchOffers().then((result) => {
    const receivedAt = Date.now();
    traceStartup("offer_read_end", { ok: true, ms: receivedAt - sentAt, offers: result.offers.length });
    const read = { ...result, sentAt, receivedAt };
    // An answer is in: whatever it says, the sheets need not wait on it any more.
    endOfferCheck();
    if (read.offers.length) lastWithOffer = { userId, read, at: receivedAt };
    else if (lastWithOffer?.userId === userId && lastWithOffer.at < receivedAt) lastWithOffer = null;
    return read;
  });
  const entry: Entry = { userId, promise, settledAt: null, joined: false };
  last = entry;
  promise.then(
    () => {
      entry.settledAt = Date.now();
    },
    (error: unknown) => {
      traceStartup("offer_read_end", {
        ok: false,
        ms: Date.now() - sentAt,
        ...(error instanceof api.ApiError ? { status: error.status } : {}),
      });
      if (last === entry) last = null;
    },
  );
  return promise;
}

/** Drop any held read: the rider acted, so the next read must be new. */
export function forgetOfferRead(): void {
  last = null;
  lastWithOffer = null;
}
