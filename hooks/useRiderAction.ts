import { useCashJourney } from "@/hooks/useCashJourney";
import { nextStop, tripDestination } from "@/lib/tripNav";
import { useSession } from "@/store/session";

import { riderAction } from "@/lib/riderAction";
import { useApproval } from "@/hooks/useApproval";
import { tripPhase } from "@/lib/riderOrder";
import { useActiveTrip } from "@/store/activeTrip";

/**
 * The next step of the job in hand, wherever the rider is in the app.
 *
 * Active reads this so the trip's next-step button and the status chip stay
 * on the same phase. Finding work is Offers, not a tab-bar action.
 */
export function useRiderAction() {
  const order = useActiveTrip((s) => s.order);
  const { canWork } = useApproval();
  const riderId = useSession(s => s.user?.id);
  const assigned = canWork && riderId && order?.riderId === riderId ? order : null;
  const journey = useCashJourney(assigned);
  const cash = journey.stage;
  const phase = tripPhase(order);
  const returnReview = journey.hold && phase !== "complete";
  return {
    phase,
    orderId: order?.id ?? null,
    action: returnReview ? null : riderAction(phase, order, canWork),
    cash,
    returnReview,
    reloadCash: journey.reload,
    cashError: journey.error,
    cashVersion: journey.version,
    heading: assigned ? nextStop(assigned, phase, cash) : null,
    destination: assigned && cash !== "checking" ? tripDestination(assigned, cash) : null,
  };
}

export type RiderActionState = ReturnType<typeof useRiderAction>;
