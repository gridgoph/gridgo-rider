import type { Order } from "@/lib/api";
import { isOfficeDestination, isOfficePickup, type TripStopFields } from "@/lib/tripNav";
import type { TripPhase } from "@/lib/riderOrder";

/**
 * What the raised centre disc does right now, or nothing when there is nothing
 * to do.
 *
 * The disc is the app's one action, so it has to mean something at every point
 * in a shift — including the long stretches with no job in hand, where the
 * thing that moves a rider forward is finding one, and the stretch where a
 * failed pickup check has stopped the job dead, where the only honest move is
 * to go and read what Operations has said.
 *
 * `label` is short because it sits in a 10px nav label box under a 56px disc.
 * `spoken` is the full sentence a screen reader reads, because "Checks" on its
 * own tells a blind rider nothing.
 */
export type RiderActionKind =
  | "pickup-checks"
  | "packed-photo"
  | "shop-signs"
  | "on-hold"
  | "start-delivery"
  | "delivery-proof"
  | "find-work";

/** Which glyph the disc wears. Mapped to Lucide in the tab bar. */
export type RiderActionGlyph = "checklist" | "hold" | "navigate" | "camera" | "search";

export type RiderAction = {
  kind: RiderActionKind;
  /** Glyph for the disc — it changes with the verb, so the two agree. */
  glyph: RiderActionGlyph;
  /** One short verb under the disc. */
  label: string;
  /** Full sentence for assistive technology. */
  spoken: string;
  /** Route the disc opens. Trip routes carry `?orderId=`. */
  route:
    | "/(tabs)/map"
    | "/alerts"
    | "/trip/pickup"
    | "/trip/pack"
    | "/trip/handoff"
    | "/trip/start"
    | "/trip/delivery";
  /** True when the route needs the order id appended. */
  needsOrderId: boolean;
};

const FIND_WORK: RiderAction = {
  kind: "find-work",
  glyph: "search",
  label: "Find work",
  spoken: "Find work. Opens the open offers.",
  route: "/(tabs)/map",
  needsOrderId: false,
};

/**
 * Map the trip phase to the disc's action, or to no action at all.
 *
 * With no job in hand the disc offers the only move that exists — take one.
 * It is never disabled: a permanently dead primary action is worse than one
 * that points at the obvious next thing. When transport is blocked, that next
 * thing is the trip screen, which is where the hold and its reason live.
 *
 * An account Operations has not accredited is the one case with no action in
 * it. Every dispatch route answers 403, so there is no job to advance and no
 * work to find, and this returns `null` rather than a disc: the bar draws its
 * destinations and nothing raised.
 *
 * It used to answer a sixth action here — an hourglass labelled "Not yet",
 * routed at Offers. That put a dead end in the one slot the app reserves for
 * whatever moves the rider forward, and it landed the rider on a screen
 * carrying the same review notice they had just tapped away from. A wait is
 * not an action, and the honest way to say so is to have none. Where the
 * rider stands is said in the header instead — see `ApprovalChip`.
 */
export function riderAction(
  phase: TripPhase,
  order: (Pick<Order, "id"> & TripStopFields) | null,
  canWork = true,
): RiderAction | null {
  if (!canWork) return null;
  if (!order?.id) return FIND_WORK;
  const pickup = isOfficePickup(order);
  const dropoff = isOfficeDestination(order);

  switch (phase) {
    case "pickup_checks":
      return {
        kind: "pickup-checks",
        glyph: "checklist",
        label: "Check it",
        spoken: pickup
          ? "At GRIDGO Office, run all six pickup checks with office staff."
          : "At the shop, run the six pickup checks together with the supplier before carrying the package.",
        route: "/trip/pickup",
        needsOrderId: true,
      };
    case "pickup_pack":
      return {
        kind: "packed-photo",
        glyph: "camera",
        label: "Pack it",
        spoken: pickup
          ? "Watch office staff pack the items you checked, then photograph the packed job."
          : "Watch the shop pack the items you checked, then photograph the packed job.",
        route: "/trip/pack",
        needsOrderId: true,
      };
    case "pickup_sign":
      return {
        kind: "shop-signs",
        glyph: "checklist",
        label: "Sign",
        spoken: pickup
          ? "Ask office staff to sign the handoff on your phone."
          : "The shop signs the handoff on your phone, and the package becomes yours to carry.",
        route: "/trip/handoff",
        needsOrderId: true,
      };
    case "pickup_blocked":
      // Not the trip screen: the rider is usually already standing on it, and
      // a disc that reopens the screen you are looking at is a dead tap. What
      // they are actually waiting for is Operations' instruction, and that
      // arrives as an alert.
      return {
        kind: "on-hold",
        glyph: "hold",
        label: "On hold",
        spoken:
          "Transport is on hold after a failed check. Opens your alerts, where Operations' instruction lands.",
        route: "/alerts",
        needsOrderId: false,
      };
    case "start_delivery":
      return {
        kind: "start-delivery",
        glyph: "navigate",
        label: "Set off",
        spoken: dropoff
          ? "Set off for GRIDGO Office. Asks you to confirm first."
          : "Set off for the client. Asks you to confirm first.",
        route: "/trip/start",
        needsOrderId: true,
      };
    case "delivery_proof":
      return {
        kind: "delivery-proof",
        glyph: "camera",
        label: dropoff ? "Drop off" : "Hand over",
        spoken: dropoff
          ? "Drop off the package at GRIDGO Office. Opens delivery proof."
          : "Hand the package over. Opens delivery proof.",
        route: "/trip/delivery",
        needsOrderId: true,
      };
    default:
      // complete, idle — the job is closed, so the next move is work.
      return FIND_WORK;
  }
}
