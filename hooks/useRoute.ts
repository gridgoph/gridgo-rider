import { useEffect, useRef, useState } from "react";

import { useDesignPreview } from "@/hooks/useDesignPreview";
import type { LatLng } from "@/lib/geo";
import { isValidLatLng } from "@/lib/geo";
import { fetchRoute, type RouteResult } from "@/lib/osrm";

type Args = {
  from: LatLng | null | undefined;
  to: LatLng | null | undefined;
  /** Skip the network call when false (e.g. off-screen list item). */
  enabled?: boolean;
  steps?: boolean;
};

/**
 * Loads an OSRM route between two points, with automatic straight-line
 * fallback. Never throws — trip UI stays usable offline.
 */
export function useRoute({ from, to, enabled = true, steps = false }: Args) {
  const preview = useDesignPreview();
  const key = `${from?.lat},${from?.lng}:${to?.lat},${to?.lng}:${steps}`;
  const [answer, setAnswer] = useState<{ key: string; route: RouteResult } | null>(null);
  const [loading, setLoading] = useState(false);
  const seq = useRef(0);

  useEffect(() => {
    if (!enabled || !isValidLatLng(from) || !isValidLatLng(to)) {
      setAnswer(null);
      setLoading(false);
      return;
    }

    const id = ++seq.current;
    const controller = new AbortController();
    setLoading(true);

    void (async () => {
      const result = await fetchRoute(from, to, { signal: controller.signal, ...(steps ? { steps } : {}) });
      if (controller.signal.aborted || id !== seq.current) return;
      setAnswer({ key, route: result });
      setLoading(false);
    })();

    return () => {
      controller.abort();
    };
  }, [from?.lat, from?.lng, to?.lat, to?.lng, enabled, key, steps]);

  // Never present the previous stop’s directions while a new leg loads.
  const route = preview && (!enabled || answer?.key !== key) ? null : answer?.route ?? null;
  return { route, loading };
}
