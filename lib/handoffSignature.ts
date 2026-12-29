import { isHomePrinter } from "@/lib/homePrinter";
import type { Order } from "@/lib/api";
import type { EvidenceUpload } from "@/lib/proofEvidence";
import { allPassed, type ChecklistAnswers } from "@/lib/pickupChecklist";
import { countedPiecesPhrase, type RecordedCountLine } from "@/lib/pickupCount";
import type { SignatureStroke } from "@/lib/signature";

/**
 * The supplier's signature on the rider's phone.
 *
 * Six passes at the counter move nothing on their own. The supplier signs on
 * the rider's phone to say the handoff happened — the quality check, then
 * the signature, and only then custody. Everything here is pure so the gate
 * on "Done" can be tested without a pad, a server, or a counter.
 */

/** Shortest name the app will send for a signer. The API enforces the same. */
export const MIN_SIGNER_NAME = 2;
export const MAX_SIGNER_NAME = 120;

/** What the rider's phone keeps of the signature between launches. */
export type SignatureDraft = {
  /** Completed strokes in pad coordinates, a typed value rather than a capture. */
  strokes: SignatureStroke[];
  /** Width of the pad the strokes were drawn on, so they can be refitted. */
  padWidth: number;
  signerName: string;
  /**
   * The signature already stored and attached on the server, when the app
   * died between the upload finishing and the checks being sent. The server
   * confirmed this id, so recording it is not a claim the phone cannot keep.
   */
  storedFileId: string | null;
};

type HandoffOrder = Pick<Order, "supplierContact" | "activeTrip"> & Partial<Pick<Order, "printerType" | "pickup">>;

/**
 * The name to offer first: whoever the shop profile says is at the counter.
 * A home printer has no name to offer — the API withholds it — so the field
 * starts empty and asks who handed the job over (`signerCopy`).
 */
export function defaultSignerName(order: HandoffOrder): string {
  if (order.activeTrip?.kind === "redelivery" || isHomePrinter(order)) return "";
  return order.supplierContact?.contactName?.trim() ?? "";
}

/**
 * The shop, by the name its own profile gives, falling back to the stop label.
 * A home printer's "shop name" is only its barangay, so it is called what it is.
 */
export function shopDisplayName(order: HandoffOrder): string {
  if (order.activeTrip?.kind === "redelivery") return order.activeTrip.pickup?.label?.trim() || "GRIDGO Office";
  if (isHomePrinter(order)) return "The home printer";
  return order.supplierContact?.shopName?.trim() || order.pickup?.label?.trim() || "The shop";
}

export function signerNameValid(name: string): boolean {
  const trimmed = name.trim();
  return trimmed.length >= MIN_SIGNER_NAME && trimmed.length <= MAX_SIGNER_NAME;
}

/**
 * Why "Done" is blocked, in words the rider can act on. Null when the
 * signature may be sent.
 *
 * The order of the reasons is the order the counter runs in: the checks must
 * be the ones being signed for, the signer must be named, the paper must be
 * signed, and the server must hold the file before the checks can name it.
 */
export function handoffBlockReason(input: {
  answers: ChecklistAnswers | null;
  signerName: string;
  signed: boolean;
  upload: EvidenceUpload;
  storedFileId: string | null;
  /** What to say when the name is missing; `signerCopy(order).missingName`. */
  missingName?: string;
  office?: boolean;
}): string | null {
  if (!input.answers || !allPassed(input.answers)) {
    return input.office ? "Run all six checks with office staff first." : "Run all six pickup checks with the supplier first.";
  }
  if (!signerNameValid(input.signerName)) {
    return input.missingName ?? "Type the name of the person signing for the shop.";
  }
  if (input.storedFileId) return null;
  if (!input.signed) {
    return input.office ? "Ask office staff to sign above." : "Ask the supplier to sign on the paper above.";
  }
  switch (input.upload.phase) {
    case "idle":
    case "stored":
      return null;
    case "sending":
    case "processing":
      return "Wait for the signature to save.";
    case "failed":
      // A dropped connection leaves "Done" live: pressing it sends the same
      // signature again. Only a refusal the phone cannot fix stops the step.
      return input.upload.retryable
        ? null
        : "This signature cannot be stored, so the handoff cannot be recorded. Do not take the package — call Operations.";
  }
}

/** What the button says at each point. Same verb throughout. */
export function handoffActionLabel(input: { busy: boolean; signed: boolean }): string {
  if (input.busy) return "Recording the handoff…";
  return input.signed ? "Done — take the package" : "Sign above to continue";
}

/**
 * The sentence the supplier is agreeing to, with the numbers in it.
 *
 * Read by the person signing, not the rider: it names what was checked,
 * how many, when, and who is taking it — so the signature is over a claim
 * rather than a blank.
 */
export function attestationLine(input: {
  signerName: string;
  order: Pick<Order, "quantity" | "title">;
  /** The pieces counted, line by line; null on an API without counts. */
  counts?: RecordedCountLine[] | null;
  riderName: string | null;
  checkedAt: string | null;
  /** `rider_packs`: checked unpacked, then packed in front of the rider. */
  packedInFront?: boolean;
  nowMs?: number;
}): string {
  const who = signerNameValid(input.signerName) ? input.signerName.trim() : "The signer";
  const count = input.counts?.length
    ? countedPiecesPhrase(input.counts)
    : Number.isFinite(input.order.quantity) && input.order.quantity > 0
      ? `${input.order.quantity} ${input.order.quantity === 1 ? "piece" : "pieces"} of ${input.order.title}`
      : input.order.title;
  const when = formatCheckedAt(input.checkedAt, input.nowMs);
  const rider = input.riderName?.trim() ? `GRIDGO rider ${input.riderName.trim()}` : "the GRIDGO rider";
  if (input.packedInFront) {
    return `By signing, ${who} confirms that ${count} were counted and checked unpacked together at the counter, passed all six checks${when ? ` at ${when}` : ""}, were packed in front of ${rider}, and are handed to them.`;
  }
  return `By signing, ${who} confirms that ${count} were counted and checked together at the counter, passed all six checks${when ? ` at ${when}` : ""}, and are handed to ${rider}.`;
}

/** "3:24 PM" for today; "19 Sep, 3:24 PM" for any other day. */
export function formatCheckedAt(iso: string | null, nowMs: number = Date.now()): string | null {
  if (!iso) return null;
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return null;
  const time = at.toLocaleTimeString("en-PH", { hour: "numeric", minute: "2-digit" });
  const now = new Date(nowMs);
  const sameDay =
    at.getFullYear() === now.getFullYear() &&
    at.getMonth() === now.getMonth() &&
    at.getDate() === now.getDate();
  if (sameDay) return time;
  const date = at.toLocaleDateString("en-PH", { day: "numeric", month: "short" });
  return `${date}, ${time}`;
}
