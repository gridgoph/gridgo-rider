import { approvalPresentation, type ApprovalPresentation } from "@/lib/riderApproval";
import type { RiderApplication } from "@/lib/riderOnboarding";
import { useRiderApply } from "@/store/riderApply";
import { useSession } from "@/store/session";

/**
 * Whether this rider may work, and how to say where they stand.
 *
 * `/auth/me` says "pending" for a Starter rider, so the answer reads the
 * rider projection too — but only one read for this same account, never the
 * last rider's (`applicationOwner`).
 */
export function useApproval(): ApprovalPresentation {
  const user = useSession((s) => s.user);
  const application = useRiderApply((s) => (user && s.applicationOwner === user.id ? s.application : null));
  return approvalPresentation(user, application);
}

/** The rider projection for the signed-in account, or null. */
export function useOwnApplication(): RiderApplication | null {
  const userId = useSession((s) => s.user?.id ?? null);
  return useRiderApply((s) => (userId && s.applicationOwner === userId ? s.application : null));
}

/** The same answer outside render: in callbacks that must read the latest. */
export function currentApproval(): ApprovalPresentation {
  const user = useSession.getState().user;
  const { application, applicationOwner } = useRiderApply.getState();
  return approvalPresentation(user, user && applicationOwner === user.id ? application : null);
}
