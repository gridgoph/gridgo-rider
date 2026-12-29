import { useTripRoad } from "@/hooks/useTripRoad";
import { useTripFixFreshness } from "@/hooks/useTripFixFreshness";
import type { Order } from "@/lib/api";
import type { LatLng } from "@/lib/geo";
import { routeSummaryLabel } from "@/lib/osrm";
import { useTripLocation } from "@/store/tripLocation";

/** Trip details and its expanded map share the tracked fix, including its age. */
export function useTripMapGuidance(trip: Order | null, stop: LatLng | null, enabled = true) {
  const location = useTripLocation();
  // Keep aging the same fix while the expanded map covers details. On
  // returning, the old timestamp must not be treated as live for one tick.
  const age = useTripFixFreshness(trip);
  const freshness = enabled ? age : null;
  const live = freshness?.level === "live";
  const { from, route, offRoute } = useTripRoad(live ? location.coords : null, stop);
  const navSummary = freshness?.level === "stale"
    ? "GPS stale · Route paused"
    : freshness?.level === "off"
      ? "Location off · Route paused"
      : !from
        ? "Waiting for GPS"
        : offRoute ? "Waiting for a new route"
          : route ? routeSummaryLabel(route) : "Measuring the road…";

  return {
    sharing: location.sharing,
    freshness,
    statusLabel: route?.statusLabel,
    map: {
      rider: location.coords,
      riderStale: Boolean(location.coords) && !live,
      riderHeading: live ? location.heading : null,
      riderAccuracy: live ? location.accuracy : null,
      routeCoordinates: route?.coordinates ?? [],
      routeUnavailable: Boolean(route && !route.routed),
      navSummary,
    },
  };
}
