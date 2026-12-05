import * as api from "@/lib/api";
import { cashAcceptKey, isCashOrder } from "@/lib/cash";
import { closedFromRefusal, dispatchClosedSentence } from "@/lib/dispatchHours";
import { offerIdOf } from "@/lib/dispatchOffer";
import { forgetOfferRead } from "@/lib/offerRead";
import { useActiveTrip } from "@/store/activeTrip";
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

export type OfferActionResult =
  | { ok: true }
  | { ok: false; message: string; closed: api.OperatingStatus | null };

/**
 * `onAccepted` runs before the trip is adopted, so a screen can mark the offer
 * as answered before the offer leaves it — never "no longer available".
 */
export async function acceptDispatchOffer(
  offer: api.Order,
  { onAccepted }: { onAccepted?: () => void } = {},
): Promise<OfferActionResult> {
  const finishAcceptance = useActiveTrip.getState().beginOfferAcceptance();
  try {
    const offerId = offerIdOf(offer);
    // A cash accept is only reachable after the have-the-cash tick (`OfferSheet`).
    const accepted =
      isCashOrder(offer) && offerId
        ? await api.acceptOffer(offer.id, offerId, { shopCashConfirmed: true, idempotencyKey: cashAcceptKey(offerId) })
        : await api.acceptOffer(offer.id, offerId);
    forgetOfferRead();
    onAccepted?.();
    const { setOrder } = useActiveTrip.getState();
    setOrder(accepted);
    // One of a Starter rider's five orders is now used.
    const user = useSession.getState().user;
    if (user && user.verificationStatus === "pending") void useRiderApply.getState().load(user.id);
    // Tell the shop the rider is on the way. A notice, never a gate.
    if (accepted.fulfillmentMode === "delivery") {
      void api
        .recordShopMilestone(accepted.id, "heading_to_shop")
        .then((next) => {
          if (useActiveTrip.getState().order?.id === next.id) setOrder(next);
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
  }
}

export const DECLINED_LINE = "Declined. GRIDGO is offering it to the next rider.";

export async function declineDispatchOffer(offer: api.Order): Promise<OfferActionResult> {
  const offerId = offerIdOf(offer);
  if (!offerId) return { ok: false, closed: null, message: "That offer could not be declined. Try again." };
  try {
    await api.declineOffer(offer.id, offerId);
    forgetOfferRead();
    return { ok: true };
  } catch (e) {
    return { ok: false, closed: null, message: api.apiErrorMessage(e, "That offer could not be declined. Try again.") };
  }
}
