import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";

import { useApproval } from "@/hooks/useApproval";
import type { Order } from "@/lib/api";
import { currentOffer, serverClockOffsetMs } from "@/lib/dispatchOffer";
import { invalidate, subscribeLive } from "@/lib/live";
import { readDispatchOffers } from "@/lib/offerRead";
import { useActiveTrip } from "@/store/activeTrip";
import { useAppUpdate } from "@/store/appUpdate";
import {
  beginOfferCheck,
  clearCoveredOffer,
  endOfferCheck,
  lapseCoveredOffer,
  offerArrivedWhileCovered,
  offerArriving,
  OFFER_CHECK_LIMIT_MS,
  useLiveOffer,
  withoutAnswered,
} from "@/store/liveOffer";
import { usePushPromptStore } from "@/store/pushPrompt";
import { hydrateRiderOnline, useIsRiderOnline, useRiderOnline } from "@/store/riderOnline";
import { useSession } from "@/store/session";
import { useSheets } from "@/store/sheets";

/** Under the offer's 30 seconds with room to spare; a live dispatch hint is quicker still. */
export const SHELL_OFFER_POLL_MS = 10_000;
/** How long an untimed offer (an older API) holds the sheets, standing in for a countdown. */
export const UNTIMED_OFFER_HOLD_MS = 30_000;
/** The countdown's tick, as on the map. */
const COUNTDOWN_TICK_MS = 500;

/** Phone-clock milliseconds until a covered offer stops holding the sheets. */
export function coveredOfferHoldMs(expiresAt: string | null, serverOffsetMs: number, nowMs: number): number {
  const expires = expiresAt ? Date.parse(expiresAt) : NaN;
  if (!Number.isFinite(expires)) return UNTIMED_OFFER_HOLD_MS;
  return Math.max(0, expires - (nowMs + serverOffsetMs));
}

/**
 * The sheets that step aside for a job offer: the update notice, the
 * notifications explainer, a confirmation the rider has not answered yet
 * (Sign out, Clear notifications), which is answered the safe way, and a trip
 * confirmation (Set off, Already packed), which is left unanswered and can be
 * opened again. Each is a native sheet nothing in React can draw over — so
 * each closes instead.
 */
export function offerYieldingSheetOpen(input: {
  updateSheet: boolean;
  pushPrompt: boolean;
  confirm: boolean;
  tripSheet?: boolean;
}): boolean {
  return input.updateSheet || input.pushPrompt || input.confirm || Boolean(input.tripSheet);
}

export function useYieldingSheetOpen(): boolean {
  const updateSheet = useAppUpdate((s) => s.open != null);
  const pushPrompt = usePushPromptStore((s) => s.open);
  const confirm = useSheets((s) => Boolean(s.confirm && !s.confirm.settled));
  const tripSheet = useSheets((s) => s.tripSheet);
  return offerYieldingSheetOpen({ updateSheet, pushPrompt, confirm, tripSheet });
}

function yieldingSheetOpenNow(): boolean {
  const { confirm, tripSheet } = useSheets.getState();
  return offerYieldingSheetOpen({
    updateSheet: useAppUpdate.getState().open != null,
    pushPrompt: usePushPromptStore.getState().open,
    confirm: Boolean(confirm && !confirm.settled),
    tripSheet,
  });
}

type Feed = { offers: Order[]; offsetMs: number; sentAt: number };

export type ShellOfferFeed = {
  /**
   * Reading at all: an approved rider on a job (wherever they are, map
   * included — the trip panel draws no offer), or online between jobs with
   * the map not in front.
   */
  watching: boolean;
  /** On a job: an offer can only be seen and declined until this drop is done. */
  inTrip: boolean;
  offer: Order | null;
  serverNowMs: number;
  /** When the read behind `offer` left; null before the first one. */
  sentAt: number | null;
  reload: () => void;
  /** Take an answered offer off at once, before the next read. */
  drop: (orderId: string) => void;
};

/**
 * Job offers for every screen that is not the map (gridgo-rider#248).
 *
 * The map reads offers only while it has focus, so an offer once ran its whole
 * clock out behind "Update completed", and would equally on Jobs, Wallet,
 * Account or any pushed screen. While the map is not in front, this reads
 * `GET /dispatch/offers` on every dispatch hint and every 10 seconds for a
 * rider who is online, approved and between jobs, and hands the offer to the
 * app-shell overlay (`components/ShellOffer.tsx`). When the map comes back
 * into focus this stops and the map's own read takes over, joining this one
 * (`lib/offerRead.ts`), so there is never a second card.
 *
 * On a job it keeps reading, map included (review of gridgo-rider#250): the
 * API can reserve a second order for a rider who already holds one, and that
 * clock runs whatever screen the trip is on. The app holds one job at a time,
 * so there the offer is shown and can be declined, never accepted over the
 * trip in progress (`components/ShellOffer.tsx`).
 *
 * An offer found while a yielding sheet is up is also handed to
 * `store/liveOffer.ts`, which closes the sheet.
 */
