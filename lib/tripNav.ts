/**
 * Where the rider rides next, and what the map should pin.
 *
 * Two legs, always in this order:
 *   1. GPS → the assigned print shop or the paid redelivery pickup at GRIDGO Office
 *   2. GPS → the client, or GRIDGO Office when the client collects there
 *
 * Shop coordinates come from the order. The office pin is the one GRIDGO
 * owner constant — never a guessed address. Missing GPS means no invented
 * origin: the destination still pins, and the route waits for a fix.
 */
import { groupOrderOf } from "@/lib/groupOrder";
import { isHomePrinter } from "@/lib/homePrinter";
import type { CashStage } from "@/lib/cash";
import type { Order } from "@/lib/api";
import { haversineMetres, isValidLatLng, type LatLng } from "@/lib/geo";
import { GRIDGO_OFFICE, GRIDGO_OFFICE_LABEL } from "@/lib/gridgoOffice";
import { activeStopKind, dropoffLabel, locationAudience, pickupLabel, stopLatLng, type TripPhase } from "@/lib/riderOrder";

/** How far the rider must move before we ask the road router again. */
export const ROUTE_SNAP_METRES = 80;

const OFFICE_MATCH_METRES = 40;

export type NextStopKind = "shop" | "client" | "office";

export type NextStop = {
  kind: NextStopKind;
  /** Drives the NextStopCard icon: pickup = shop, dropoff = client/office. */
  cardKind: "pickup" | "dropoff";
  point: LatLng | null;
  label: string;
  overline: string;
  heading: string;
  navTitle: string;
  returning?: boolean;
};

export function isGridgoOfficePoint(point: LatLng | null | undefined): boolean {
  if (!isValidLatLng(point)) return false;
  return haversineMetres(point, GRIDGO_OFFICE) <= OFFICE_MATCH_METRES;
}

/** Stop identity for guidance only. Proof and money follow the server's stored terms. */
export type TripStopFields = Pick<
  Order, "activeTrip" | "printerType" | "supplierContact" | "fulfillmentMode" | "deliveryPin" | "dropoffConfirmation" | "dropoff" | "groupOrder"
>;

export function isOfficePickup(order: Pick<Order, "activeTrip">): order is { activeTrip: NonNullable<Order["activeTrip"]> } {
  return order.activeTrip?.kind === "redelivery";
}

/** Only orders predating both the fulfillment mode and pin records need a proximity fallback. */
export function isOfficeDestination(
  order: Pick<Order, "activeTrip" | "fulfillmentMode" | "deliveryPin" | "dropoffConfirmation" | "dropoff">,
): boolean {
  if (isOfficePickup(order)) return false;
  if (order.fulfillmentMode != null) return order.fulfillmentMode === "pickup";
  if (order.deliveryPin || order.dropoffConfirmation) return false;
  return isGridgoOfficePoint(stopLatLng(order.dropoff));
}

export type LocationAudience = "shop" | "client" | "gridgo";

/** Copy only. The client tracking projection excludes trips to the counter. */
export function tripLocationAudience(order: Pick<Order, "state"> & TripStopFields): LocationAudience | null {
  const audience = locationAudience(order.state);
  return audience === "client" && isOfficeDestination(order) ? "gridgo" : audience;
}

/** Who may see the rider on the way to a door. Every active member of a group can, not only its host. Never for office drop-offs. */
export function doorWatchers(order: Pick<Order, "groupOrder">): "the whole group" | "the client" {
  return groupOrderOf(order) ? "the whole group" : "the client";
}

/** Who is allowed to see the rider, said before they accept. Copy only, like the audience above. "Can", never a promise that they do: location may be off. */
export function sharingBeforeAccept(order: TripStopFields): string {
  const first = isHomePrinter(order) ? "The printer" : "The shop";
  return isOfficeDestination(order)
    ? `${first} and GRIDGO can see your position until pickup, then only GRIDGO until drop-off.`
    : `${first} can see your position until pickup, then ${doorWatchers(order)} until delivery. GRIDGO can see it throughout.`;
}

/** The same change of audience, said before the handoff signature makes it. */
export function sharingAfterHandoff(order: TripStopFields): string {
  return isOfficeDestination(order)
    ? "Once this is signed, only GRIDGO can see your position, until drop-off."
    : `Once this is signed, ${doorWatchers(order)} and GRIDGO can see your position until delivery.`;
}

