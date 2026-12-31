/**
 * Arrival at the next stop — shop, client door, or GRIDGO Office.
 *
 * GPS is a circle, not a point. A 500 m accuracy reading that happens to
 * contain the pin is not arrival, and a last-known fix from minutes ago is
 * not where the rider is now. This file only answers "are they inside the
 * radius, with a live accurate fix?" The hook owns showing that once.
 */
import type { NextStop, NextStopKind } from "@/lib/tripNav";
import { haversineMetres, isValidLatLng, type LatLng } from "@/lib/geo";
import type { FreshnessLevel } from "@/lib/locationFreshness";

/** How close the rider must be before GRIDGO says they have arrived. */
export const ARRIVAL_RADIUS_METRES = 80;

/**
 * A fix whose reported accuracy is larger than the radius cannot place the
 * rider inside it. Unknown accuracy is treated the same way: do not guess.
 */
export const ARRIVAL_MAX_ACCURACY_METRES = 80;

export type ArrivalSkipReason =
  | "no-trip"
  | "no-stop"
  | "no-point"
  | "no-fix"
  | "stale"
  | "inaccurate"
  | "too-far";

export type ArrivalCopy = {
  question: string;
  consequence: string;
  confirmLabel: string;
  cancelLabel: string;
};

export type ArrivalVerdict =
  | {
      inside: true;
      key: string;
      kind: NextStopKind;
      distanceMetres: number;
    }
  | {
      inside: false;
      reason: ArrivalSkipReason;
      key: string | null;
      distanceMetres: number | null;
    };

const notifiedKeys = new Set<string>();
const sheetedKeys = new Set<string>();
/** Whose drop-off alert waits for the ride, and on which leg. Null leg: no job read yet. */
let waiting: { riderId: string; leg: string | null } | null = null;

export function arrivalKey(orderId: string, kind: NextStopKind, legId?: string): string {
  return legId ? `${orderId}:redelivery:${legId}:${kind}` : `${orderId}:${kind}`;
}

/** Test seam — production never needs to forget an arrival in the same session. */
export function resetArrivalMemory(): void {
  notifiedKeys.clear();
  sheetedKeys.clear();
  waiting = null;
}

/**
 * Whether this leg's drop-off alert waits for Start delivery.
 *
 * One failed account read takes the preview away until the next one, so the
 * answer is remembered for the rider and the leg it was seen on. It is only
 * about the alert, never access, and is not written to the phone. Another rider
 * or another leg starts again. If the preview goes before the first job read
 * answers, the first job found keeps the wait; a read that finds no job ends it.
 */
export function dropoffAlertWaits(input: {
  riderId: string | null | undefined;
  leg: string | null;
  preview: boolean;
  /** The latest job read answered, so no leg means no job. */
  jobKnown: boolean;
}): boolean {
  const { riderId, leg, preview, jobKnown } = input;
  if (!riderId) return preview;
  if (waiting && waiting.riderId !== riderId) waiting = null;
  if (!leg) {
    if (jobKnown) waiting = null;
    else if (preview) waiting ??= { riderId, leg: null };
    return preview;
  }
  if (preview || waiting?.leg === null) waiting = { riderId, leg };
  else if (waiting?.leg !== leg) waiting = null;
  return waiting !== null;
}

export function claimArrivalNotice(key: string): boolean {
  if (notifiedKeys.has(key)) return false;
  notifiedKeys.add(key);
  return true;
}

export function claimArrivalSheet(key: string): boolean {
  if (sheetedKeys.has(key)) return false;
  sheetedKeys.add(key);
  return true;
}

/**
 * Whether this GPS sample is inside the current stop's radius.
 *
 * Pure: it does not remember previous samples. The claim helpers above are
 * what stop the same shop from buzzing twice.
 */
export function shouldAnnounceArrival(input: {
  orderId: string | null | undefined;
  legId?: string;
  stop: NextStop | null | undefined;
  rider: LatLng | null | undefined;
  accuracyMetres: number | null | undefined;
  freshness: FreshnessLevel;
}): ArrivalVerdict {
  const orderId = input.orderId?.trim() || null;
  const stop = input.stop ?? null;

  if (!orderId) {
    return { inside: false, reason: "no-trip", key: null, distanceMetres: null };
  }
  if (!stop) {
    return { inside: false, reason: "no-stop", key: null, distanceMetres: null };
  }

  const key = arrivalKey(orderId, stop.kind, input.legId);

  if (!isValidLatLng(stop.point)) {
    return { inside: false, reason: "no-point", key, distanceMetres: null };
  }
  if (!isValidLatLng(input.rider)) {
    return { inside: false, reason: "no-fix", key, distanceMetres: null };
  }
  if (input.freshness !== "live") {
    return { inside: false, reason: "stale", key, distanceMetres: null };
  }

  const accuracy = input.accuracyMetres;
  if (
    accuracy == null ||
    !Number.isFinite(accuracy) ||
    accuracy <= 0 ||
    accuracy > ARRIVAL_MAX_ACCURACY_METRES
  ) {
    const distanceMetres = haversineMetres(input.rider, stop.point);
    return { inside: false, reason: "inaccurate", key, distanceMetres };
  }

  const distanceMetres = haversineMetres(input.rider, stop.point);
  if (distanceMetres > ARRIVAL_RADIUS_METRES) {
    return { inside: false, reason: "too-far", key, distanceMetres };
  }

  return { inside: true, key, kind: stop.kind, distanceMetres };
}

export function arrivalCopy(stop: NextStop): ArrivalCopy {
  if (stop.kind === "shop") {
    return {
      question: "You've arrived at the shop",
      consequence: `${stop.label}. Check the finished job at the counter before you carry it.`,
      confirmLabel: "Got it",
      cancelLabel: "Close",
    };
  }
  if (stop.kind === "office") {
    return {
      question: "You've arrived at GRIDGO Office",
      consequence: stop.returning ? stop.heading : stop.cardKind === "pickup"
        ? `${stop.label}. Pick up the prepaid job at the GRIDGO counter.`
        : `${stop.label}. Leave the finished job at the GRIDGO counter.`,
      confirmLabel: "Got it",
      cancelLabel: "Close",
    };
  }
  return {
    question: "You've arrived at the client",
    consequence: `${stop.label}. Hand the package to the client.`,
    confirmLabel: "Got it",
    cancelLabel: "Close",
  };
}
