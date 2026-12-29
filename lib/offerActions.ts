import * as api from "@/lib/api";
import { cashAcceptance, isCashOrder } from "@/lib/cash";
import { closedFromRefusal, dispatchClosedSentence } from "@/lib/dispatchHours";
import { offerIdOf } from "@/lib/dispatchOffer";
import { forgetOfferRead } from "@/lib/offerRead";
import { tripKnownIdle, useActiveTrip } from "@/store/activeTrip";
import { noteOfferAnswered, offerKey } from "@/store/liveOffer";
import { useRiderApply } from "@/store/riderApply";
import { useSession } from "@/store/session";

/**
 * Accept and Decline on a job offer, wherever the offer is on screen: the
 * map's own card and the app-shell overlay (`components/ShellOffer.tsx`) share
 * this, so the two can never answer the same offer differently.
 *
 * The screen keeps its own busy and error state; this only talks to GRIDGO
 * and adopts what it answers.
 */

/**
 * One answer per offer at a time, held synchronously and shared by every
 * surface: a second press before the screen re-renders, the other button, or
 * the other card all find it taken (review of gridgo-rider#250). Released when
 * the request settles, so a refused answer can be tried again.
 */
const answering = new Set<string>();

const answerKey = offerKey;

/** Whether Accept or Decline is already on its way for this offer. */
export function offerAnswerInFlight(offer: api.Order): boolean {
  return answering.has(answerKey(offer));
}

/** Test seam. */
export function resetOfferAnswersForTests(): void {
  answering.clear();
}

/** Said when Accept is refused because the app does not yet know the rider holds no job. */
export const TRIP_UNCONFIRMED_LINE = "Checking for a delivery in progress. Try Accept again in a moment.";

export type OfferActionResult =
  | { ok: true }
  | { ok: false; message: string; closed: api.OperatingStatus | null }
  /** Another answer for this offer is already on its way: nothing was sent. */
  | { ok: false; inFlight: true };

/**
 * `onAccepted` runs before the trip is adopted, so a screen can mark the offer
 * as answered before the offer leaves it — never "no longer available".
 */
export async function acceptDispatchOffer(
  offer: api.Order,
  { onAccepted }: { onAccepted?: () => void } = {},
): Promise<OfferActionResult> {
  const key = answerKey(offer);
  if (answering.has(key)) return { ok: false, inFlight: true };
  /*
    The server accepts a second reservation whatever the rider holds, and
    adopting it here replaces the trip. So Accept needs a trip read for this
    rider that has answered and found no job; until then it asks again.
  */
  const riderId = useSession.getState().user?.id ?? null;
  if (!tripKnownIdle(useActiveTrip.getState(), riderId)) {
    if (!useActiveTrip.getState().order && !useActiveTrip.getState().reconciling) {
      void useActiveTrip.getState().refresh(riderId, "refresh");
    }
    return { ok: false, closed: null, message: TRIP_UNCONFIRMED_LINE };
  }
  answering.add(key);
  const finishAcceptance = useActiveTrip.getState().beginOfferAcceptance();
  try {
    const offerId = offerIdOf(offer);
    // A cash accept is only reachable after the have-the-cash tick (`OfferSheet`).
    const accepted =
      isCashOrder(offer) && offerId
        ? await api.acceptOffer(offer.id, offerId, cashAcceptance(offer, offerId))
        : await api.acceptOffer(offer.id, offerId);
    // Answered for every surface before anything re-renders: it never comes back.
    noteOfferAnswered(offer);
    forgetOfferRead();
    onAccepted?.();
    const { setOrder } = useActiveTrip.getState();
    setOrder(accepted);
    // One of a Starter rider's five orders is now used.
    const user = useSession.getState().user;
    if (user && user.verificationStatus === "pending") void useRiderApply.getState().load(user.id);
    // Shop milestones describe the original pickup, never a prepaid office leg.
    if (accepted.fulfillmentMode === "delivery" && accepted.activeTrip?.kind !== "redelivery") {
      void api
        .recordShopMilestone(accepted.id, "heading_to_shop")
        .then((next) => {
          if (useActiveTrip.getState().order === accepted && next.id === accepted.id) setOrder(next);
        })
        .catch(() => undefined);
    }
    return { ok: true };
  } catch (e) {
    const closed = closedFromRefusal(e);
    return {
      ok: false,
      closed,
      message: closed
        ? dispatchClosedSentence(closed.scheduledReviewAt)
        : e instanceof TypeError
          ? "Check this phone's connection, then try again."
          : api.apiErrorMessage(e, "That offer could not be accepted. Try again."),
    };
  } finally {
    finishAcceptance();
    answering.delete(key);
  }
}

export const DECLINED_LINE = "Declined. GRIDGO is offering it to the next rider.";

export async function declineDispatchOffer(offer: api.Order): Promise<OfferActionResult> {
  const offerId = offerIdOf(offer);
  if (!offerId) return { ok: false, closed: null, message: "That offer could not be declined. Try again." };
  const key = answerKey(offer);
  if (answering.has(key)) return { ok: false, inFlight: true };
  answering.add(key);
  try {
    await api.declineOffer(offer.id, offerId);
    noteOfferAnswered(offer);
    forgetOfferRead();
    return { ok: true };
  } catch (e) {
    return { ok: false, closed: null, message: api.apiErrorMessage(e, "That offer could not be declined. Try again.") };
  } finally {
    answering.delete(key);
  }
}
