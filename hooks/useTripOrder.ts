import { useReadVersion } from "@/hooks/useReadVersion";
import { liveGeneration } from "@/lib/live";
import { useLiveRefresh } from "@/hooks/useLiveRefresh";
import { useCallback, useEffect, useRef, useState } from "react";

import * as api from "@/lib/api";

/**
 * Load one job for a pushed proof screen.
 *
 * Proof screens are opened with an order id, not with the order itself: a
 * screen that trusted a snapshot passed through navigation could confirm a
 * pickup against a job the server has already moved on.
 */
export function useTripOrder(orderId: string | null) {
  const [order, setOrder] = useState<api.Order | null>(null);
  const [loading, setLoading] = useState(Boolean(orderId));
  const missingOrderMessage = "This job could not be opened. Go back and try again.";
  const [error, setError] = useState<string | null>(orderId ? null : missingOrderMessage);
  const [previousOrderId, setPreviousOrderId] = useState(orderId);
  if (previousOrderId !== orderId) {
    setPreviousOrderId(orderId);
    setOrder(null);
    setLoading(Boolean(orderId));
    setError(orderId ? null : missingOrderMessage);
  }

  const nextRead = useReadVersion();
  // Callers still waiting on a read, with the job and account they asked about.
  const waiting = useRef<{ orderId: string; generation: number; resolve: (adopted: boolean) => void }[]>([]);
  useEffect(() => () => {
    for (const entry of waiting.current.splice(0)) entry.resolve(false);
  }, []);
  /**
   * Resolves true once a copy of the job read no earlier than this call is
   * adopted — this read's own, or a newer read's for the same job and account,
   * whichever lands first — and false when that read fails.
   *
   * Superseded is not failed. Every return to the foreground re-reads every
   * screen (`useAlertStream` → `invalidate("*")`), so the delivery screen's own
   * check of the job always raced a newer read; answering false for it hid the
   * acknowledgement receipt behind "Try again" on every resume, and waiting
   * for its own slower answer kept it on "Checking" (gridgo-rider#249).
   */
  const load = useCallback((): Promise<boolean> => {
    const current = nextRead();
    if (!orderId) return Promise.resolve(false);
    const generation = liveGeneration();
    const settle = (adopted: boolean) => {
      const pending = waiting.current;
      waiting.current = [];
      for (const entry of pending) {
        entry.resolve(entry.orderId === orderId && entry.generation === generation ? adopted : false);
      }
    };
    const answer = new Promise<boolean>((resolve) => {
      waiting.current.push({ orderId, generation, resolve });
    });
    void api.getOrder(orderId).then((next) => {
      if (!current()) return;
      setOrder(next);
      setError(null);
      settle(true);
    }).catch((e: unknown) => {
      if (!current()) return;
      if (e instanceof api.ApiError && (e.status === 403 || e.status === 404)) setOrder(null);
      setError(
        api.apiErrorMessage(e, "Could not load this job. Check your connection and try again."),
      );
      settle(false);
    }).finally(() => {
      if (current()) setLoading(false);
    });
    return answer;
  }, [orderId, nextRead]);

  const reload = useCallback((mode: "load" | "refresh" = "load") => {
    if (mode === "load" && orderId) setLoading(true);
    return load();
  }, [load, orderId]);

  useLiveRefresh(
    ["orders", "jobs", "dispatch", "escalations", "claims", "payouts"],
    () => reload("refresh"),
  );

  useEffect(() => {
    void load();
  }, [load]);

  return { order, setOrder, loading, error, reload };
}
