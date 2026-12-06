import { create } from "zustand";

import * as api from "@/lib/api";
import type { RiderRefusal } from "@/lib/riderRefusals";
import { useActiveTrip } from "@/store/activeTrip";

/**
 * The two trip steps confirmed in a sheet: Set off (`app/trip/start.tsx`) and
 * Already packed (`app/trip/arrived-packed.tsx`).
 *
 * Their request belongs to the job, not to the sheet that sent it (review of
 * gridgo-rider#254). A sheet can go while its request is on its way — the
 * rider drags it down, or it steps aside for a job offer — so the pending
 * request and a failure are held here, one record per order and step:
 *
 * - while one is pending, a second confirm sends nothing;
 * - success moves the trip on exactly as before, whether the sheet is still up;
 * - a failure stays until a retry is actually sent or the rider closes the
 *   sheet showing it, and the trip screen shows it meanwhile
 *   (`components/TripActionNotice.tsx`).
 *
 * In memory only: a request in flight does not outlive the app.
 */
export type TripActionStep = "start" | "arrived_packed";

export type TripActionRecord = { status: "pending" } | { status: "failed"; refusal: RiderRefusal };

type State = { actions: Readonly<Record<string, TripActionRecord>> };

export const useTripActions = create<State>(() => ({ actions: {} }));

export function tripActionKey(orderId: string, step: TripActionStep): string {
  return `${orderId}:${step}`;
}

function put(key: string, record: TripActionRecord | null) {
  const { [key]: _drop, ...rest } = useTripActions.getState().actions;
  useTripActions.setState({ actions: record ? { ...rest, [key]: record } : rest });
}

/** The pending request or the failure for this order and step, if any. */
export function useTripAction(orderId: string | null, step: TripActionStep): TripActionRecord | null {
  return useTripActions((s) => (orderId ? (s.actions[tripActionKey(orderId, step)] ?? null) : null));
}

/** Forget a failure the rider has seen and closed. A pending request is never dropped. */
export function clearTripActionFailure(orderId: string, step: TripActionStep): void {
  const key = tripActionKey(orderId, step);
  if (useTripActions.getState().actions[key]?.status === "failed") put(key, null);
}

export type TripActionResult = "done" | "failed" | "in_flight";

/**
 * Send this step's request once. A second call while it is pending sends
 * nothing and answers `in_flight`.
 */
export async function runTripAction(
  orderId: string,
  step: TripActionStep,
  send: () => Promise<api.Order>,
  fallback: string,
): Promise<TripActionResult> {
  const key = tripActionKey(orderId, step);
  if (useTripActions.getState().actions[key]?.status === "pending") return "in_flight";
  put(key, { status: "pending" });
  try {
    const order = await send();
    useActiveTrip.getState().setOrder(order);
    put(key, null);
    return "done";
  } catch (error) {
    put(key, { status: "failed", refusal: api.tripRefusal(error, fallback) });
    return "failed";
  }
}

/** Test seam. */
export function resetTripActionsForTests(): void {
  useTripActions.setState({ actions: {} });
}
