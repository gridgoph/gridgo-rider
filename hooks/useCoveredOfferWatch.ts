import { useEffect } from "react";
import { AppState } from "react-native";

import { useApproval } from "@/hooks/useApproval";
import { currentOffer, serverClockOffsetMs } from "@/lib/dispatchOffer";
import { subscribeLive } from "@/lib/live";
import { readDispatchOffers } from "@/lib/offerRead";
import { useActiveTrip } from "@/store/activeTrip";
import { useAppUpdate } from "@/store/appUpdate";
import {
  clearCoveredOffer,
  lapseCoveredOffer,
  offerArrivedWhileCovered,
  offerArriving,
  useLiveOffer,
} from "@/store/liveOffer";
import { usePushPromptStore } from "@/store/pushPrompt";
import { useIsRiderOnline } from "@/store/riderOnline";
import { useSession } from "@/store/session";

/** Under the offer's 30 seconds with room to spare; a live dispatch hint is quicker still. */
export const COVERED_OFFER_POLL_MS = 10_000;
/** How long an untimed offer (an older API) holds the sheets, standing in for a countdown. */
export const UNTIMED_OFFER_HOLD_MS = 30_000;

/** Phone-clock milliseconds until a covered offer stops holding the sheets. */
export function coveredOfferHoldMs(expiresAt: string | null, serverOffsetMs: number, nowMs: number): number {
  const expires = expiresAt ? Date.parse(expiresAt) : NaN;
  if (!Number.isFinite(expires)) return UNTIMED_OFFER_HOLD_MS;
  return Math.max(0, expires - (nowMs + serverOffsetMs));
}

/**
 * The sheets that step aside for a job offer: the update notice and the
 * notifications explainer. Each opens on its own, unasked, so neither may
 * cost a rider a job (gridgo-rider#248).
 */
export function offerYieldingSheetOpen(input: { updateSheet: boolean; pushPrompt: boolean }): boolean {
  return input.updateSheet || input.pushPrompt;
}

/**
 * Keep reading offers while one of those sheets covers the map.
 *
 * The map reads offers only while it has focus, and a sheet pushed over it
 * takes that focus away — which is how an offer once ran its whole clock out
 * behind "Update completed". So while a yielding sheet is up for a rider who
 * is online, approved and between jobs, this reads `GET /dispatch/offers` on
 * every dispatch hint and every 10 seconds. An offer found is handed to
 * `store/liveOffer.ts`, the sheet sees it and closes, and the map's own focus
 * read joins this one (`lib/offerRead.ts`), so the card is up at once.
 *
 * Root-mounted, like the update check it answers.
 */
export function useCoveredOfferWatch(): void {
  const userId = useSession((s) => s.user?.id ?? null);
  const online = useIsRiderOnline(userId);
  const canWork = useApproval().canWork;
  const inTrip = useActiveTrip((s) => s.order != null);
  const updateSheet = useAppUpdate((s) => s.open != null);
  const pushPrompt = usePushPromptStore((s) => s.open);
  const found = useLiveOffer(offerArriving);
  const coveredId = useLiveOffer((s) => (s.covered && !s.covered.lapsed ? s.covered.orderId : null));
  const holdMs = useLiveOffer((s) => s.covered?.holdMs ?? null);

  const watching =
    Boolean(userId) && online && canWork && !inTrip && !found && offerYieldingSheetOpen({ updateSheet, pushPrompt });

  useEffect(() => {
    if (!watching) return;
    let stopped = false;
    let reading = false;
    let again = false;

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
        const offset = serverClockOffsetMs(result.serverTime, (result.sentAt + result.receivedAt) / 2);
        const offer = currentOffer(result.offers, userId, Date.now() + offset);
        if (offer) {
          offerArrivedWhileCovered({
            orderId: offer.id,
            expiresAt: offer.dispatchOffer?.expiresAt ?? null,
            readSentAt: result.sentAt,
            holdMs: coveredOfferHoldMs(offer.dispatchOffer?.expiresAt ?? null, offset, Date.now()),
          });
        }
      } catch {
        // The next hint or tick tries again; the sheet stays as it was.
      } finally {
        reading = false;
        if (again && !stopped) {
          again = false;
          void read();
        }
      }
    }

    void read();
    const handle = setInterval(() => void read(), COVERED_OFFER_POLL_MS);
    const unsubscribe = subscribeLive((resource) => {
      if (resource === "*" || resource === "dispatch" || resource === "orders") void read();
    });
    return () => {
      stopped = true;
      clearInterval(handle);
      unsubscribe();
    };
  }, [watching, userId]);

  // An offer is one account's: a different rider on this phone owes nothing about it.
  useEffect(() => clearCoveredOffer, [userId]);

  // A covered offer stops holding the sheets when its clock runs out, whether
  // or not the map was in front to show it.
  useEffect(() => {
    if (!coveredId || holdMs == null) return;
    const handle = setTimeout(() => lapseCoveredOffer(coveredId), holdMs);
    return () => clearTimeout(handle);
  }, [coveredId, holdMs]);
}
