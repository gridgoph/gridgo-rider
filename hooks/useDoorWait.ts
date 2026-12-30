import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, type AppStateStatus } from "react-native";

import { useApproval } from "@/hooks/useApproval";
import { riderPreview, useDesignPreview } from "@/hooks/useDesignPreview";
import { useLiveRefresh } from "@/hooks/useLiveRefresh";
import { useReadVersion } from "@/hooks/useReadVersion";
import * as api from "@/lib/api";
import { doorAssignment, doorWaitSeconds } from "@/lib/doorWait";
import { useActiveTrip } from "@/store/activeTrip";
import { useSession } from "@/store/session";

/** The preview grant comes from the signed-in account, never from the URL. */
export function useDoorWaitRider() {
  const preview = useDesignPreview();
  const { canWork } = useApproval();
  const user = useSession((s) => s.user);
  return preview && canWork && user && riderPreview(user) ? user.id : null;
}

type Check =
  | { status: "arriving" | "checking" | "failed" | "gone" }
  | { status: "ready"; order: api.Order; serverMs: number; receivedAt: number };

export function useDoorWait(orderId: string, riderId: string, assignment: string) {
  const [check, setCheck] = useState<Check>({ status: "checking" });
  const nextRead = useReadVersion();
  const arrival = useRef<Promise<api.Order | null> | null>(null);
  // An invalidation means "check again". It cannot undo the last list's
  // explicit removal of this job while a newer response is still in flight.
  const replaced = useActiveTrip((s) =>
    s.order ? doorAssignment(s.order, riderId) !== assignment : s.loaded && s.reconciledRiderId === riderId,
  );

  const refresh = useCallback(async () => {
    const current = nextRead();
    try {
      // Every refresh, including a live hint or resume during the write,
      // waits for its result. Only the newest read may restore controls.
      if (arrival.current) {
        const updated = await arrival.current;
        if (!current()) return;
        if (updated && doorAssignment(updated, riderId) !== assignment) {
          setCheck({ status: "gone" });
          return;
        }
      }
      const cached = useActiveTrip.getState();
      // The authenticated order's Date travels with the milestone. Polling
      // dispatch for its clock would also signal availability for new offers.
      let serverMs = NaN;
      const order = await api.getOrder(orderId, (date) => { serverMs = Date.parse(date ?? ""); });
      if (!current()) return;
      if (order.id !== orderId || doorAssignment(order, riderId) !== assignment) {
        setCheck({ status: "gone" });
        return;
      }
      // A new leg can reach proof before the shell replaces the previous
      // assignment. Reconcile against the live jobs list, never copy the
      // route's answer over a trip that changed during this read.
      const trip = useActiveTrip.getState();
      const needsList = cached.order
        ? cached.order.id === orderId && cached.order.riderId === riderId && doorAssignment(cached.order, riderId) !== assignment
        : cached.loaded && cached.reconciledRiderId === riderId;
      if (needsList && cached.order === trip.order && !trip.reconciling && !trip.acceptingOffer) {
        void trip.refresh(riderId, "refresh");
      }
      setCheck({ status: "ready", order, serverMs, receivedAt: performance.now() });
    } catch (error) {
      if (!current()) return;
      const gone = error instanceof api.ApiError && (error.status === 403 || error.status === 404);
      setCheck({ status: gone ? "gone" : "failed" });
    }
  }, [assignment, nextRead, orderId, riderId]);

  useLiveRefresh(["orders", "jobs", "dispatch"], refresh);
  useFocusEffect(useCallback(() => {
    function visibility(state: AppStateStatus) {
      nextRead();
      setCheck({ status: "checking" });
      if (state === "active") void refresh();
    }
    visibility(AppState.currentState ?? "active");
    const sub = AppState.addEventListener("change", visibility);
    return () => {
      sub.remove();
      nextRead();
      setCheck({ status: "checking" });
    };
  }, [nextRead, refresh]));

  // Only count elapsed foreground time against this server sample. A delayed
  // tick cannot extend the wait and changing the phone clock cannot end it.
  const [now, setNow] = useState(0);
  const order = !replaced && check.status === "ready" ? check.order : null;
  const seconds = !replaced && check.status === "ready"
    ? doorWaitSeconds(check.order, check.serverMs + Math.max(0, now - check.receivedAt))
    : null;
  const waiting = seconds != null && seconds > 0;
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => setNow(performance.now()), 1000);
    return () => clearInterval(timer);
  }, [waiting]);

  // Arrival is a progress notice, independent of the final payment. Never
  // retry automatically or infer success from the map's local arrival flag.
  const pending = order?.fulfillmentMode === "delivery" &&
    order.deliveryMilestones?.some((event) => event.code === "arrived" && event.status === "pending");
  async function arrive() {
    if (!pending || arrival.current) return;
    setCheck({ status: "arriving" });
    // Even a lost reply may have recorded the first arrival.
    arrival.current = api.recordArrival(orderId).catch(() => null).finally(() => { arrival.current = null; });
    await refresh();
  }

  return { status: replaced ? "gone" : check.status, order, seconds, refresh, arrive: pending ? arrive : null };
}
