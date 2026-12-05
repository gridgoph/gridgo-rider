import { useEffect, useState } from "react";

import type { Order } from "@/lib/api";
import { ARRIVAL_MAX_ACCURACY_METRES } from "@/lib/arrival";
import type { LocationIssueKey } from "@/lib/locationHealth";
import { classifyLocation, type LocationFreshness } from "@/lib/locationFreshness";
import { locationAudience } from "@/lib/riderOrder";
import { useTripLocation } from "@/store/tripLocation";

/** Often enough that a fix crossing the 45 s stale line is said within seconds. */
export const FRESHNESS_TICK_MS = 5_000;

/**
 * How old the job's GPS fix is, re-read on a slow tick so the age moves while
 * the screen sits still. Null when no job is sharing location.
 */
export function useTripFixFreshness(trip: Order | null, enabled = true): LocationFreshness | null {
  const fixAtMs = useTripLocation((s) => s.fixAtMs);
  const permission = useTripLocation((s) => s.permission);
  const accuracy = useTripLocation((s) => s.accuracy);
  const audience = trip ? locationAudience(trip.state) : null;
  const active = enabled && audience != null;
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!active) return;
    const handle = setInterval(() => setNow(Date.now()), FRESHNESS_TICK_MS);
    return () => clearInterval(handle);
  }, [active]);

  if (!active) return null;
  // A fix newer than the last tick is not "in the future": clamp to it.
  return classifyLocation({
    fixAtMs,
    nowMs: Math.max(now, fixAtMs ?? 0),
    permission,
    accuracyMetres: accuracy,
    audience,
  });
}

/** A fix that is stale or switched off is location trouble for the map's chip. */
export function fixNeedsAttention(freshness: LocationFreshness | null): boolean {
  return freshness?.level === "stale" || freshness?.level === "off";
}

/** Health issues that mean no position is shared at all, whatever the last fix says. */
const SHARING_OFF: readonly LocationIssueKey[] = ["location_off", "permission_off"];

/**
 * Whether the map's chip should say "Location needs a fix" on a job.
 *
 * Only when the position really is poor: location switched off (on the phone
 * or for GRIDGO — the last fix may still look recent, but nothing new will
 * come), a fix that is stale or off, or a live fix whose reported accuracy is
 * worse than the arrival limit (`ARRIVAL_MAX_ACCURACY_METRES`). A setting
 * that only might spoil sharing (battery optimisation, low power, approximate
 * location) is not a warning by itself, with or without a fix: the chip said
 * "needs a fix" over "Position is live · within 17 m" on a Redmi 9
 * (gridgo-rider#249).
 */
export function locationNeedsAttention({
  freshness,
  accuracyMetres,
  issues,
}: {
  freshness: LocationFreshness | null;
  accuracyMetres: number | null;
  issues: readonly LocationIssueKey[];
}): boolean {
  if (issues.some((key) => SHARING_OFF.includes(key))) return true;
  if (fixNeedsAttention(freshness)) return true;
  return (
    freshness?.level === "live" &&
    accuracyMetres != null &&
    Number.isFinite(accuracyMetres) &&
    accuracyMetres > ARRIVAL_MAX_ACCURACY_METRES
  );
}
