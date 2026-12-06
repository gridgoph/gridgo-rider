import { useEffect, useState } from "react";

import * as api from "@/lib/api";
import { COMMISSION_FREE_FRESH_MS, type CommissionFreeRead } from "@/lib/commissionFree";
import { useSession } from "@/store/session";

/** How often an idle card renders again, so the week's end and a stale answer are noticed. */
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
 * The rider's commission-free status (`GET /me/rider-commission-free`), for an
 * offer to decide which pay line it may state (`offerPayLines` in
 * `lib/commissionFree.ts`), which judges the answer's age and the week's end
 * against the clock at each render.
 *
 * An answer older than a minute is read again. The timer only makes an idle
 * card render again, so it notices the week's end or a stale answer; it is
 * never the clock the decision uses.
 */
export function useCommissionFree(enabled = true): { read: CommissionFreeRead | null } {
  const userId = useSession((s) => s.user?.id ?? null);
  const [held, setHeld] = useState<Held | null>(() => last);
  const [, setTick] = useState(0);

  useEffect(() => {
    if (!enabled || !userId) return;
    let cancelled = false;
    const check = () => {
      const now = Date.now();
      setTick((tick) => tick + 1);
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

  // Only this rider's answer; its age is judged where it is used.
  return { read: userId && held?.userId === userId ? held : null };
}

/** Test seam. */
export function resetCommissionFreeForTests(): void {
  last = null;
  pending = null;
}
