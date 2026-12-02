import type { User, VerificationStatus } from "@/lib/api";
import type { RiderApplication } from "@/lib/riderOnboarding";
import { starterStanding } from "@/lib/riderStarter";

/**
 * Where a rider account stands with Operations, said honestly.
 *
 * Riders create their own accounts now, so the app has a state it never had
 * before: signed in, correct, and unable to do anything. Every dispatch route
 * answers `403` for it. Showing that as an error, or as an empty offer list,
 * would tell a rider to keep pulling to refresh a screen that will never fill —
 * so it gets its own state, with the wait named and no action invented.
 */

export type ApprovalPresentation = {
  /**
   * Dispatch and trips are open: Operations approved the account, or it is an
   * active Starter rider (gridgo-api#508). A Starter whose five orders are
   * used still finishes the job in hand; new offers simply stop coming.
   */
  canWork: boolean;
  title: string;
  body: string;
  tone: "info" | "warning" | "error" | "success";
  icon: "clock" | "triangle-alert" | "circle-x" | "circle-check";
  /**
   * The state in a word or two, for the account screen's status row and the
   * chip on every tab's title line.
   *
   * One name per state, in both places: a rider who reads "In review" in the
   * header and "Awaiting approval" on Account has to work out whether those are
   * one thing or two. Short enough that the title gives way before it does.
   */
  chip: string;
};

/**
 * An older account with no status field predates self sign-up, and every one of
 * those was created by Operations — so it is approved. Guessing "pending"
 * instead would lock a working rider out of a shift.
 */
export function verificationStatusOf(user: User | null): VerificationStatus {
  return user?.verificationStatus ?? "approved";
}

/**
 * The map panel's line for an account that takes no offers, when the reason
 * is a decision rather than a review still running. Null for a review.
 */
export function approvalBlockedLine(status: VerificationStatus): string | null {
  if (status === "rejected") return "Operations did not accredit this account. Open the warning at the top to see why and replace your documents.";
  if (status === "suspended") return "Operations has paused dispatch to this account.";
  return null;
}

/**
 * Who the root stack belongs to. The root layout keys its `Stack` on this, so
 * signing in or out, or Operations changing the account's standing, starts a
 * fresh stack — and anything open on the old one (the update sheet, say) is
 * unmounted without anyone having touched it.
 */
export function rootStackOwner(user: User | null): string {
  return `${user?.id ?? "signed-out"}:${verificationStatusOf(user)}`;
}

/**
 * `application` is the rider projection (`GET /auth/me/rider`) when it has
 * been read for this account. `/auth/me` says "pending" for a Starter rider,
 * so only the projection can say they may work — and it carries Operations'
 * reason for a refusal or a suspension.
 */
export function approvalPresentation(
  user: User | null,
  application: RiderApplication | null = null,
): ApprovalPresentation {
  const status = verificationStatusOf(user);
  const caseNote = status === "rejected"
    ? application?.approvalCase?.rejectionReason
    : status === "suspended"
      ? application?.approvalCase?.suspensionReason
      : null;
  const note = user?.verificationNote?.trim() || caseNote?.trim() || undefined;

  switch (status) {
    case "approved":
      return {
        canWork: true,
        title: "Approved to ride",
        body: "Operations has accredited this account. Offers appear as suppliers mark jobs ready.",
        tone: "success",
        icon: "circle-check",
        chip: "Approved",
      };
    case "pending":
    case "unverified":
      if (status === "pending" && starterStanding(application)) {
        return {
          canWork: true,
          title: "Starter rider",
          body: "You can take up to 5 prepaid orders while GRIDGO reviews the rest of your documents.",
          tone: "info",
          icon: "circle-check",
          chip: "Starter",
        };
      }
      return {
        canWork: false,
        title: "Operations is reviewing your account",
        body: "Your vehicle and licence details are with the GRIDGO team. Nothing is dispatched to a rider until that review is done — you will get an alert here the moment it is.",
        tone: "info",
        icon: "clock",
        // Echoes the title's own verb — Operations *is reviewing* — rather than
        // introducing "approval" as a second noun for the same wait.
        chip: "In review",
      };
    case "suspended":
      return {
        canWork: false,
        title: "This account is suspended",
        body: note
          ? `Operations has paused dispatch to this account: ${note}`
          : "Operations has paused dispatch to this account. Speak to the GRIDGO team before your next shift.",
        tone: "warning",
        icon: "triangle-alert",
        chip: "Suspended",
      };
    case "rejected":
      return {
        canWork: false,
        title: "This account was not accredited",
        body: note
          ? `Operations did not accredit this account: ${note}`
          : "Operations did not accredit this account. Speak to the GRIDGO team if you think that is wrong.",
        tone: "error",
        icon: "circle-x",
        chip: "Not accredited",
      };
  }
}
