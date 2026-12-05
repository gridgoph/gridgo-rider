import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";

import { useApproval } from "@/hooks/useApproval";
import type { Order } from "@/lib/api";
import { currentOffer, serverClockOffsetMs } from "@/lib/dispatchOffer";
import { subscribeLive } from "@/lib/live";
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
} from "@/store/liveOffer";
import { usePushPromptStore } from "@/store/pushPrompt";
import { useIsRiderOnline } from "@/store/riderOnline";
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
 * notifications explainer, and a confirmation the rider has not answered yet
 * (Sign out, Clear notifications), which is answered the safe way. Each is a
 * native sheet nothing in React can draw over — so each closes instead.
 */
export function offerYieldingSheetOpen(input: { updateSheet: boolean; pushPrompt: boolean; confirm: boolean }): boolean {
  return input.updateSheet || input.pushPrompt || input.confirm;
}

export function useYieldingSheetOpen(): boolean {
  const updateSheet = useAppUpdate((s) => s.open != null);
  const pushPrompt = usePushPromptStore((s) => s.open);
  const confirm = useSheets((s) => Boolean(s.confirm && !s.confirm.settled));
  return offerYieldingSheetOpen({ updateSheet, pushPrompt, confirm });
}

function yieldingSheetOpenNow(): boolean {
  const confirm = useSheets.getState().confirm;
  return offerYieldingSheetOpen({
    updateSheet: useAppUpdate.getState().open != null,
    pushPrompt: usePushPromptStore.getState().open,
    confirm: Boolean(confirm && !confirm.settled),
  });
}

type Feed = { offers: Order[]; offsetMs: number; sentAt: number };

export type ShellOfferFeed = {
  /** Reading at all: an online, approved rider between jobs, and the map not in front. */
  watching: boolean;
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
 * An offer found while a yielding sheet is up is also handed to
 * `store/liveOffer.ts`, which closes the sheet.
 */
export function useShellOfferFeed(): ShellOfferFeed {
  const userId = useSession((s) => s.user?.id ?? null);
  const online = useIsRiderOnline(userId);
  const canWork = useApproval().canWork;
  const inTrip = useActiveTrip((s) => s.order != null);
  const mapFocused = useLiveOffer((s) => s.mapFocused);
  const coveredId = useLiveOffer((s) => (s.covered && offerArriving(s) ? s.covered.orderId : null));
  const holdMs = useLiveOffer((s) => s.covered?.holdMs ?? null);

  const watching = Boolean(userId) && online && canWork && !inTrip && !mapFocused;

  const [feed, setFeed] = useState<Feed | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const dropped = useRef(new Set<string>());
  const readRef = useRef<() => void>(() => undefined);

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

  const offer = watching && feed ? currentOffer(feed.offers, userId, now + feed.offsetMs) : null;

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

  /*
    Launch and every return to the front: until an offer read answers, the
    automatic sheets wait — a live offer may already be there, unread.
    Bounded, so a phone with no connection still gets its sheets.
  */
  const waitingForWork = Boolean(userId) && online && canWork && !inTrip;
  useEffect(() => {
    if (!waitingForWork) {
      endOfferCheck();
      return;
    }
    let limit: ReturnType<typeof setTimeout> | null = null;
    const begin = () => {
      beginOfferCheck();
      if (limit) clearTimeout(limit);
      limit = setTimeout(endOfferCheck, OFFER_CHECK_LIMIT_MS);
    };
    if (AppState.currentState === "active") begin();
    const sub = AppState.addEventListener("change", (next) => {
      if (next === "active") begin();
    });
    return () => {
      sub.remove();
      if (limit) clearTimeout(limit);
      endOfferCheck();
    };
  }, [waitingForWork]);

  // An offer is one account's: a different rider on this phone owes nothing about it.
  useEffect(() => clearCoveredOffer, [userId]);

  const reload = useCallback(() => readRef.current(), []);
  const drop = useCallback((orderId: string) => {
    dropped.current.add(orderId);
    setFeed((current) => (current ? { ...current, offers: current.offers.filter((o) => o.id !== orderId) } : current));
  }, []);

  return {
    watching,
    offer,
    serverNowMs: now + (feed?.offsetMs ?? 0),
    sentAt: watching ? (feed?.sentAt ?? null) : null,
    reload,
    drop,
  };
}
