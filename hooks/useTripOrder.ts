import { useReadVersion } from "@/hooks/useReadVersion";
import { liveGeneration, subscribeLiveOwner } from "@/lib/live";
import { useLiveRefresh } from "@/hooks/useLiveRefresh";
import { useCallback, useEffect, useRef, useState } from "react";

import * as api from "@/lib/api";

/** How one read of the job ended, for a caller that waits on it (`reload`). */
export type TripOrderRead = "adopted" | "failed" | "refused";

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
  const waiting = useRef<{ orderId: string; generation: number; resolve: (read: TripOrderRead) => void }[]>([]);
  useEffect(() => {
    // The account changed: nothing can answer a read made for the old one, so
    // its waiters settle now rather than when their stalled request returns.
    // Waiters for the current account stay for the newest valid read.
    const unsubscribe = subscribeLiveOwner(() => {
      const now = liveGeneration();
      waiting.current = waiting.current.filter((entry) => {
        if (entry.generation === now) return true;
        entry.resolve("failed");
        return false;
      });
    });
    return () => {
      unsubscribe();
      for (const entry of waiting.current.splice(0)) entry.resolve("failed");
    };
  }, []);
  /**
   * Resolves once a copy of the job read no earlier than this call is adopted
   * (`adopted`) — this read's own, or a newer read's for the same job and
   * account, whichever lands first — or that read fails: `refused` when asking
   * again cannot change the answer (`isTerminalRefusal`), `failed` otherwise.
   *
   * Superseded is not failed. Every return to the foreground re-reads every
   * screen (`useAlertStream` → `invalidate("*")`), so the delivery screen's own
   * check of the job always raced a newer read; answering false for it hid the
   * acknowledgement receipt behind "Try again" on every resume, and waiting
   * for its own slower answer kept it on "Checking" (gridgo-rider#249). A read
   * whose account changed under it (a Starter approved while signed in, say)
   * is `failed` the moment the account changes (`subscribeLiveOwner`), without
   * waiting for its request: no read for the new account may answer it.
   */
  const load = useCallback((): Promise<TripOrderRead> => {
    const current = nextRead();
    if (!orderId) return Promise.resolve("failed");
    const generation = liveGeneration();
    const settle = (read: TripOrderRead) => {
      const pending = waiting.current;
      waiting.current = [];
      for (const entry of pending) {
        entry.resolve(entry.orderId === orderId && entry.generation === generation ? read : "failed");
      }
    };
    // This read no longer counts. Waiters from another job or account can no
    // longer be answered by anything; same-scope ones wait for the newest read.
    const invalidated = () => {
      const now = liveGeneration();
      const kept = [];
      for (const entry of waiting.current) {
        if (entry.orderId === orderId && entry.generation === now) kept.push(entry);
        else entry.resolve("failed");
      }
      waiting.current = kept;
    };
    const answer = new Promise<TripOrderRead>((resolve) => {
      waiting.current.push({ orderId, generation, resolve });
    });
    void api.getOrder(orderId).then((next) => {
      if (!current()) return invalidated();
      setOrder(next);
      setError(null);
      settle("adopted");
    }).catch((e: unknown) => {
      if (!current()) return invalidated();
      if (e instanceof api.ApiError && (e.status === 403 || e.status === 404)) setOrder(null);
      setError(
        api.apiErrorMessage(e, "Could not load this job. Check your connection and try again."),
      );
      settle(api.isTerminalRefusal(e) ? "refused" : "failed");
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
