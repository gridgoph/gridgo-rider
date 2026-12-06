import { useEffect, useState } from "react";

import * as api from "@/lib/api";
import { COMMISSION_FREE_FRESH_MS, type CommissionFreeRead } from "@/lib/commissionFree";
import { useSession } from "@/store/session";

/** How often the clock the offer is judged against moves, and staleness is noticed. */
const TICK_MS = 5_000;

type Held = CommissionFreeRead & { userId: string };

let last: Held | null = null;
let pending: { userId: string; promise: Promise<Held> } | null = null;

function fresh(read: Held | null, userId: string, nowMs: number): read is Held {
  return read != null && read.userId === userId && nowMs - read.atMs <= COMMISSION_FREE_FRESH_MS;
}

function readFor(userId: string): Promise<Held> {
  if (pending?.userId === userId) return pending.promise;
  const promise = Promise.resolve()
    .then(() => api.getRiderCommissionFree())
    .then(
      (perk): Held => ({ userId, ok: true, perk, atMs: Date.now() }),
      (): Held => ({ userId, ok: false, perk: null, atMs: Date.now() }),
    )
    .then((read) => {
      last = read;
      return read;
    })
    .finally(() => {
      if (pending?.promise === promise) pending = null;
    });
  pending = { userId, promise };
  return promise;
}

/**
 * The rider's commission-free status (`GET /me/rider-commission-free`) and the
 * current clock, for an offer to decide which pay line it may state
 * (`offerPayLines` in `lib/commissionFree.ts`).
 *
 * A read older than a minute is read again, never trusted: the clock moves on
 * a slow tick, so a card that stays open past the week's end, or past a
 * minute, stops relying on what it read. Until a fresh read is in hand `read`
 * is null, and the offer says only what is true for every rider.
 */
export function useCommissionFree(enabled = true): { read: CommissionFreeRead | null; nowMs: number } {
  const userId = useSession((s) => s.user?.id ?? null);
  const [held, setHeld] = useState<Held | null>(() => last);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!enabled || !userId) return;
    let cancelled = false;
    const check = () => {
      const now = Date.now();
      setNowMs(now);
      if (fresh(last, userId, now)) {
        setHeld(last);
        return;
      }
      void readFor(userId).then((read) => {
        if (!cancelled) setHeld(read);
      });
    };
    const first = setTimeout(check, 0);
    const handle = setInterval(check, TICK_MS);
    return () => {
      cancelled = true;
      clearTimeout(first);
      clearInterval(handle);
    };
  }, [enabled, userId]);

  return { read: userId && fresh(held, userId, nowMs) ? held : null, nowMs };
}

/** Test seam. */
export function resetCommissionFreeForTests(): void {
  last = null;
  pending = null;
}
