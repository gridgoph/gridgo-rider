/**
 * Rider document onboarding (issue reports 3D146B7C, 0ABEEDCA, 9EA457FE).
 *
 * The contract is gridgo-api `docs/RIDER_ONBOARDING_API.md`. Sign-up is four
 * steps — About you, Your motorcycle, Start riding, Review and start. The
 * "Start riding" items (licence front and back, plate photo, payout QR) make
 * the rider a Starter rider at once, with up to five prepaid orders; the
 * "Unlock more orders" documents (OR/CR, motorcycle photo, resume) then go to
 * Operations, whose approval lifts the limit.
 *
 * Everything here is pure so the screens and the tests read one set of rules.
 * The server stays the judge: it rechecks every document, the licence expiry
 * and the consent when the rider sends, and this file only decides what the
 * rider is shown and when a button may be pressed.
 */

/**
 * Every document slot the app uploads. The licence front and back and the
 * plate photo are the "Start riding" group; OR/CR, the motorcycle photo and
 * the resume are "Unlock more orders" (issue reports 0ABEEDCA, 9EA457FE).
 */
export type RiderDocumentKind =
  | "drivers_license"
  | "drivers_license_back"
  | "plate_photo"
  | "or_cr"
  | "motorcycle_photo"
  | "resume";

/** The five slots a full review has always required (`riderVerification.requiredDocuments`). */
export const REQUIRED_DOCUMENT_KINDS: readonly RiderDocumentKind[] = [
  "drivers_license",
  "drivers_license_back",
  "or_cr",
  "motorcycle_photo",
  "resume",
];

/** Every slot, in the order the screens show them. */
export const ALL_DOCUMENT_KINDS: readonly RiderDocumentKind[] = [
  "drivers_license",
  "drivers_license_back",
  "plate_photo",
  "or_cr",
  "motorcycle_photo",
  "resume",
];

/** One current document as `GET /auth/me/rider` returns it. */
export type RiderDocument = {
  id: string;
  kind: string;
  fileId: string;
  expiresOn: string | null;
  description: string | null;
  reuploadReason: string | null;
  uploadedAt: string;
};

/** `riderVerification.status`. The last two mirror staff decisions. */
export type RiderVerificationStatus =
  | "intake"
  | "under_review"
  | "needs_reupload"
  | "approved"
  | "rejected"
  | "suspended";

export type RiderVerification = {
  status: RiderVerificationStatus;
  consentVersion: number;
  consentWording: string;
  consent: { acceptedAt: string; version: number; wording: string } | null;
  requiredDocuments: string[];
};

/**
 * `documentStatus` (gridgo-api `docs/RIDER_ONBOARDING_API.md`): one word for
 * where the rider stands, the same one Operations reads on the dashboard.
 */
export type DocumentStatus =
  | "needs_documents"
  | "starter"
  | "waiting_for_review"
  | "reupload_requested"
  | "approved"
  | "suspended"
  | "rejected";

/** What `missing` and `missingDocuments` name besides document slots. */
export type StartRidingItem = RiderDocumentKind | "plate_number" | "payout_qr";

/**
 * Starter progress. `active` is the started, pending enrolment; whether new
 * offers come is the identity's `capabilities.receiveDispatchOffers`.
 */
export type RiderStarter = {
  startedAt: string | null;
  active: boolean;
  jobsUsed: number;
  jobsLimit: number;
  /** Null once fully approved: no limit. */
  jobsRemaining: number | null;
  maxOrderTotalMinor: number;
  missing: string[];
};

export type PayoutHolder = "mine" | "family" | "other";

/** The rider's private payout QR record (`riderPayoutAccount`). */
export type RiderPayoutAccount = {
  accountName: string;
  holder: PayoutHolder;
  version: number;
  updatedAt: string;
  qr: { fileId: string } | null;
};

export type RiderCapabilities = {
  receiveDispatchOffers: boolean;
  acceptAssignments: boolean;
  startTracking: boolean;
};

export type RiderApplication = {
  approvalCase: {
    id: string;
    status: string;
    version: number;
    submittedAt: string | null;
    rejectionReason?: string | null;
    suspensionReason?: string | null;
  } | null;
  onboardingIncomplete: boolean;
  documents: RiderDocument[];
  riderVerification: RiderVerification | null;
  /** Null from an API older than Starter riders. */
  documentStatus: DocumentStatus | null;
  starter: RiderStarter | null;
  missingDocuments: string[];
  riderPayoutAccount: RiderPayoutAccount | null;
  capabilities: RiderCapabilities | null;
};

