import { AppState } from "react-native";
import { useCallback, useLayoutEffect, useRef } from "react";
import { useFocusEffect } from "expo-router";
import { liveGeneration, subscribeLive, type LiveResource } from "@/lib/live";

/** Focus and live hints share a queue. A burst during a read requests one follow-up. */
export function useLiveRefresh(
  resources: readonly LiveResource[],
  refresh: (signal: AbortSignal) => void | Promise<unknown>,
  { refreshOnFocus = false } = {},
): void {
  const latest = useRef(refresh);
  useLayoutEffect(() => { latest.current = refresh; }, [refresh]);
  const key = resources.join(",");
  const ownerGeneration = liveGeneration();
  useFocusEffect(useCallback(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | null = null;
    let running = false;
    let dirty = false;
    function schedule() {
      if (controller.signal.aborted) return;
      if (running) dirty = true;
      else if (!timer) timer = setTimeout(() => void flush(), 80);
    }
    async function flush() {
      timer = null;
      if (controller.signal.aborted || ownerGeneration !== liveGeneration() ||
          AppState.currentState === "background" || AppState.currentState === "inactive") return;
      running = true;
      try { await latest.current(controller.signal); } catch { /* Screen owns its error. */ }
      finally {
        running = false;
        if (dirty) { dirty = false; schedule(); }
      }
    }
    const unsubscribe = subscribeLive((resource) => {
      if (resource === "*" || key.split(",").includes(resource)) schedule();
    });
    if (refreshOnFocus) schedule();
    return () => {
      unsubscribe();
      if (timer) clearTimeout(timer);
      controller.abort();
    };
  }, [key, ownerGeneration, refreshOnFocus]));
}
