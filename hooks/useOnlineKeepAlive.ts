import { useEffect } from "react";
import { AppState } from "react-native";

import { currentApproval } from "@/hooks/useApproval";
import { accountHold } from "@/lib/accountHold";
import { ONLINE_NOTICE, wantsOnlineKeepAlive } from "@/lib/onlineKeepAlive";
import { setTrackingEndedListener, trackingEndedFor } from "@/lib/tripLocationTask";
import { OnlineKeepAliveModule } from "@/modules/online-keepalive";
import { useActiveTrip } from "@/store/activeTrip";
import { keepAliveRefused, keepAliveRunning } from "@/store/onlineKeepAlive";
import { hydrateRiderOnline, useRiderOnline } from "@/store/riderOnline";
import { useRiderApply } from "@/store/riderApply";
import { useSession } from "@/store/session";

/**
 * Root-owned: runs the Android "You're online" service for exactly as long as
 * `wantsOnlineKeepAlive` says (`lib/onlineKeepAlive.ts`).
 *
 * It follows the stores through `subscribe` rather than render, so a job that
 * ends with GRIDGO off screen hands back at once — while the trip's own
 * foreground service is still up, which is what lets Android allow the start.
 * Mounted before `useTripTracking` for the same reason; and when the trip's
 * service stops itself on the server's word, it calls here first
 * (`setTrackingEndedListener`). A start Android refuses in the background is
 * tried again on the next return to the front; one refused with GRIDGO on
 * screen is said once on the online panel.
 */
export function useOnlineKeepAlive(): void {
  useEffect(() => {
    const native = OnlineKeepAliveModule;
    if (!native) return;
    let started = false;

    function wanted(): boolean {
      const user = useSession.getState().user;
      const userId = user?.id ?? null;
      const order = useActiveTrip.getState().order;
      return wantsOnlineKeepAlive({
        userId,
        held: Boolean(accountHold(user)),
        canWork: Boolean(user) && currentApproval().canWork,
        online: Boolean(userId && useRiderOnline.getState().online[userId]),
        // A job the trip's service already ended on the server's word no
        // longer owns the foreground, though the store has not re-read it yet.
        order: order && trackingEndedFor(order.id) ? null : order,
      });
    }

    function sync(returning = false) {
      if (!wanted()) {
        if (started) {
          try {
            native?.stop();
          } catch {
            // Nothing to stop.
          }
        }
        started = false;
        return;
      }
      // Back at the front: check the phone has not stopped it meanwhile.
      if (started && (!returning || runningNow())) return;
      let ok = false;
      try {
        ok = native?.start(ONLINE_NOTICE.title, ONLINE_NOTICE.body, ONLINE_NOTICE.channel) ?? false;
      } catch {
        ok = false;
      }
      started = ok;
      if (ok) keepAliveRunning();
      else if (AppState.currentState === "active") void keepAliveRefused();
    }

    function runningNow(): boolean {
      try {
        return native?.isRunning() ?? false;
      } catch {
        return false;
      }
    }

    const onChange = () => sync();
    const stores = [
      useSession.subscribe(onChange),
      useRiderApply.subscribe(onChange),
      useRiderOnline.subscribe(onChange),
      useActiveTrip.subscribe(onChange),
    ];
    setTrackingEndedListener(onChange);
    const appState = AppState.addEventListener("change", (next) => {
      if (next === "active") sync(true);
    });

    void hydrateRiderOnline();
    sync();
    return () => {
      stores.forEach((unsubscribe) => unsubscribe());
      setTrackingEndedListener(null);
      appState.remove();
      if (started) {
        try {
          native.stop();
        } catch {
          // Nothing to stop.
        }
      }
    };
  }, []);
}
