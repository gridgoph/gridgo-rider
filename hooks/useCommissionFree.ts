import { useEffect, useState } from "react";

import * as api from "@/lib/api";
import type { CommissionFree } from "@/lib/riderOnboarding";
import { useSession } from "@/store/session";

/** An offer lasts 30 seconds; a minute-old answer about the week is fresh enough for one. */
const FRESH_MS = 60_000;

type Read = { userId: string; perk: CommissionFree | null; atMs: number };

let last: Read | null = null;
let pending: { userId: string; promise: Promise<CommissionFree | null> } | null = null;

function readFor(userId: string): Promise<CommissionFree | null> {
  if (pending?.userId === userId) return pending.promise;
  const promise = Promise.resolve()
    .then(() => api.getRiderCommissionFree())
    .catch(() => null)
    .then((perk) => {
      last = { userId, perk, atMs: Date.now() };
      return perk;
    })
    .finally(() => {
      if (pending?.promise === promise) pending = null;
    });
  pending = { userId, promise };
  return promise;
}

/**
 * The rider's commission-free week (`GET /me/rider-commission-free`), for an
 * offer to say what it pays (`offerPayLines` in `lib/commissionFree.ts`).
 *
 * `known` stays false until this rider's state has been read, so an offer
 * does not first say the normal share and then change its mind. A failed read
 * counts as known and off: the offer then states the server's normal share,
 * which is what the rider is paid at the least.
 */
export function useCommissionFree(enabled = true): {
  known: boolean;
  perk: CommissionFree | null;
  /** When that answer was read: the moment `offerPayLines` judges the week's end against. */
  atMs: number;
} {
  const userId = useSession((s) => s.user?.id ?? null);
  const cached = userId && last?.userId === userId ? last : null;
  const [read, setRead] = useState<Read | null>(cached);

  useEffect(() => {
    if (!enabled || !userId) return;
    if (last?.userId === userId && Date.now() - last.atMs < FRESH_MS) {
      setRead(last);
      return;
    }
    let cancelled = false;
    void readFor(userId).then(() => {
      if (!cancelled && last?.userId === userId) setRead(last);
    });
    return () => {
      cancelled = true;
    };
  }, [enabled, userId]);

  const current = read && read.userId === userId ? read : null;
  // Nothing to wait for without a rider to ask about, or when the caller does not need it.
  return { known: !enabled || !userId || current != null, perk: current?.perk ?? null, atMs: current?.atMs ?? 0 };
}

/** Test seam. */
export function resetCommissionFreeForTests(): void {
  last = null;
  pending = null;
}
