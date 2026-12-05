import * as api from "@/lib/api";
import { currentOffer, serverClockOffsetMs } from "@/lib/dispatchOffer";
import { traceStartup } from "@/lib/startupTrace";
import { offerCheckAnswered, offerCheckMark, useLiveOffer, withoutAnswered } from "@/store/liveOffer";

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
 * A joiner that names the offer it is after (`want`) is served only an answer
 * that carries that very offer, still live by the server's clock: an alert's
 * tap for offer B must land on B, never on an older answer that held A. When
 * the joined answer cannot confirm it, a current read is made.
 *
 * Reads that react to a change (a live invalidation, after Accept or
 * Decline) never join: they must start after the change. `forgetOfferRead`
 * drops anything held when the rider acts on an offer, and a read that was
 * already on its way then cannot put its answer back (review of
 * gridgo-rider#250). Answered offers are left out of every answer.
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
/** Bumped by `forgetOfferRead`: a read from before it never fills the cache. */
let generation = 0;

/**
 * The newest answer that carried an offer, kept apart from `last`
 * (gridgo-rider#248). The app shell keeps reading while the map is covered,
 * so by the time the map comes back into focus a newer read may already be
 * in flight — slow, or about to fail — while an answer that found the live
 * offer is in hand. A joiner that names that offer is given it at once.
 */
let lastWithOffer: { userId: string | null; read: OfferRead; at: number } | null = null;

/** The answer as it stands now: answered offers left out, whenever it arrived. */
function current(read: OfferRead): OfferRead {
  return { ...read, offers: withoutAnswered(read.offers, useLiveOffer.getState().answered) };
}

/** Whether this answer shows `orderId` as the rider's live offer right now. */
export function readShowsLiveOffer(read: OfferRead, userId: string | null, orderId: string): boolean {
  const serverNow = Date.now() + serverClockOffsetMs(read.serverTime, (read.sentAt + read.receivedAt) / 2);
  return currentOffer(current(read).offers, userId, serverNow)?.id === orderId;
}

function fresh(userId: string | null): Promise<OfferRead> {
  const sentAt = Date.now();
  const startedIn = generation;
  const mark = offerCheckMark(userId);
  traceStartup("offer_read_start", { via: "fresh" });
  const promise = api.listDispatchOffers().then((result) => {
    const receivedAt = Date.now();
    traceStartup("offer_read_end", { ok: true, ms: receivedAt - sentAt, offers: result.offers.length });
    const read = { ...result, sentAt, receivedAt };
    // An answer from after the launch or resume: the sheets need not wait on it any more.
    offerCheckAnswered(mark);
    if (startedIn === generation) {
      if (read.offers.length) lastWithOffer = { userId, read, at: receivedAt };
      else if (lastWithOffer?.userId === userId && lastWithOffer.at < receivedAt) lastWithOffer = null;
    }
    return current(read);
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

export function readDispatchOffers(
  userId: string | null,
  options: { join?: boolean; want?: string | null } = {},
): Promise<OfferRead> {
  const { join, want } = options;
  if (!join) return fresh(userId);

  const found = lastWithOffer;
  if (want && found && found.userId === userId && Date.now() - found.at <= REUSE_MS && readShowsLiveOffer(found.read, userId, want)) {
    traceStartup("offer_read_start", { via: "joined" });
    return Promise.resolve(current(found.read));
  }

  const held = last;
  if (held && held.userId === userId) {
    const reusable =
      held.settledAt == null || (!held.joined && Date.now() - held.settledAt <= REUSE_MS);
    if (reusable) {
      held.joined = true;
      traceStartup("offer_read_start", { via: "joined" });
      if (!want) return held.promise.then(current);
      // Named: the shared answer must carry that offer, or a current read decides.
      return held.promise.then(
        (read) => (readShowsLiveOffer(read, userId, want) ? current(read) : fresh(userId)),
        () => fresh(userId),
      );
    }
  }
  return fresh(userId);
}

/** Drop any held read: the rider acted, so the next read must be new. */
export function forgetOfferRead(): void {
  generation += 1;
  last = null;
  lastWithOffer = null;
}