export function useShellOfferFeed({ onTripRoute = false }: { onTripRoute?: boolean } = {}): ShellOfferFeed {
  const userId = useSession((s) => s.user?.id ?? null);
  const online = useIsRiderOnline(userId);
  const onlineKnown = useRiderOnline((s) => s.hydrated);
  const canWork = useApproval().canWork;
  const inTrip = useActiveTrip((s) => s.order != null);
  const mapFocused = useLiveOffer((s) => s.mapFocused);
  const coveredId = useLiveOffer((s) => (s.covered && offerArriving(s) ? s.covered.orderId : null));
  const holdMs = useLiveOffer((s) => s.covered?.holdMs ?? null);
  const answered = useLiveOffer((s) => s.answered);

  // The online switch is remembered per account; read it here, not only when the map mounts.
  useEffect(() => {
    void hydrateRiderOnline();
  }, []);

  // A trip screen (pickup, proof, signature…) counts as a job even before the trip store has loaded it.
  const onJob = inTrip || onTripRoute;
  const watching = Boolean(userId) && canWork && (onJob || (online && !mapFocused));

  const [feed, setFeed] = useState<Feed | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const dropped = useRef(new Set<string>());
  const readRef = useRef<() => void>(() => undefined);

  /*
    Declared before the reads below, so the launch's first read leaves after
    the hold begins and can end it.

    Launch and every return to the front: until an offer read that left after
    it answers, for this rider, the automatic sheets wait — a live offer may
    already be there, unread. Also while the stored online switch is still
    being read back: a rider who went offline is only known once it has.
    Bounded, so a phone with no connection still gets its sheets.
  */
  const waitingForWork = Boolean(userId) && canWork && !inTrip && (online || !onlineKnown);
  useEffect(() => {
    if (!waitingForWork) {
      endOfferCheck();
      return;
    }
    let limit: ReturnType<typeof setTimeout> | null = null;
    const begin = () => {
      beginOfferCheck(userId);
      if (limit) clearTimeout(limit);
      limit = setTimeout(endOfferCheck, OFFER_CHECK_LIMIT_MS);
    };
    if (AppState.currentState === "active") begin();
    const sub = AppState.addEventListener("change", (next) => {
      if (next !== "active") return;
      begin();
      // A read for this return, whichever surface is in front: one already
      // on its way left before it and cannot end the hold.
      invalidate("dispatch");
    });
    return () => {
      sub.remove();
      if (limit) clearTimeout(limit);
      endOfferCheck();
    };
  }, [waitingForWork, userId]);

  useEffect(() => {
    if (!watching) return;
    let stopped = false;
    let reading = false;
    let again = false;
    const droppedHere = dropped.current;

    async function read() {
      if (stopped || AppState.currentState !== "active") return;
      // A hint during a read asks for one more after it, never a second at once.
      if (reading) {
        again = true;
        return;
      }
      reading = true;
      try {
        const result = await readDispatchOffers(userId);
        if (stopped) return;
        const offsetMs = serverClockOffsetMs(result.serverTime, (result.sentAt + result.receivedAt) / 2);
        const offers = result.offers.filter((order) => !dropped.current.has(order.id));
        setFeed({ offers, offsetMs, sentAt: result.sentAt });
        setNow(Date.now());
        const offer = currentOffer(offers, userId, Date.now() + offsetMs);
        if (offer && yieldingSheetOpenNow()) {
          // The hit is what the hand-off needs; a queued hint must not race it.
          again = false;
          offerArrivedWhileCovered({
            orderId: offer.id,
            expiresAt: offer.dispatchOffer?.expiresAt ?? null,
            readSentAt: result.sentAt,
            holdMs: coveredOfferHoldMs(offer.dispatchOffer?.expiresAt ?? null, offsetMs, Date.now()),
          });
        }
      } catch {
        // The next hint or tick tries again.
      } finally {
        reading = false;
        if (again && !stopped) {
          again = false;
          void read();
        }
      }
    }

    readRef.current = () => void read();
    void read();
    const handle = setInterval(() => void read(), SHELL_OFFER_POLL_MS);
    const unsubscribe = subscribeLive((resource) => {
      if (resource === "*" || resource === "dispatch" || resource === "orders") void read();
    });
    return () => {
      stopped = true;
      readRef.current = () => undefined;
      clearInterval(handle);
      unsubscribe();
      // Whatever this saw is the map's now, or nobody's: never shown stale later.
      setFeed(null);
      droppedHere.clear();
    };
  }, [watching, userId]);

  const offer = watching && feed ? currentOffer(withoutAnswered(feed.offers, answered), userId, now + feed.offsetMs) : null;

  // The countdown ticks while there is an offer to count down.
  useEffect(() => {
    if (!offer) return;
    const handle = setInterval(() => setNow(Date.now()), COUNTDOWN_TICK_MS);
    return () => clearInterval(handle);
  }, [offer]);

  // A covered offer stops holding the sheets when its clock runs out.
  useEffect(() => {
    if (!coveredId || holdMs == null) return;
    const handle = setTimeout(() => lapseCoveredOffer(coveredId), holdMs);
    return () => clearTimeout(handle);
  }, [coveredId, holdMs]);

  // An offer is one account's: a different rider on this phone owes nothing about it.
  useEffect(() => clearCoveredOffer, [userId]);

  const reload = useCallback(() => readRef.current(), []);
  const drop = useCallback((orderId: string) => {
    dropped.current.add(orderId);
    setFeed((current) => (current ? { ...current, offers: current.offers.filter((o) => o.id !== orderId) } : current));
  }, []);

  return {
    watching,
    inTrip: onJob,
    offer,
    serverNowMs: now + (feed?.offsetMs ?? 0),
    sentAt: watching ? (feed?.sentAt ?? null) : null,
    reload,
    drop,
  };
}
