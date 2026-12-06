import { useEffect, useRef } from "react";

import { useSheetExit } from "@/hooks/useSheetExit";
import { offerArriving, useLiveOffer } from "@/store/liveOffer";
import type { TripActionRecord } from "@/store/tripActions";

/**
 * A trip confirmation sheet (Set off, Already packed) that gets out of a job
 * offer's way at once (gridgo-rider#248, review of #254).
 *
 * A native sheet is drawn above anything the app shell draws, so an offer's
 * banner and its Decline were under it while the offer's clock ran. The sheet
 * closes, unanswered, whenever an offer is on screen or on its way there —
 * one already showing as the sheet opens, or one arriving while it is up —
 * including while its own request is on its way: that request belongs to the
 * job (`store/tripActions.ts`), and its answer reaches the trip screen.
 *
 * It also closes when the step's request, sent from this sheet or an earlier
 * one, has gone through: a sheet reopened while it was pending must not stay
 * up asking for a step already done.
 *
 * The exit is the sheet's own (`useSheetExit`): a targeted pop, at most once,
 * so a late answer can never close another screen.
 */
export function useTripSheetYield(action: TripActionRecord | null): { dismiss: () => void } {
  const { dismiss } = useSheetExit();
  const offerUp = useLiveOffer((s) => s.shellShownId != null || s.shownId != null || offerArriving(s));

  useEffect(() => {
    if (offerUp) dismiss();
  }, [offerUp, dismiss]);

  const pending = action?.status === "pending";
  const wasPending = useRef(pending);
  useEffect(() => {
    if (wasPending.current && !pending && action == null) dismiss();
    wasPending.current = pending;
  }, [pending, action, dismiss]);

  return { dismiss };
}