/**
 * After the shop: the client door, or GRIDGO's counter for a collect job.
 *
 * The API projects `dropoff` as the effective destination, and a delivery
 * pin's `point` is that same final pin (`docs/DELIVERY_PIN_API.md`). The pin
 * wins on ordinary orders. A prepaid redelivery supplies its own pair of stops.
 */
export function tripDestination(
  order: Pick<
    Order,
    "activeTrip" | "dropoff" | "address" | "fulfillmentMode" | "dropoffConfirmation" | "deliveryPin"
  >,
  cash?: CashStage,
): NextStop {
  const returning = cash === "returning";
  if (returning || cash === "returned" || isOfficeDestination(order)) {
    return {
      kind: "office",
      cardKind: "dropoff",
      point: { lat: GRIDGO_OFFICE.lat, lng: GRIDGO_OFFICE.lng },
      label: GRIDGO_OFFICE_LABEL,
      ...(returning ? { returning } : {}),
      overline: returning ? "RETURN · GRIDGO OFFICE" : "NEXT STOP · GRIDGO OFFICE",
      heading: returning ? "Return the package to Operations. Wait for confirmation." : "Leave the finished job at the GRIDGO counter",
      navTitle: "TO GRIDGO OFFICE",
    };
  }
  const leg = isOfficePickup(order) ? order.activeTrip : null;
  const pin = order.deliveryPin;
  const pinPoint = leg ? null : stopLatLng(pin?.point);
  const point = leg ? stopLatLng(leg.dropoff) : pinPoint ?? stopLatLng(order.dropoff);
  const confirmed =
    pin?.status === "confirmed" || (!pin && order.dropoffConfirmation?.status === "confirmed");
  return {
    kind: "client",
    cardKind: "dropoff",
    point,
    label: (pinPoint && pin?.point.label?.trim()) || dropoffLabel(order),
    overline: confirmed
      ? "NEXT STOP · CONFIRMED DROP-OFF"
      : "NEXT STOP · CLIENT",
    heading: pin?.receiverName?.trim()
      ? `Hand the package to ${pin.receiverName.trim()}`
      : "Hand the package to the client",
    navTitle: "TO THE CLIENT",
  };
}

export function tripShop(
  order: Pick<Order, "pickup" | "zone" | "activeTrip"> & Partial<Pick<Order, "printerType" | "barangay" | "supplierContact">>,
): NextStop {
  if (isOfficePickup(order)) {
    return {
      kind: "office",
      cardKind: "pickup",
      point: stopLatLng(order.activeTrip.pickup),
      label: pickupLabel(order),
      overline: "NEXT STOP · GRIDGO OFFICE",
      heading: "Pick up the prepaid redelivery at the GRIDGO counter",
      navTitle: "TO GRIDGO OFFICE",
    };
  }
  if (isHomePrinter(order)) {
    return {
      kind: "shop",
      cardKind: "pickup",
      point: stopLatLng(order.pickup),
      label: pickupLabel(order),
      overline: "NEXT STOP · HOME PRINTER",
      heading: "Check the finished job with the printer before you carry it",
      navTitle: "TO THE HOME PRINTER",
    };
  }
  return {
    kind: "shop",
    cardKind: "pickup",
    point: stopLatLng(order.pickup),
    label: pickupLabel(order),
    overline: "NEXT STOP · SHOP",
    heading: "Check the finished job at the counter before you carry it",
    navTitle: "TO THE SHOP",
  };
}

/** The stop the rider is riding toward right now. */
export function nextStop(order: Order, phase: TripPhase, cash?: CashStage): NextStop | null {
  if (cash === "checking" || cash === "returned") return null;
  if (cash === "returning") return tripDestination(order, cash);
  const heading = activeStopKind(phase);
  if (heading === "pickup") return tripShop(order);
  if (heading === "dropoff") return tripDestination(order);
  return null;
}

/**
 * Keep the road-router origin still until the rider has actually moved.
 * Public OSRM cannot take a new request on every GPS tick.
 */
export function snapRouteOrigin(
  live: LatLng | null | undefined,
  previous: LatLng | null | undefined,
  thresholdMetres: number = ROUTE_SNAP_METRES,
): LatLng | null {
  if (!isValidLatLng(live)) return isValidLatLng(previous) ? previous : null;
  if (!isValidLatLng(previous)) return live;
  if (haversineMetres(previous, live) >= thresholdMetres) return live;
  return previous;
}