/* --------------------------------------------------------------------------
   Where the rider is
   -------------------------------------------------------------------------- */

/** True once the rider has tapped Start riding and the server recorded it. */
export function hasStarted(application: RiderApplication | null): boolean {
  return Boolean(application?.starter?.startedAt);
}

/**
 * The onboarding screen a signed-in rider belongs on, or null when the
 * onboarding has nothing to say (approved, refused, suspended, an account
 * from before document review, or a Starter rider — who works from the map
 * and reaches their documents from its banner).
 */
export type ApplyScreen = "documents" | "under_review" | "needs_reupload";

export function applyScreenFor(application: RiderApplication | null): ApplyScreen | null {
  if (hasStarted(application) && application?.approvalCase?.status === "pending") return null;
  const status = application?.riderVerification?.status;
  if (status === "intake") return "documents";
  if (status === "under_review") return "under_review";
  if (status === "needs_reupload") return "needs_reupload";
  return null;
}

/* --------------------------------------------------------------------------
   The two document groups
   -------------------------------------------------------------------------- */

export type DocumentCardId = "license" | "plate" | "payout" | "or_cr" | "motorcycle" | "resume";

export type DocumentCard = {
  id: DocumentCardId;
  title: string;
  /** How the footer names it: "add your resume to continue". */
  shortName: string;
  kinds: readonly RiderDocumentKind[];
};

export const LICENSE_CARD: DocumentCard = {
  id: "license",
  title: "Driver's license",
  shortName: "license",
  kinds: ["drivers_license", "drivers_license_back"],
};

export const PLATE_CARD: DocumentCard = {
  id: "plate",
  title: "Plate photo",
  shortName: "plate photo",
  kinds: ["plate_photo"],
};

/** "Unlock more orders": what Operations reviews before the limit goes. */
export const UNLOCK_CARDS: readonly DocumentCard[] = [
  { id: "or_cr", title: "OR/CR", shortName: "OR/CR", kinds: ["or_cr"] },
  { id: "motorcycle", title: "Motorcycle photo", shortName: "motorcycle photo", kinds: ["motorcycle_photo"] },
  { id: "resume", title: "Resume", shortName: "resume", kinds: ["resume"] },
];

/** The full-review bundle, as the released build counted it. */
export const DOCUMENT_CARDS: readonly DocumentCard[] = [LICENSE_CARD, ...UNLOCK_CARDS];

/** The current, usable document of one kind — one Operations has not sent back. */
export function currentDocument(
  documents: readonly RiderDocument[],
  kind: RiderDocumentKind,
): RiderDocument | null {
  return documents.find((document) => document.kind === kind && !document.reuploadReason) ?? null;
}

export function cardComplete(card: DocumentCard, documents: readonly RiderDocument[]): boolean {
  return card.kinds.every((kind) => currentDocument(documents, kind) !== null);
}

export function addedCount(documents: readonly RiderDocument[], cards: readonly DocumentCard[] = DOCUMENT_CARDS): number {
  return cards.filter((card) => cardComplete(card, documents)).length;
}

/** A payout QR GRIDGO holds: a ready file with an account name. */
export function payoutReady(account: RiderPayoutAccount | null | undefined): boolean {
  return Boolean(account?.qr?.fileId && account.accountName.trim());
}

/** The Start riding items still to add, in screen order. Plate number is on step 2. */
/** Licence front, licence back, plate photo, payout QR: each counted on its own. */
export const START_RIDING_TOTAL = 4;

export function startRidingMissing(
  documents: readonly RiderDocument[],
  payout: RiderPayoutAccount | null | undefined,
): StartRidingItem[] {
  const missing: StartRidingItem[] = [];
  if (!currentDocument(documents, "drivers_license")) missing.push("drivers_license");
  if (!currentDocument(documents, "drivers_license_back")) missing.push("drivers_license_back");
  if (!currentDocument(documents, "plate_photo")) missing.push("plate_photo");
  if (!payoutReady(payout)) missing.push("payout_qr");
  return missing;
}

