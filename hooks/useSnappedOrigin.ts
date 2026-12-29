import { useState } from "react";

import type { LatLng } from "@/lib/geo";
import { snapRouteOrigin } from "@/lib/tripNav";

/**
 * Hold the router origin still for the usual 80 m. A rejected road can move
 * the origin sooner. Losing the live fix discards the previous origin.
 */
export function useSnappedOrigin(live: LatLng | null) {
  const [origin, setOrigin] = useState<LatLng | null>(null);
  const from = live ? snapRouteOrigin(live, origin) : null;
  if (origin !== from) setOrigin(from);
  return { from, setOrigin };
}
