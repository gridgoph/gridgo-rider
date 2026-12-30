import { useEffect, useMemo, useRef } from "react";

import { useDesignPreview } from "@/hooks/useDesignPreview";
import { useRoute } from "@/hooks/useRoute";
import { useSnappedOrigin } from "@/hooks/useSnappedOrigin";
import type { LatLng } from "@/lib/geo";
import { roadProgress } from "@/lib/roadTurns";

const REROUTE_INTERVAL_MS = 5_000;

/** All trip maps, the turn list and the group estimate consume the same validated road. */
export function useTripRoad(fix: LatLng | null, stop: LatLng | null, steps = false) {
  const preview = useDesignPreview();
  const { from, setOrigin } = useSnappedOrigin(fix);
  const enabled = Boolean(from && stop);
  const { route: answer } = useRoute({ from, to: stop, enabled, ...(steps ? { steps: true } : {}) });
  const road = enabled ? answer : null;
  const progress = useMemo(() => preview && road?.routed
    ? roadProgress(road.coordinates, fix)
    : null, [preview, road, fix]);
  const offRoute = preview && Boolean(road?.routed) && progress == null;

  // A sideways move can leave the road before the normal 80 m threshold.
  // Refresh once from that fix. If the router snaps back to the same wrong
  // road, wait for another position and throttle further attempts. Cancel the
  // trailing request when the fix expires or the rider rejoins the road.
  const nextRefresh = useRef(0);
  useEffect(() => {
    if (!offRoute || !fix || !from || (fix.lat === from.lat && fix.lng === from.lng)) return;
    const refresh = () => {
      nextRefresh.current = Date.now() + REROUTE_INTERVAL_MS;
      setOrigin(fix);
    };
    const wait = nextRefresh.current - Date.now();
    if (wait <= 0) {
      refresh();
      return;
    }
    const timer = setTimeout(refresh, wait);
    return () => clearTimeout(timer);
  }, [offRoute, fix, from, setOrigin]);

  return { from, route: offRoute ? null : road, progress, offRoute };
}