/** The Unlock more orders documents still to add. */
export function unlockMissing(documents: readonly RiderDocument[]): RiderDocumentKind[] {
  return UNLOCK_CARDS.flatMap((card) => card.kinds).filter((kind) => !currentDocument(documents, kind));
}

const ITEM_NAMES: Record<StartRidingItem, string> = {
  drivers_license: "license front",
  drivers_license_back: "license back",
  plate_photo: "plate photo",
  plate_number: "plate number",
  payout_qr: "payout QR",
  or_cr: "OR/CR",
  motorcycle_photo: "motorcycle photo",
  resume: "resume",
};

/** "license back", "payout QR" — how a missing item is named in a sentence. */
export function itemName(item: string): string {
  return ITEM_NAMES[item as StartRidingItem] ?? "document";
}

/** "license front, plate photo and payout QR". */
export function listItems(items: readonly string[]): string {
  const names = items.map(itemName);
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/**
 * The line above Next on the Start riding step: "3 of 4 added · add your
 * payout QR to continue", or null once the group is complete.
 */
export function startRidingFooterNote(
  documents: readonly RiderDocument[],
  payout: RiderPayoutAccount | null | undefined,
): string | null {
  const missing = startRidingMissing(documents, payout);
  if (!missing.length) return null;
  const total = START_RIDING_TOTAL;
  const added = total - missing.length;
  const first = missing[0]!;
  const name = first === "drivers_license" || first === "drivers_license_back" ? "license photos" : itemName(first);
  return `${added} of ${total} added · add your ${name} to continue`;
}

/**
 * The line above Next on the released four-card step: "3 of 4 added · add
 * your resume to continue", or null once all four are in.
 */
export function documentsFooterNote(documents: readonly RiderDocument[]): string | null {
  const missing = DOCUMENT_CARDS.find((card) => !cardComplete(card, documents));
  if (!missing) return null;
  return `${addedCount(documents)} of ${DOCUMENT_CARDS.length} added · add your ${missing.shortName} to continue`;
}

/* --------------------------------------------------------------------------
   Re-upload
   -------------------------------------------------------------------------- */

export const DOCUMENT_TITLES: Record<RiderDocumentKind, string> = {
  drivers_license: "Driver's license (front)",
  drivers_license_back: "Driver's license (back)",
  plate_photo: "Plate photo",
  or_cr: "OR/CR",
  motorcycle_photo: "Motorcycle photo",
  resume: "Resume",
};

export function isRiderDocumentKind(kind: string): kind is RiderDocumentKind {
  return (ALL_DOCUMENT_KINDS as readonly string[]).includes(kind);
}

/** The documents Operations sent back, with their reasons, in screen order. */
export function reuploadRequests(documents: readonly RiderDocument[]): RiderDocument[] {
  return ALL_DOCUMENT_KINDS.flatMap((kind) =>
    documents.filter((document) => document.kind === kind && document.reuploadReason),
  );
}

/** "One document needs a new photo" / "2 documents need a new photo". */
export function reuploadTitle(count: number): string {
  if (count <= 1) return "One document needs a new photo";
  return `${count} documents need a new photo`;
}

/**
 * Kinds replaced since Operations asked. The asked-for row keeps its reason
 * only until the replacement lands, so a kind asked for (remembered on the
 * phone) that now has a clean current document has been done.
 */
export function replacedKinds(
  requested: readonly string[],
  documents: readonly RiderDocument[],
): RiderDocumentKind[] {
  return requested.filter(isRiderDocumentKind).filter((kind) => currentDocument(documents, kind) !== null);
}

/** The "OK" list under the re-upload card: every card nothing was asked of. */
export function okCards(
  documents: readonly RiderDocument[],
  asked: readonly string[],
): DocumentCard[] {
  return [LICENSE_CARD, PLATE_CARD, ...UNLOCK_CARDS].filter(
    (card) => card.kinds.every((kind) => !asked.includes(kind)) && cardComplete(card, documents),
  );
}

/* --------------------------------------------------------------------------
   Licence expiry
   -------------------------------------------------------------------------- */

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function isoDate(year: number, month: number, day: number): string | null {
  if (!Number.isInteger(year) || year < 1900 || year > 2200) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    return null;
  }
  return date.toISOString().slice(0, 10);
}

/**
 * What the rider typed → `YYYY-MM-DD`, or null when it is not a real date.
 *
 * The screen shows "Mar 14, 2030", so that is the first shape read; a licence
 * printed as 2030-03-14 or 03/14/2030 is accepted too, because a rider copies
 * what the card says.
 */
