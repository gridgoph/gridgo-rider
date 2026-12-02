import type { PayoutHolder, RiderPayoutAccount } from "@/lib/api";
import { ApiError, apiErrorCode } from "@/lib/api";

/**
 * The rider's payout QR, name and holder (gridgo-api
 * `docs/RIDER_ONBOARDING_API.md` → *Private rider payout QR*), kept pure.
 *
 * The rules are the shop payout QR's: a private picture of the receiving QR,
 * the name the e-wallet shows after a scan, whose account it is, and GRIDGO's
 * consent wording ticked on every save. A save carries the version it was
 * read at, so a change made on another phone is offered, not overwritten. A
 * new QR applies to the next payout prepared; one already prepared keeps its QR.
 */

export const PAYOUT_QR_PURPOSE = "rider_payout_qr";
/** The API's limit for this purpose. */
export const PAYOUT_QR_MAX_BYTES = 5 * 1024 * 1024;
export const ACCOUNT_NAME_MAX = 120;

export const HOLDER_SEGMENTS: readonly { id: PayoutHolder; label: string }[] = [
  { id: "mine", label: "Mine" },
  { id: "family", label: "Family" },
  { id: "other", label: "Someone else" },
];

export type PayoutDraft = {
  accountName: string;
  holder: PayoutHolder | null;
  /** A ready upload GRIDGO confirmed, or the QR already on the account. */
  qrFileId: string | null;
  consented: boolean;
};

export type PayoutField = "qr" | "accountName" | "holder" | "consent";

export function draftFromAccount(account: RiderPayoutAccount | null): PayoutDraft {
  return {
    accountName: account?.accountName ?? "",
    holder: account?.holder ?? null,
    qrFileId: account?.qr?.fileId ?? null,
    // GRIDGO asks for the consent on every save, so it starts unticked.
    consented: false,
  };
}

/** True once the draft differs from what GRIDGO holds. */
export function payoutChanged(account: RiderPayoutAccount | null, draft: PayoutDraft): boolean {
  if (!account) return Boolean(draft.qrFileId || draft.accountName.trim() || draft.holder);
  return (
    draft.qrFileId !== (account.qr?.fileId ?? null) ||
    draft.accountName.trim() !== account.accountName ||
    draft.holder !== account.holder
  );
}

/** What still stops a save, field by field. Empty when it can be sent. */
export function payoutProblems(draft: PayoutDraft): Partial<Record<PayoutField, string>> {
  const problems: Partial<Record<PayoutField, string>> = {};
  if (!draft.qrFileId) problems.qr = "Add a picture of your payout QR.";
  const name = draft.accountName.trim();
  if (!name) problems.accountName = "Enter the name the e-wallet shows after a scan.";
  else if (name.length > ACCOUNT_NAME_MAX) problems.accountName = `Keep the name under ${ACCOUNT_NAME_MAX} characters.`;
  if (!draft.holder) problems.holder = "Choose whose account this is.";
  if (!draft.consented) problems.consent = "Tick the box to let GRIDGO pay you to this QR.";
  return problems;
}

/** The first thing to fix, for the sticky bar's note. */
export function payoutBlockReason(draft: PayoutDraft, uploading: boolean): string | null {
  if (uploading) return "Wait for the picture to be ready.";
  const problems = payoutProblems(draft);
  return problems.qr ?? problems.holder ?? problems.accountName ?? problems.consent ?? null;
}

export type SaveRefusal = { message: string; field: PayoutField | null; reload: boolean };

/** A refusal from `PATCH /me/rider/payout-account`, said so the rider knows what to do. */
export function saveRefusal(error: unknown): SaveRefusal {
  const code = apiErrorCode(error);
  switch (code) {
    case "payout_account_stale":
      return {
        message: "Your payout details changed on another phone. Load the latest, then make your change again.",
        field: null,
        reload: true,
      };
    case "file_already_attached":
      return { message: "That picture is already in use. Take or choose the picture again.", field: "qr", reload: false };
    case "invalid_payout_qr":
      return { message: "GRIDGO could not use that picture. Send it again.", field: "qr", reload: false };
    case "payout_consent_required":
      return { message: "Tick the box to let GRIDGO pay you to this QR.", field: "consent", reload: false };
    case "invalid_payout_account":
      return { message: "Check the name and try again.", field: "accountName", reload: false };
    case "forbidden":
      return { message: "This account cannot change payout details. Speak to Operations.", field: null, reload: false };
    default:
      return {
        message:
          error instanceof ApiError && error.status >= 500
            ? "GRIDGO could not save your payout details. Try again in a moment."
            : "Your payout details were not saved. Check the phone's connection and try again.",
        field: null,
        reload: false,
      };
  }
}
