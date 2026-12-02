/**
 * The Starter rider (gridgo-api#508; issue reports 0ABEEDCA, 9EA457FE).
 *
 * A rider who added the Start riding items — licence front and back, plate
 * photo, payout QR — takes up to five prepaid orders before Operations has
 * reviewed the rest. The server counts, limits and refuses
 * (`docs/RIDER_ONBOARDING_API.md`); this file only decides what the rider is
 * told and where the banner's one button goes. Pure, so the map, the tests
 * and the documents screen read one set of rules.
 */

import { DOCUMENT_TITLES, isRiderDocumentKind, listItems, type RiderApplication } from "@/lib/riderOnboarding";

/** The limit the API states; used only when an older answer leaves it out. */
export const STARTER_JOB_LIMIT = 5;

export type StarterStanding = {
  /** New offers can still come (`capabilities.receiveDispatchOffers`). */
  offersOpen: boolean;
  jobsUsed: number;
  jobsLimit: number;
  jobsLeft: number;
};

/**
 * Where an active Starter rider stands, or null when the rider is not one:
 * never started, fully approved, suspended or refused. `starter.active` is the
 * server's own word that dispatch and trips are open to this account.
 */
export function starterStanding(application: RiderApplication | null): StarterStanding | null {
  const starter = application?.starter;
  if (!starter?.active || !starter.startedAt) return null;
  if (application?.approvalCase && application.approvalCase.status !== "pending") return null;
  const jobsLimit = starter.jobsLimit > 0 ? starter.jobsLimit : STARTER_JOB_LIMIT;
  const jobsUsed = Math.max(0, Math.min(jobsLimit, starter.jobsUsed));
  const jobsLeft = starter.jobsRemaining == null ? jobsLimit - jobsUsed : Math.max(0, starter.jobsRemaining);
  const offersOpen = application?.capabilities
    ? application.capabilities.receiveDispatchOffers
    : jobsLeft > 0 && starter.missing.length === 0;
  return { offersOpen, jobsUsed, jobsLimit, jobsLeft };
}

export type StarterBanner = {
  title: string;
  body: string;
  tone: "info" | "warning";
  /** Where the banner's button goes, and what it says; null when there is nothing to do. */
  action: { label: string; route: "/apply/documents" | "/apply/status" } | null;
  /** Operations' own words on a re-upload, shown as a quote. */
  quote: string | null;
  standing: StarterStanding;
};

/**
 * The map home's banner for an active Starter rider, or null.
 *
 * The wording is the issue report's: "Starter rider: X of 5 orders left.
 * Upload your OR/CR, motorcycle photo and resume to unlock more orders." and,
 * after the fifth, "You've used your 5 starter orders. Upload your remaining
 * documents to keep riding." A review in progress or a re-upload request
 * outranks the count, as it does on the dashboard.
 */
export function starterBanner(application: RiderApplication | null, inTrip = false): StarterBanner | null {
  const standing = starterStanding(application);
  if (!standing || !application) return null;
  const { jobsLeft, jobsLimit } = standing;
  const usedUp = jobsLeft <= 0;
  const finishLine = inTrip ? " Finish the job you have; it is paid as usual." : "";

  if (application.documentStatus === "reupload_requested") {
    const asked = application.documents.filter((document) => document.reuploadReason && isRiderDocumentKind(document.kind));
    const names = asked.map((document) => DOCUMENT_TITLES[document.kind as keyof typeof DOCUMENT_TITLES]);
    return {
      title: "Re-upload requested",
      body: names.length
        ? `GRIDGO needs a new ${names.length === 1 ? "photo" : "photo of each"}: ${names.join(", ")}.${finishLine}`
        : `GRIDGO needs a new photo of a document.${finishLine}`,
      tone: "warning",
      action: { label: "Fix documents", route: "/apply/status" },
      quote: asked.length === 1 ? asked[0]!.reuploadReason : null,
      standing,
    };
  }

  if (application.documentStatus === "waiting_for_review") {
    return {
      title: "Waiting for review",
      body: usedUp
        ? `You've used your ${jobsLimit} starter orders. GRIDGO is checking your documents; offers come back once you're approved.${finishLine}`
        : `GRIDGO is checking your documents, usually within 24 hours. Meanwhile you have ${jobsLeft} of ${jobsLimit} starter orders left.`,
      tone: usedUp ? "warning" : "info",
      action: null,
      quote: null,
      standing,
    };
  }

  // A Start riding item gone missing (an expired licence, a removed payout
  // QR) stops new offers before the count does; say which one.
  const blockers = application.starter?.missing ?? [];
  if (blockers.length && !usedUp) {
    return {
      title: `Add your ${listItems(blockers)} to keep getting offers.`,
      body: `You still have ${jobsLeft} of ${jobsLimit} starter orders. Offers come back once it's added.${finishLine}`,
      tone: "warning",
      action: { label: "Fix documents", route: "/apply/documents" },
      quote: null,
      standing,
    };
  }

  const missing = application.missingDocuments.filter((item) => ["or_cr", "motorcycle_photo", "resume"].includes(item));
  const readyToSend = missing.length === 0;
  if (usedUp) {
    return {
      title: `You've used your ${jobsLimit} starter orders.`,
      body: readyToSend
        ? `Your documents are in. Send them for review to keep riding.${finishLine}`
        : `Upload your remaining documents to keep riding.${finishLine}`,
      tone: "warning",
      action: { label: readyToSend ? "Send for review" : "Upload documents", route: "/apply/documents" },
      quote: null,
      standing,
    };
  }
  return {
    title: `Starter rider: ${jobsLeft} of ${jobsLimit} orders left.`,
    body: readyToSend
      ? "Your documents are in. Send them for review to unlock more orders."
      : missing.length === 3
        ? "Upload your OR/CR, motorcycle photo and resume to unlock more orders."
        : `Upload your ${listItems(missing)} to unlock more orders.`,
    tone: "info",
    action: { label: readyToSend ? "Send for review" : "Upload documents", route: "/apply/documents" },
    quote: null,
    standing,
  };
}

/** The online panel's line for a Starter rider whose five orders are used. */
export function starterOffersClosedLine(standing: StarterStanding | null): string | null {
  if (!standing || standing.offersOpen) return null;
  return standing.jobsLeft <= 0
    ? `No new offers: your ${standing.jobsLimit} starter orders are used.`
    : "No new offers until your Start riding documents are current.";
}
