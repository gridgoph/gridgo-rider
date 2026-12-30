import { useEffect } from "react";

import { useTripOrder } from "@/hooks/useTripOrder";
import { useSession } from "@/store/session";
import { pickupDraftKey, useTripProof } from "@/store/tripProof";

/** Both the checklist and signature must open on the same hydrated assignment. */
export function usePickupOrder(id: string | null) {
  const trip = useTripOrder(id);
  const { order } = trip;
  const riderId = useSession((s) => s.user?.id ?? null);
  const key = order && order.id === id ? pickupDraftKey(order, riderId) : null;
  const hydrated = useTripProof((s) => s.hydrated);
  const migrate = useTripProof((s) => Boolean(
    key && order?.state === "rider_assigned" && !order.activeTrip && s.checklists[order.id],
  ));

  useEffect(() => {
    if (!hydrated) void useTripProof.getState().hydrate();
    else if (migrate && order) useTripProof.getState().migrateOriginal(order, riderId);
  }, [hydrated, migrate, order, riderId]);

  const draftKey = hydrated && !migrate ? key : null;
  return {
    ...trip,
    id,
    draftKey,
    order: draftKey ? order : null,
    loading: trip.loading || Boolean(key && !draftKey),
    error: order && !key ? "Check your assigned job on the map." : trip.error,
  };
}
