import { useEffect, useState } from "react";

import * as api from "@/lib/api";
import {
  COMMISSION_FREE_FRESH_MS,
  commissionFreeInstants,
  commissionFreeViewAt,
  type CommissionFreeRead,
  type CommissionFreeView,
} from "@/lib/commissionFree";
import { useSession } from "@/store/session";

/** How often to check whether a read is due. */
const TICK_MS = 5_000;
/**
 * Read again this long after an answer, while it can still be trusted
 * (`COMMISSION_FREE_FRESH_MS`). The gap leaves room for a slow answer and one
 * retry, so a screen left open never drops to the unknown wording in between.
 */
const REFRESH_MS = 40_000;
/** The retry after a failed read, while the answer before it still stands. */
const RETRY_MS = 5_000;
/** The longest delay `setTimeout` honours; a later instant is rescheduled by a newer read. */
const MAX_TIMEOUT_MS = 2 ** 31 - 1;

/** Which instants (`commissionFreeInstants`) have already passed, by value. */
type Passed = { stale: number | null; ended: number | null };

function passedAt(read: CommissionFreeRead | null, nowMs: number): Passed {
  const view = commissionFreeViewAt(read, nowMs);
  const { staleAtMs, endsAtMs } = commissionFreeInstants(read);
  return { stale: view.stale ? staleAtMs : null, ended: view.ended ? endsAtMs : null };
}

type Held = CommissionFreeRead & { userId: string; nextReadAtMs: number };

let last: Held | null = null;
let pending: { userId: string; promise: Promise<Held> } | null = null;

/** What a failed read leaves behind: the last answer until it is too old, then nothing known. */
function afterFailure(userId: string, nowMs: number): Held {
  if (last?.ok && last.userId === userId && nowMs - last.atMs <= COMMISSION_FREE_FRESH_MS) {
    return { ...last, nextReadAtMs: nowMs + RETRY_MS };
  }
  return { userId, ok: false, perk: null, atMs: nowMs, nextReadAtMs: nowMs + COMMISSION_FREE_FRESH_MS };
}

function readFor(userId: string): Promise<Held> {
  if (pending?.userId === userId) return pending.promise;
  const promise = Promise.resolve()
    .then(() => api.getRiderCommissionFree())
    .then(
      (perk): Held => {
        const atMs = Date.now();
        return { userId, ok: true, perk, atMs, nextReadAtMs: atMs + REFRESH_MS };
      },
      () => afterFailure(userId, Date.now()),
    )
    .then((read) => {
      // A late answer for someone who signed out never replaces the current rider's.
      if (pending?.promise === promise) last = read;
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
 * `lib/commissionFree.ts`).
 *
 * The answer's age and the week's end are state, not a clock read during
 * render: a timeout flips `stale` at the instant the answer turns a minute
 * old and `ended` at the instant the week ends, and both are rescheduled when
 * a new answer arrives. The React Compiler memoises the pay calculation on its
 * inputs, so these flags are what makes a countdown render of the same offer
 * drop a line that stopped being true (review of gridgo-rider#254). An answer
 * is read again before it turns stale, on a five-second check, so only failed
 * or very slow reads ever reach the stale wording.
 */
export function useCommissionFree(enabled = true): CommissionFreeView {
  const userId = useSession((s) => s.user?.id ?? null);
  const [held, setHeld] = useState<Held | null>(() => last);
  const [passed, setPassed] = useState<Passed>(() => passedAt(last, Date.now()));
  const read = userId && held?.userId === userId ? held : null;
  const { staleAtMs, endsAtMs } = commissionFreeInstants(read);

  useEffect(() => {
    const timers: ReturnType<typeof setTimeout>[] = [];
    const flipAt = (instant: number | null, key: keyof Passed) => {
      if (instant == null) return;
      // "Past" is strictly after the instant (`commissionFreeViewAt`).
      const delay = instant + 1 - Date.now();
      if (delay > MAX_TIMEOUT_MS) return;
      timers.push(
        setTimeout(
          () => setPassed((p) => (p[key] === instant ? p : { ...p, [key]: instant })),
          Math.max(0, delay),
        ),
      );
    };
    flipAt(staleAtMs, "stale");
    flipAt(endsAtMs, "ended");
    return () => timers.forEach(clearTimeout);
  }, [staleAtMs, endsAtMs]);

  useEffect(() => {
    if (!enabled || !userId) return;
    let cancelled = false;
    const check = () => {
      if (last?.userId === userId && Date.now() < last.nextReadAtMs) {
        setHeld(last);
        return;
      }
      void readFor(userId).then((answer) => {
        if (!cancelled) setHeld(answer);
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

  return {
    read,
    stale: staleAtMs != null && passed.stale === staleAtMs,
    ended: endsAtMs != null && passed.ended === endsAtMs,
  };
}

/** Test seam. */
export function resetCommissionFreeForTests(): void {
  last = null;
  pending = null;
}
