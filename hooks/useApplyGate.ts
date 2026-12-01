import { useEffect, useRef, useSyncExternalStore } from "react";

import type { ApplyGate } from "@/lib/authGate";
import { verificationStatusOf } from "@/lib/riderApproval";
import { applyScreenFor } from "@/lib/riderOnboarding";
import { useRiderApply } from "@/store/riderApply";
import { useSession } from "@/store/session";

/**
 * Where the signed-in rider stands with document onboarding, for the gate.
 *
 * A read that fails is `none`, never `unknown`: the rider then lands where a
 * pending rider always did — the map with its approval notice — rather than
 * on a wait that never ends.
 */
export function useApplyGate(): ApplyGate {
  const user = useSession((s) => s.user);
  const owner = useRiderApply((s) => s.applicationOwner);
  const status = useRiderApply((s) => s.status);
  const application = useRiderApply((s) => s.application);
  const awaiting = useRiderApply((s) => (user ? Boolean(s.awaitingApproval[user.id]) : false));

  if (!user) return "none";
  const verification = verificationStatusOf(user);
  if (verification === "approved") return awaiting ? "approved_unseen" : "none";
  if (verification !== "pending") return "none";
  if (owner !== user.id || status === "idle" || status === "loading") {
    // A re-read behind the screen already on show keeps its answer.
    if (owner === user.id && application) return applyScreenFor(application) ? "applying" : "none";
    return "unknown";
  }
  if (status === "failed") return "none";
  return applyScreenFor(application) ? "applying" : "none";
}

/**
 * Root-mounted: reads the review state whenever a pending rider signs in, and
 * forgets the application on sign-out.
 */
function subscribeDraftHydration(onChange: () => void): () => void {
  return useRiderApply.persist.onFinishHydration(onChange);
}

function draftHasHydrated(): boolean {
  return useRiderApply.persist.hasHydrated();
}

export function useRiderApplyLoader(): void {
  const userId = useSession((s) => s.user?.id ?? null);
  const email = useSession((s) => s.user?.email ?? "");
  const pending = useSession((s) => (s.user ? verificationStatusOf(s.user) === "pending" : false));
  // Re-read after subscribing, so a rehydration that lands between render and
  // subscription is never missed.
  const draftHydrated = useSyncExternalStore(subscribeDraftHydration, draftHasHydrated, draftHasHydrated);

  const previous = useRef<string | null>(null);

  useEffect(() => {
    const signedOut = previous.current !== null && userId === null;
    previous.current = userId;
    // Only a real sign-out forgets: a person still typing their application
    // has no account yet, and their draft must survive a relaunch.
    if (signedOut) useRiderApply.getState().reset();
    if (userId && pending) void useRiderApply.getState().load(userId);
  }, [userId, pending]);

  // A draft left on this phone by someone else never reaches this account
  // (including an account switch that skips signed-out). Checked once the
  // stored draft is back, so a late rehydration cannot restore it.
  useEffect(() => {
    if (userId && draftHydrated) useRiderApply.getState().claimDraft({ id: userId, email });
  }, [userId, email, draftHydrated]);
}
