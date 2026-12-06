import { useEffect } from "react";

import { useSheetExit } from "@/hooks/useSheetExit";
import { offerArriving, useLiveOffer } from "@/store/liveOffer";
import { useSheets } from "@/store/sheets";

/**
 * A trip confirmation sheet (Set off, Already packed) that steps aside for a
 * job offer, as every other sheet does (gridgo-rider#248).
 *
 * A native sheet is drawn above anything the app shell draws, so the offer's
 * banner was under it while its clock ran. While this sheet is up it counts as
 * a yielding sheet (`useYieldingSheetOpen`); when an offer arrives it closes
 * without answering, and the rider sees the offer. Nothing is lost: these
 * sheets hold no typing, and the rider opens them again from the trip.
 *
 * Never while its own request is on its way (`busy`): the sheet closes itself
 * once that answers. The exit is the sheet's own (`useSheetExit`), so a
 * request finishing a moment later cannot pop a second screen.
 */
export function useTripSheetYield(busy: boolean): { dismiss: () => void } {
  const { dismiss } = useSheetExit();
  const offerArrived = useLiveOffer(offerArriving);

  useEffect(() => {
    useSheets.setState({ tripSheet: true });
    return () => useSheets.setState({ tripSheet: false });
  }, []);

  useEffect(() => {
    if (offerArrived && !busy) dismiss();
  }, [offerArrived, busy, dismiss]);

  return { dismiss };
}
