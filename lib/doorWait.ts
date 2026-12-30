import type { Order } from "@/lib/api";
import { isCashTrip } from "@/lib/cash";
import { isOfficeDestination } from "@/lib/tripNav";

function completedAt(order: Order, code: "arrived" | "rider_assigned") {
  const event = order.deliveryMilestones?.find((entry) => entry.code === code);
  return event?.status === "completed" ? event.at : null;
}

function assignedAt(order: Order) {
  return order.riderAssignedAt ?? completedAt(order, "rider_assigned");
}

/** An order can return to the same rider with a new assignment or paid leg. */
export function deliveryAssignment(order: Order): string {
  return JSON.stringify([order.id, order.riderId, assignedAt(order), order.activeTrip?.id]);
}

/** Bind the pushed screen to the proof it came from, even on a second leg of the same order. */
export function doorAssignment(order: Order, riderId: string | null): string | null {
  if (!riderId || order.riderId !== riderId || order.state !== "out_for_delivery" ||
      order.deliveryEvidence?.recordedAt || isCashTrip(order) || isOfficeDestination(order) ||
      order.fulfillmentMode === "pickup" || (order.activeTrip && !order.activeTrip.id)) return null;
  return deliveryAssignment(order);
}

/** No guessed start for skipped events, legacy assignments or a missing server clock. */
export function doorWaitSeconds(order: Order, serverNowMs: number): number | null {
  const assignment = Date.parse(assignedAt(order) ?? "");
  const arrived = Date.parse(completedAt(order, "arrived") ?? "");
  if (!Number.isFinite(assignment) || !Number.isFinite(arrived) || arrived < assignment ||
      !Number.isFinite(serverNowMs) || arrived > serverNowMs + 1000) return null;
  // The HTTP Date is rounded down to a second, including on the arrival read.
  const elapsed = Math.max(0, serverNowMs - arrived);
  return Math.max(0, Math.ceil((5 * 60_000 - elapsed) / 1000));
}
