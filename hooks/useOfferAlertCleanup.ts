import { useEffect, useState } from "react";
import { AppState } from "react-native";

import { dismissOfferAlerts } from "@/lib/offerNotifications";

/**
 * Clears offer alerts the map has made redundant (`lib/offerNotifications.ts`).
 *
 * Only while the app is in front and the map is focused on a read it holds:
 * in the background a drawn card is unseen and its alert is how the rider
 * will reach it, and behind another tab the map's read may be stale. Only
 * rows that read can have seen (`readSentAt`) are cleared, and each new read
 * sweeps again. A sweep replaced by a newer one, or overtaken by the app
 * leaving the front while the tray lookup was out, dismisses nothing.
 */
export function useOfferAlertCleanup(input: {
  focused: boolean;
  liveOrderIds: readonly string[] | null;
  shownOrderId: string | null;
  /** Phone clock when the map's current read was asked for. */
  readSentAt: number | null;
}): void {
  const [active, setActive] = useState(AppState.currentState === "active");
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => setActive(state === "active"));
    return () => subscription.remove();
  }, []);

  const { focused, liveOrderIds, shownOrderId, readSentAt } = input;
  const liveKey = liveOrderIds ? liveOrderIds.join("\n") : null;
  useEffect(() => {
    if (!active || !focused || liveKey == null || readSentAt == null) return;
    let superseded = false;
    void dismissOfferAlerts(
      liveKey ? liveKey.split("\n") : [],
      shownOrderId,
      readSentAt,
      () => !superseded && AppState.currentState === "active",
    );
    return () => {
      superseded = true;
    };
  }, [active, focused, liveKey, shownOrderId, readSentAt]);
}