export function parseLicenseExpiry(text: string): string | null {
  const value = text.trim().replace(/\s+/g, " ");
  if (!value) return null;
  let match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(value);
  if (match) return isoDate(Number(match[1]), Number(match[2]), Number(match[3]));
  match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value);
  if (match) return isoDate(Number(match[3]), Number(match[1]), Number(match[2]));
  match = /^([A-Za-z]{3,9})\.? (\d{1,2}),? (\d{4})$/.exec(value);
  if (match) {
    const month = MONTHS.findIndex((name) => match![1]!.toLowerCase().startsWith(name.toLowerCase()));
    if (month < 0) return null;
    return isoDate(Number(match[3]), month + 1, Number(match[2]));
  }
  return null;
}

/** `2030-03-14` → "Mar 14, 2030". */
export function formatLicenseExpiry(iso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return iso;
  return `${MONTHS[Number(match[2]) - 1]} ${Number(match[3])}, ${match[1]}`;
}

/** Today's date in Manila, the day the API judges an expiry against. */
export function manilaToday(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  return parts.slice(0, 10);
}

/** Null when the expiry is fine; otherwise what to tell the rider. */
export function licenseExpiryProblem(text: string, now: Date = new Date()): string | null {
  if (!text.trim()) return "Enter the expiry date on your license.";
  const iso = parseLicenseExpiry(text);
  if (!iso) return "Enter the date like Mar 14, 2030.";
  if (iso <= manilaToday(now)) return "This license has expired. Renew it before you apply.";
  return null;
}

/* --------------------------------------------------------------------------
   Times and the welcome perk
   -------------------------------------------------------------------------- */

/** "Today, 6:42 PM", or "Nov 27, 6:42 PM" on another day (Manila time). */
export function sentAtLabel(iso: string, now: Date = new Date()): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "";
  const time = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Manila",
    hour: "numeric",
    minute: "2-digit",
  }).format(at);
  if (manilaToday(at) === manilaToday(now)) return `Today, ${time}`;
  const day = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Manila",
    month: "short",
    day: "numeric",
  }).format(at);
  return `${day}, ${time}`;
}

/** `GET /me/rider-commission-free` (gridgo-api `docs/RIDER_COMMISSION_FREE_API.md`). */
export type CommissionFree = {
  enabled: boolean;
  state: "before_first_delivery" | "active" | "ended";
  commissionFreeStartDate: string | null;
  commissionFreeEndDate: string | null;
  totalDays: number;
  day: number;
  /** 10000 while the period runs; otherwise the configured normal rate. */
  riderCommissionBps?: number;
};

/**
 * The welcome perk is only spoken of while the API says it is on and not yet
 * used up. It is off in production until a Super Admin turns it on, and an app
 * that promised it anyway would be promising money GRIDGO is not giving.
 */
export function showsWelcomePerk(perk: CommissionFree | null): boolean {
  return Boolean(perk?.enabled) && perk?.state !== "ended";
}

function shortDate(iso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!match) return iso;
  return `${MONTHS[Number(match[2]) - 1]} ${Number(match[3])}`;
}

function addDays(iso: string, days: number): string {
  const [year, month, day] = iso.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

/**
 * The Approved card's example line: "First delivery Nov 27 → free until Dec 4,
 * 11:59 PM". The days run from the first delivery, so the example uses today
 * as that delivery; a period already running shows its real dates instead.
 * The last day is the seventh, counted with the first (the API's own rule).
 */
export function perkExampleLine(perk: CommissionFree, now: Date = new Date()): string {
  const days = perk.totalDays > 0 ? perk.totalDays : 7;
  const start = perk.state === "active" && perk.commissionFreeStartDate
    ? perk.commissionFreeStartDate
    : manilaToday(now);
  const end = addDays(start, days);
  return `First delivery ${shortDate(start)} → free until ${shortDate(end)}, 11:59 PM`;
}

/** One send keeps one key, so a retry after a lost reply is not a second send. */
export function submitIdempotencyKey(): string {
  return `rider-send-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

/** The first name, for "You're approved, Juan!". */
export function firstName(name: string | null | undefined): string {
  return name?.trim().split(/\s+/)[0] ?? "";
}
