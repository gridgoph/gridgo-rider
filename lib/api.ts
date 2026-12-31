import { assertLiveGeneration, liveGeneration } from "@/lib/live";
import Constants from "expo-constants";
import { File as LocalFile, UploadType } from "expo-file-system";
import { Platform } from "react-native";

import { shouldInvalidateSessionOnStatus } from "@/lib/authGate";
import { appHeaders } from "@/lib/appIdentity";
import { isUpdateRequiredRefusal } from "@/lib/minimumBuild";
import type { DevicePlatform, PushTokenProvider } from "@/lib/push";
import type { InstallChannel } from "@/lib/buildDistribution";
import type { DeliveryChatMessage, DeliveryChatSummary } from "@/lib/deliveryChat";
import type { PickupChatMessage, PickupChatSummary } from "@/lib/pickupChat";
import { parseOrderCall, parseOrderCalls, type CallPair, type OrderCall } from "@/lib/orderCalls";
import { riderRefusal, type RiderRefusal } from "@/lib/riderRefusals";
import { PASSWORD_RULE } from "@/lib/signup";
import type { AcknowledgementReceipt } from "@/lib/acknowledgementReceipt";
import type { HandoffReminderFields } from "@/lib/handoffReminder";
import { parseGroupBackup, type GroupBackup } from "@/lib/groupOrder";
import type { CommissionFree, PayoutHolder, RiderApplication, RiderPayoutAccount } from "@/lib/riderOnboarding";
import { traceStartup } from "@/lib/startupTrace";

/**
 * GRIDGO demo API client.
 *
 * Points at the local `gridgo-api` server. Replace this module's base URL and
 * auth storage later when Clerk / Supabase land — keep call sites stable.
 */

export type Role = "client" | "supplier" | "rider" | "ops_admin" | "super_admin";

/**
 * Where an account stands with Operations.
 *
 * Riders apply themselves, so a newly created account can sign in while still
 * being unable to take any work at all. That gap is a state the app has to
 * show honestly, not a loading spinner.
 */
export type VerificationStatus =
  | "unverified"
  | "pending"
  | "approved"
  | "suspended"
  | "rejected";

export type RiderProfile = {
  vehicleType: string;
  vehiclePlate: string;
  licenseNumber: string;
};

export type User = {
  /** Optional on authenticated /auth/me only. Never restore from storage. */
  designPreview?: { enabled: boolean; minimumBuilds?: { android: number; ios: number } };
  id: string;
  email: string;
  name: string;
  role: Role;
  accountStatus?: "active" | "suspended" | "removed";
  accountStatusReason?: string | null;
  accountStatusAt?: string | null;
  phone?: string;
  verificationStatus?: VerificationStatus;
  /** Operations' own words on the decision. Shown as-is when present. */
  verificationNote?: string;
  riderProfile?: RiderProfile;
};

/** Structured stop with coordinates from the API — never geocode at runtime. */
export type OrderStop = {
  lat: number;
  lng: number;
  label: string;
  /**
   * Home-printer pickups only (gridgo-api `docs/HOME_PRINTERS_API.md`). An
   * offer, a finished job, or anyone but the assigned rider gets the area
   * alone — `{ barangay }`, with no `lat`/`lng`/`label` at runtime, which is
   * why every read goes through `stopLatLng`. Only the assigned rider on an
   * active job gets the exact pin, with the private details below.
   */
  barangay?: string;
  landmark?: string;
  propertyType?: HomePropertyType;
};

/** What kind of home a home printer prints from. Never shown to clients. */
export type HomePropertyType = "house" | "boarding_house";

/** The six checks, in the order the rider works through them. */
export type PickupCheckCode =
  | "quantity_match"
  | "specification_match"
  | "visible_defects"
  | "packaging_integrity"
  | "documentation"
  | "supplier_sign_off";

export type PickupCheckResult = { code: PickupCheckCode; passed: boolean };

export type PickupChecklistStatus =
  | "not_started"
  | "passed"
  | "failed_escalated"
  | "escalation_resolved"
  | "legacy_passed"
  /**
   * Six passes on the unpacked items, on a `rider_packs` handover. Nothing
   * has moved: the shop packs next, the rider photographs it, then the shop
   * signs (`POST /dispatch/:id/pickup-confirm`).
   */
  | "inspected";

/**
 * The supplier's signature over the six passed checks, drawn on the rider's
 * phone at the counter. Recorded by the server in the same step that moves
 * the package, so it exists only on a checklist that passed.
 */
export type HandoffSignatureRecord = {
  fileId: string;
  signerName: string;
  signedAt: string;
  riderId: string;
  /** Digest of the six answers the signature attests. */
  checklistHash: string;
};

/**
 * One line to count at the counter, as the server projects it from the
 * order's snapshot. `expectedQuantity` is already in pieces — a line sold in
 * packs is multiplied out — so the app never derives it from pricing fields.
 * `lineItemId` is null only on an order older than line items.
 */
export type PickupCountItem = {
  lineItemId: string | null;
  itemName: string;
  expectedQuantity: number;
};

/** One line as counted, as the checklist request names it. */
export type PickupCountInput = { lineItemId: string | null; countedQuantity: number };

/** One line as the server recorded it, expected beside counted. */
export type PickupCountRecord = PickupCountInput & { expectedQuantity: number };

export type PickupChecklistRecord = {
  status: PickupChecklistStatus;
  checks: PickupCheckResult[];
  /** Absent on checklists recorded before counting existed — "not recorded", never zero. */
  counts?: PickupCountRecord[];
  evidenceFileIds: string[];
  failureNote: string | null;
  completedAt: string | null;
  completedBy: string | null;
  escalationId: string | null;
  /** The trained line the rider says at sign-off. The server owns the words. */
  signOffPrompt: string | null;
  /** Absent on checklists recorded before signing existed; null when escalated. */
  handoffSignature?: HandoffSignatureRecord | null;
  /**
   * The unpacked inspection this record is, or was confirmed from, on a
   * `rider_packs` handover. A repeat inspection gets a new id, and the packed
   * photo and signature taken for an older one no longer count.
   */
  inspectionId?: string | null;
  /** When the unpacked inspection passed, once custody has moved. */
  inspectedAt?: string | null;
};

/**
 * Which shop-to-rider handover this job runs (gridgo-api `docs/SHOP_HANDOVER_API.md`).
 *
 * `rider_packs`: the rider checks the items unpacked, the shop packs them in
 * front of the rider, the rider photographs the packed job, and the shop signs.
 * `legacy`: the shop packed before the rider arrived; checks and signature go
 * in one request. The server decides; the app never guesses from dates.
 */
export type HandoverFlow = "rider_packs" | "legacy";

/** The shop-to-rider evidence the assigned rider can read. Ids and times only. */
export type ShopHandover = {
  /** "The shop had packed it before the check", one per rider assignment. */
  arrivedPacked?: { at: string; riderId: string; supplierId: string | null; assignedAt: string | null }[];
  /** Packed photos the rider attached, each bound to the inspection it followed. */
  packingPhotos?: { at: string; by: string; fileId: string; inspectionId: string }[];
};

/** Who is at the shop counter, from the shop's profile. Prefills the signer. */
export type SupplierContact = {
  shopName: string | null;
  /** Absent for a home printer: the API never gives the rider a personal name. */
  contactName?: string | null;
  /** `"home"` for a home printer; then `shopName` is only the barangay. */
  printerType?: "home" | null;
  barangay?: string | null;
};

/**
 * One installment of the client's digital payment.
 *
 * The rider is shown the *status* and never the amount: what the client paid is
 * not the rider's business now that no money changes hands at the door.
 */
export type PaymentInstallmentStatus =
  | "not_submitted"
  | "pending_confirmation"
  | "not_required"
  | "confirmed"
  | "legacy_confirmed";

export type PaymentInstallment = {
  amountMinor: number;
  method: string;
  status: PaymentInstallmentStatus;
  submittedAt: string | null;
  confirmedAt: string | null;
  confirmationSource: string | null;
};

export type PayoutMilestoneCode = "printing" | "packaging_qc" | "delivered" | "retention";

export type PayoutMilestone = {
  code: PayoutMilestoneCode;
  sharePercent: number;
  status: "pending_pof" | "pof_attached" | "released";
  pofFileIds: string[];
};

export type ProductionItem = {
  id: string;
  itemName: string;
  quantity: number;
  pricingUnit: string | null;
  packageQty: number | null;
  measurement: { pages?: number; widthMilli?: number; heightMilli?: number; lengthMilli?: number; unit?: string | null } | null;
  structuredSpec: Record<string, unknown>;
  options: { groupName: string; label: string }[];
  artworkFileId: string | null;
  mockupFileId: string | null;
  /**
   * `true` only for a line with a valid confirmed trial product. Older servers omit
   * it, which means the same as `false`. Never infer it from `pricingUnit`
   * (gridgo-api `docs/PREVIEW_PRODUCTS_API.md`).
   */
  confirmedProduct?: boolean;
};

export type DropoffConfirmation =
  | { status: "pending"; requestedAt: string }
  | { status: "confirmed"; requestedAt: string; answeredAt: string; point: OrderStop }
  | { status: "needs_review"; requestedAt: string; answeredAt: string };

/**
 * The client's answer to "Will you be at this pin?" (gridgo-api
 * `docs/DELIVERY_PIN_API.md`), as the rider is allowed to see it: the final
 * pin only — never the original or a proposed one, never money or proofs — and
 * the receiver's name, never a phone number. Read it through
 * `deliveryPinView` in `lib/deliveryPin.ts`.
 */
export type DeliveryPin = {
  version: number;
  /** Presence confirmation window. Cash orders separately disallow pin writes. */
  canConfirm?: boolean;
  /** `pending` is an unanswered prompt; the pin still stands as given. */
  status: "pending" | "confirmed";
  requestedAt: string;
  confirmedAt: string | null;
  point: OrderStop;
  notes: string;
  /** Empty means the client receives it themselves. */
  receiverName: string;
  /** The client used their one change before dispatch; `point` is the result. */
  changeUsed: boolean;
};

export type Order = {
  id: string;
  clientId: string;
  supplierId: string | null;
  riderId: string | null;
  state: string;
  productId: string;
  title: string;
  quantity: number;
  size: string;
  material: string;
  finish?: string;
  deadline: string | null;
  /**
   * Set only when the client split this shop's products into separate
   * deliveries (gridgo-api `docs/SHOP_DELIVERIES_API.md`): this order is
   * delivery `deliveryNumber` of `shopDeliveryCount` from the same shop.
   * Absent on an ordinary single delivery.
   */
  deliveryNumber?: number;
  shopDeliveryCount?: number;
  address: string;
  zone: string;
  /**
   * The gross delivery fee the client pays, banded by distance. With
   * `riderPayoutMinor` below, these are the only money in this type the rider
   * app puts on screen — the client's subtotal and total are visible to this
   * role but say nothing a rider can act on, and showing them was only ever
   * there to support cash collection. Read what the rider earns through
   * `riderPay` in `lib/riderPay.ts`, never from this field directly. The one
   * other place client money appears is the acknowledgement receipt at the
   * door, which has its own route (`lib/acknowledgementReceipt.ts`).
   */
  deliveryFeeMinor: number;
  /**
   * Rider delivery split (gridgo-api `#rider-delivery-split`), snapshotted on
   * the order. Optional: an API without the split omits all three, and the
   * whole fee is then the rider's.
   */
  riderCommissionBps?: number | null;
  riderPayoutMinor?: number | null;
  /**
   * A review (test) order. Its delivery never earns the commission-free
   * uplift (gridgo-api `docs/RIDER_COMMISSION_FREE_API.md`).
   */
  reviewData?: boolean;
  /** GRIDGO's share. Typed for completeness; never rendered. */
  platformDeliveryShareMinor?: number | null;
  /** Straight-line metres the fee band was derived from. */
  deliveryDistanceMeters?: number | null;
  /**
   * The delivery fee after a delivery-pin change moved it; `deliveryFeeMinor`
   * stays the checkout's original. Absent when the order has no pin record.
   */
  effectiveDeliveryFeeMinor?: number | null;
  subtotalMinor: number;
  totalMinor: number;
  downpaymentMinor: number;
  balanceMinor: number;
  paymentMethod: string | null;
  paymentStatus: string;
  payments?: {
    initial?: PaymentInstallment;
    final_online?: PaymentInstallment;
    downpayment?: PaymentInstallment;
    balance?: PaymentInstallment;
  } | null;
  payoutMilestones?: PayoutMilestone[];
  payoutHold?: boolean;
  pickupChecklist?: PickupChecklistRecord | null;
  /**
   * What to count at the counter. Absent from an API older than counting;
   * `null` when the order's snapshot has no usable quantity, which the server
   * refuses to check against (`409 pickup_count_unavailable`).
   */
  pickupCountItems?: PickupCountItem[] | null;
  supplierContact?: SupplierContact | null;
  deliveryEvidence?: {
    fileId: string;
    evidenceType: "photo" | "signature";
    riderId: string;
    recordedAt: string;
  } | null;
  issueWindowOpenedAt?: string | null;
  issueWindowExpiresAt?: string | null;
  /**
   * Messages with the client: `open` while this rider has the job,
   * `read_only` for a day after delivery, absent otherwise. Read it through
   * `deliveryChatOf` (`lib/deliveryChat.ts`).
   */
  deliveryChat?: DeliveryChatSummary | null;
  /**
   * Messages with the shop: `open` from the rider's acceptance until the job
   * is finished, `read_only` for a day after, absent otherwise, with this
   * rider's unread count. Read it through `pickupChatOf` (`lib/pickupChat.ts`).
   */
  pickupChat?: PickupChatSummary | null;
  /**
   * The client's promise date. Never shown in this app — see `readyBy`.
   */
  promisedDate: string | null;
  /**
   * When the shop will have the job ready: its own deadline, not the client's
   * padded promise. Read it through `pickupReadyLabel` (`lib/pickupReady.ts`).
   * Absent from an API that does not project it.
   */
  readyBy?: string | null;
  artworkName: string | null;
  artworkFileIds?: string[];
  mockupFileIds?: string[];
  productionItems?: ProductionItem[];
  createdAt: string;
  updatedAt: string;
  cancelledAt?: string | null;
  cancellationReason?: string | null;
  // Rider progress omits actors; keep compatibility with older API history.
  timeline: { at: string; state: string; by?: string | null; note: string }[];
  /** Supplier pickup stop with lat/lng from the API. */
  pickup?: OrderStop | null;
  /** Client drop-off stop with lat/lng from the API. */
  dropoff?: OrderStop | null;
  dropoffConfirmation?: DropoffConfirmation | null;
  /** Absent on older orders and on an API older than report 6C8DE953. */
  deliveryPin?: DeliveryPin | null;
  /**
   * How the client receives the job. `"pickup"` means the rider's second
   * stop is GRIDGO Office, not a client door.
   */
  fulfillmentMode?: "delivery" | "pickup" | null;
  /** Absent on an API older than report 6C695C15: read as `legacy`. */
  handoverFlow?: HandoverFlow | null;
  shopHandover?: ShopHandover | null;
  /** When this rider was assigned; arrived-packed marks are one per assignment. */
  riderAssignedAt?: string | null;
  /**
   * Door deliveries only, for this assignment. `arrived` is `completed` once
   * the rider has recorded arrival (`recordArrival`), which is what opens the
   * acknowledgement receipt. Absent on pickup jobs and older APIs.
   */
  deliveryMilestones?: DeliveryMilestone[];
  /**
   * GRIDGO moved the job past a shop step without its usual evidence. Every
   * app shows "Forced by GRIDGO"; the reason is in `forcedSteps`.
   */
  forcedByGridgo?: boolean;
  forcedSteps?: { at: string; from: string; to: string; reasonCode: string; note: string }[];
  /**
   * This rider's exclusive, timed reservation on a `ready_for_dispatch` job
   * (gridgo-api `docs/RIDER_MAP_HOME_API.md`). Only the recipient sees it.
   * Absent on an API older than exclusive offers. Read through
   * `lib/dispatchOffer.ts`.
   */
  dispatchOffer?: DispatchOffer | null;
  /** What the rider will carry, on the offers read only. */
  cargoSummary?: CargoSummary | null;
  /**
   * Stored shop-to-destination distance, on the offers read only. The API has
   * no routing provider, so `durationSeconds` is always null.
   */
  travelEstimate?: TravelEstimate | null;
  /**
   * Present only on a cash-on-delivery order (gridgo-api
   * `docs/CASH_ON_DELIVERY_API.md`). `version` is the cash progress version
   * every cash POST must send back as `expectedVersion`.
   */
  cash?: OrderCash | null;
  /** Paid office-to-client leg. The original sale and its cash figures stay on the order. */
  activeTrip?: {
    kind: "redelivery";
    id: string;
    pickup: OrderStop;
    dropoff: OrderStop;
    deliveryFeeMinor: number;
    riderPayoutMinor: number;
    riderCommissionBps: number;
  } | null;
  /**
   * The four cash figures, snapshotted by the server, for the offered or
   * assigned rider only. Never computed here — see `lib/cash.ts`.
   */
  cashAmounts?: CashAmounts | null;
  /** An open cash claim Operations raised after the shop was paid. */
  cashIncident?: { status: string; amountMinor?: number; remainingMinor?: number } | null;
  /**
   * Present only on a group order (gridgo-api `docs/GROUP_EXPRESS_API.md`):
   * one job that the host receives for everyone. Read through
   * `lib/groupOrder.ts`; absent on every ordinary job.
   */
  groupOrder?: { id: string; memberCount: number; hostName: string } | null;
  /**
   * `"home"` when the job is printed at a home printer (gridgo-api
   * `docs/HOME_PRINTERS_API.md`): a private home, never a shop. Absent on a
   * shop job and on an older API. Read through `lib/homePrinter.ts`.
   */
  printerType?: "home" | null;
  /** The home printer's barangay — the only place the rider has before accepting. */
  barangay?: string | null;
};

export type CashStatus =
  | "due"
  | "collected"
  | "online_repayment_required"
  | "no_show_repaid"
  | "work_stopped"
  | "cancelled";

export type OrderCash = {
  method: "cash";
  version: number;
  status: CashStatus;
  noShowWaitSeconds: number;
};

/** PHP centavos, exactly as the server snapshotted them. */
export type CashAmounts = {
  /** The exact cash the rider pays the shop at the counter. */
  shopMinor: number;
  /** The exact cash the rider collects from the client at the door. */
  collectMinor: number;
  /** GRIDGO's share, taken from the rider's wallet when the cash is collected. */
  gridgoMinor: number;
  /** What the rider keeps. */
  riderMinor: number;
  voucherMinor?: number;
  productionDeductionMinor?: number;
  gridgoFeeShareMinor?: number;
};

/** `GET /orders/:id/cash` as the assigned rider reads it. */
export type OrderCashDetail = {
  version: number;
  status: string;
  amountDueMinor: number;
  shopPaidAt: string | null;
  collectedAt: string | null;
  noShowApprovedAt: string | null;
  repaymentConfirmedAt: string | null;
  amounts?: CashAmounts;
  /**
   * The no-show wait and report as the server holds them. Not in the rider
   * projection of gridgo-api dev 140e418; when present they are the truth
   * (`noShowFromServer`), and both read null again after Operations rejects
   * a report.
   */
  noShowStartedAt?: string | null;
  noShowReportedAt?: string | null;
};

export type DispatchOffer = {
  id?: string;
  status: "offered" | "accepted" | "declined" | "expired" | "withdrawn" | "waiting" | "exhausted";
  riderId?: string;
  offeredAt?: string;
  timeoutSeconds?: number;
  expiresAt?: string;
  respondedAt?: string;
};

export type CargoSummary = {
  lines: { lineItemId: string; description: string | null; quantity: number | null; packageQty?: number | null }[];
  totalQuantity: number | null;
};

export type TravelEstimate = {
  distanceMeters: number | null;
  durationSeconds: number | null;
  source: string;
  /** A home printer's distance, rounded up to 500 m by the server. */
  distanceApproximate?: boolean;
};

export type DeliveryMilestone = {
  code: "rider_assigned" | "heading_to_shop" | "at_shop" | "picked_up" | "on_the_way" | "arrived";
  label: string;
  status: "pending" | "completed" | "passed";
  at: string | null;
};

export type StoredFile = {
  fileId: string;
  /** `verification_document` is provisional — see the note above `logout`. */
  purpose:
    | "artwork"
    | "mockup"
    | "fulfilment_proof"
    | "delivery_photo"
    | "delivery_package_photo"
    | "packing_photo"
    | "handoff_signature"
    | "acknowledgement_signature"
    | "service_image"
    | "verification_document"
    /** A sample photo on one of the shop's own listings. Provisional. */
    | "catalog_item_photo";
  originalFilename: string;
  declaredContentType: string;
  detectedContentType: string;
  size: number;
  ownerId: string;
  state: "pending_upload" | "ready" | "delete_pending" | "deleted";
  createdAt: string;
  readyAt: string | null;
  /** Rider responses omit the internal reference field. */
  references: { type: string; id: string; field?: string }[];
};

/** A short-lived capability, never file identity. Do not persist or rewrite. */
export type DownloadUrl = {
  fileId: string;
  url: string;
  expiresAt: string;
  expiresInSeconds: number;
};

export type Notification = {
  id: string;
  userId: string;
  title: string;
  body: string;
  /** Broadcast picture. Public HTTPS link or `/public/announcement-images/<fileId>`. */
  imageUrl?: string | null;
  read: boolean;
  at: string;
  /** Internal kind. Never rendered — it decides nothing the rider reads. */
  type?: string;
  /** Present when the alert is about one job, which most rider alerts are. */
  orderId?: string;
  /** The support conversation a `support_message` is about. Never in push data. */
  threadId?: string | null;
  /** A release notice's install channel and store (`lib/releasePush.ts`). */
  releaseChannel?: string;
  storeTarget?: string;
};

/**
 * A phone registered to receive push.
 *
 * The raw token is never returned by any route: `tokenTail` is its last eight
 * characters, which is enough to recognise a registration in a support
 * conversation and not enough to send to it.
 */
export type Device = {
  id: string;
  userId: string;
  platform: DevicePlatform;
  tokenTail: string;
  createdAt: string;
  updatedAt: string;
};

let tokenMemory: string | null = null;
/**
 * `skipCache` asks Clerk to mint a new JWT rather than answer from its cache.
 * Only {@link request} sets it, and only after a `401` on a token it had
 * already sent — every other read stays on the cheap path.
 */
type TokenProvider = (options?: { skipCache?: boolean }) => Promise<string | null>;
let tokenProvider: TokenProvider | null = null;

/** Fired when a request proves the bearer is invalid (401, not login). */
let unauthorizedHandler: (() => void) | null = null;

/**
 * Register a single handler for expired/invalid-token responses.
 * Returns an unsubscribe function. Session store wires this to clearSession.
 */
export function setUnauthorizedHandler(handler: (() => void) | null): () => void {
  unauthorizedHandler = handler;
  return () => {
    if (unauthorizedHandler === handler) unauthorizedHandler = null;
  };
}

/** Drop the bearer a confirmed 401 proved dead and run the unauthorized handler. */
export function endExpiredSession(): void {
  tokenMemory = null;
  unauthorizedHandler?.();
}

const DEFAULT_API_PORT = "8787";

/** Inputs for pure base-URL resolution (unit-tested). */
export type ResolveApiBaseInput = {
  /** Explicit override from EXPO_PUBLIC_API_URL. */
  envUrl?: string | null;
  /** EXPO_PUBLIC_API_PORT, default 8787 when unset. */
  envPort?: string | null;
  /**
   * Host:port (or host) of the Expo dev server, e.g. "192.168.1.12:8081".
   * Hostname only is used; the packager port is dropped.
   */
  devHostUri?: string | null;
  /** Platform.OS value. */
  platformOS: string;
  /**
   * `false` only for an Android emulator. Loopback then becomes `10.0.2.2`.
   * A physical phone (or unknown) keeps IPv4 loopback so USB reverse of
   * `:8787` works on any Wi-Fi without baking a LAN address into the app.
   */
  isDevice?: boolean;
  /**
   * Expo-web page hostname. `rider.localhost` must call the API on that same
   * host — `127.0.0.1` is a different site and Chromium blocks the fetch.
   */
  pageHostname?: string | null;
};

/**
 * Resolve the demo API base URL.
 *
 * Precedence:
 * 1. Explicit EXPO_PUBLIC_API_URL (trailing slash stripped)
 * 2. On web, the page hostname + apiPort (Clerk isolation hosts)
 * 3. Hostname from the Expo dev server + apiPort
 * 4. Android loopback: emulator → 10.0.2.2; USB phone → 127.0.0.1
 * 5. http://127.0.0.1:apiPort
 */
export function resolveApiBase({
  envUrl,
  envPort,
  devHostUri,
  platformOS,
  isDevice,
  pageHostname,
}: ResolveApiBaseInput): string {
  const trimmed = envUrl?.trim().replace(/\/$/, "");
  if (trimmed) return trimmed;

  const apiPort = (envPort?.trim() || DEFAULT_API_PORT).replace(/^:/, "");
  const pageHost = pageHostname?.trim();
  if (platformOS === "web" && pageHost) {
    const host =
      pageHost.startsWith("[") || !pageHost.includes(":") ? pageHost : `[${pageHost}]`;
    return `http://${host}:${apiPort}`;
  }
  const hostname = hostnameFromDevHostUri(devHostUri);

  if (hostname) {
    const loopback = hostname === "localhost" || hostname === "127.0.0.1";
    if (loopback && platformOS === "android") {
      if (isDevice === false) {
        return `http://10.0.2.2:${apiPort}`;
      }
      // `localhost` can resolve to IPv6 ::1; adb reverse only tunnels IPv4.
      return `http://127.0.0.1:${apiPort}`;
    }
    return `http://${hostname}:${apiPort}`;
  }

  return `http://127.0.0.1:${apiPort}`;
}

/** Pull a hostname from `host:port`, URL-like strings, or bare host. */
export function hostnameFromDevHostUri(hostUri: string | null | undefined): string | null {
  if (!hostUri) return null;
  const raw = hostUri.trim();
  if (!raw) return null;

  // Accept full URLs (linkingUri) as well as bare host:port.
  const candidate = raw.includes("://") ? raw : `http://${raw}`;
  try {
    const { hostname } = new URL(candidate);
    return hostname || null;
  } catch {
    // Last resort: strip path/query and port by hand.
    const withoutPath = raw.split("/")[0]?.split("?")[0] ?? "";
    const host = withoutPath.includes("]")
      ? withoutPath // IPv6 [addr]:port — leave as-is if URL failed
      : withoutPath.replace(/:\d+$/, "");
    return host || null;
  }
}

/**
 * Best-effort Expo dev-server host across Expo Go, dev clients, and classic
 * manifests. Prefer expoConfig.hostUri; fall back to other populated fields.
 */
export function getExpoDevHostUri(): string | null {
  const expoConfig = Constants.expoConfig as { hostUri?: string } | null;
  if (expoConfig?.hostUri) return expoConfig.hostUri;

  const expoGo = Constants.expoGoConfig as { debuggerHost?: string } | null;
  if (expoGo?.debuggerHost) return expoGo.debuggerHost;

  const classic = Constants.manifest as { debuggerHost?: string; hostUri?: string } | null;
  if (classic?.debuggerHost) return classic.debuggerHost;
  if (classic?.hostUri) return classic.hostUri;

  const platformHost = Constants.platform?.hostUri;
  if (platformHost) return platformHost;

  // linkingUri is often exp://192.168.x.x:8081 — usable as a last resort.
  const linking = Constants.linkingUri;
  if (linking && !linking.startsWith("exp://127.") && linking.includes("://")) {
    return linking;
  }

  return null;
}

export function getApiBase(): string {
  const pageHostname =
    Platform.OS === "web" && typeof window !== "undefined"
      ? window.location.hostname?.trim() || null
      : null;
  return resolveApiBase({
    envUrl: process.env.EXPO_PUBLIC_API_URL,
    envPort: process.env.EXPO_PUBLIC_API_PORT,
    devHostUri: getExpoDevHostUri(),
    platformOS: Platform.OS,
    isDevice: Constants.isDevice,
    pageHostname,
  });
}

/** In-app picture URL. Hosted broadcast paths resolve against this app's API. */
export function notificationImageUrl(imageUrl?: string | null): string | null {
  const value = typeof imageUrl === "string" ? imageUrl.trim() : "";
  if (!value) return null;
  if (value.startsWith("/")) return `${getApiBase().replace(/\/$/, "")}${value}`;
  return value;
}

export function setToken(token: string | null): void {
  tokenMemory = token;
}

/** Install Clerk's fresh-token reader without changing any domain call site. */
export function setTokenProvider(provider: TokenProvider | null): () => void {
  tokenProvider = provider;
  return () => {
    if (tokenProvider === provider) tokenProvider = null;
  };
}

export function getToken(): string | null {
  return tokenMemory;
}

/**
 * The bearer every authenticated call must send.
 *
 * Clerk never writes {@link getToken}'s memory. It installs a provider that
 * mints a fresh JWT. JSON `request()` already waits on that provider; file
 * uploads used to read memory and went out with no Authorization, which the
 * Android stack then reported as a dead connection.
 */
export async function resolveBearer(options?: { skipCache?: boolean }): Promise<string | null> {
  const provider = tokenProvider;
  if (!provider) return tokenMemory;
  const token = await provider(options);
  // A superseded identity must never fall back to a previous legacy bearer.
  if (provider !== tokenProvider) return null;
  return token?.trim() || null;
}

let bearerRefresh: { provider: TokenProvider; promise: Promise<string | null> } | null = null;

/**
 * Ask Clerk for a newly minted bearer, never throwing. Requests refused in the
 * same moment — Alerts, the trip and `/auth/me` all poll together — share one
 * mint rather than each spending a Clerk round trip.
 */
function refreshBearer(provider: TokenProvider): Promise<string | null> {
  if (bearerRefresh?.provider === provider) return bearerRefresh.promise;
  const promise = resolveBearer({ skipCache: true })
    .catch(() => null)
    .finally(() => {
      if (bearerRefresh?.promise === promise) bearerRefresh = null;
    });
  bearerRefresh = { provider, promise };
  return promise;
}

/**
 * Whether this phone currently has a GRIDGO bearer — a stored demo token *or*
 * a live Clerk session that can mint one.
 *
 * Push registration used to look at {@link getToken} only. Clerk never writes
 * that memory: it installs a provider, so a signed-in rider looked unsigned-in
 * and the phone registered unclaimed (or failed the unclaimed shape check).
 * A Rider broadcast then had nobody to interrupt.
 */
export async function sessionBearerPresent(): Promise<boolean> {
  try { return Boolean(await resolveBearer()); } catch { return false; }
}

export class ApiError extends Error {
  status: number;
  body: unknown;
  retryAfterMs?: number;
  /**
   * A confirmed 401 on a `holdUnauthorized` request: the session is over, but
   * the caller ends it with {@link endExpiredSession} once it has said why.
   */
  sessionEnded = false;
  constructor(status: number, body: unknown) {
    super(
      typeof body === "object" && body && "error" in body
        ? String((body as { error: string }).error)
        : `HTTP ${status}`,
    );
    this.status = status;
    this.body = body;
  }
}

type RequestInitWithProbe = RequestInit & {
  onServerDate?: (date: string | null) => void;
  /*
    Ask a question without betting the session on the answer.

    A 401 normally means the bearer died, so it wipes local auth and the gate
    leaves the authenticated area. But `/auth/me` is also how this app asks
    "does GRIDGO know this Clerk identity yet?", and for someone who has just
    created their account the honest answer is 401 — the enrollment that
    creates their rider record has not run yet. Letting that answer tear the
    session down signed brand-new riders out mid-application.
  */
  ignoreUnauthorized?: boolean;
  /*
    Same token retry and same verdict as any request, but a confirmed 401 does
    not end the session here: it is thrown with `sessionEnded`, and the caller
    calls `endExpiredSession` after showing what the 401 interrupted. Delete
    account's Apple step uses it, because ending the session removes the
    screen before the rider can read that their deletion request still stands.
  */
  holdUnauthorized?: boolean;
};

export const API_REQUEST_MS = 20_000;

type UpdateRequiredHandler = (minimumBuild: number | null) => void;
let updateRequiredHandler: UpdateRequiredHandler | null = null;

/**
 * Who hears a `426 app_update_required` (`store/updateRequired.ts`). Every
 * request that reaches the API reports one through {@link reportUpdateRequired},
 * uploads included, so the rider sees the update instead of a refusal.
 */
export function setUpdateRequiredHandler(handler: UpdateRequiredHandler | null): () => void {
  updateRequiredHandler = handler;
  return () => {
    if (updateRequiredHandler === handler) updateRequiredHandler = null;
  };
}

/** Tell the handler when a response is the API's "update this app". */
export function reportUpdateRequired(status: number, body: unknown): boolean {
  if (!isUpdateRequiredRefusal(status, body)) return false;
  const minimum = (body as { minimumBuild?: unknown }).minimumBuild;
  updateRequiredHandler?.(typeof minimum === "number" && Number.isSafeInteger(minimum) ? minimum : null);
  return true;
}

async function request<T>(path: string, init: RequestInitWithProbe = {}): Promise<T> {
  const generation = liveGeneration();
  const { ignoreUnauthorized, holdUnauthorized, onServerDate, ...fetchInit } = init;
  const headers: Record<string, string> = {
    Accept: "application/json",
    ...appHeaders(),
    ...(init.headers as Record<string, string> | undefined),
  };
  if (init.body && !headers["Content-Type"]) headers["Content-Type"] = "application/json";
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), API_REQUEST_MS);
  const aborted = new Promise<never>((_, reject) => {
    controller.signal.addEventListener("abort", () => reject(new Error("GRIDGO did not answer in time. Check this phone’s connection, then try again.")), { once: true });
  });
  const abort = () => controller.abort();
  init.signal?.addEventListener("abort", abort, { once: true });
  if (init.signal?.aborted) abort();
  let res: Response;
  let data: unknown = null;
  let sentBearer = false;
  /*
    Whether a 401 has been confirmed rather than merely received.

    gridgo-api answers 401 to *any* token it could not verify — a JWT that
    expired while a slow request was queued, or a key lookup that timed out on
    a loaded server — and the unauthorized handler ends the Clerk session. On
    its own that 401 signed an idle rider out mid-shift (gridgo-rider#77). So
    a Clerk bearer gets one newly minted replacement and one more try, as in
    gridgo-client and gridgo-supplier. Only a refusal of that fresh token is a
    verdict. If Clerk cannot mint one, the request fails without signing anyone
    out: a revoked Clerk session ends through the bridge, which watches Clerk
    itself, and a dead connection is not a revocation.
  */
  let confirmedUnauthorized = true;
  try {
    const provider = tokenProvider;
    let bearer = await Promise.race([resolveBearer(), aborted]);
    if (bearer) traceStartup("token_ready");
    for (let attempt = 0; ; attempt += 1) {
      assertLiveGeneration(generation);
      if (controller.signal.aborted) await aborted;
      sentBearer = Boolean(bearer);
      if (bearer) { headers.Authorization = `Bearer ${bearer}`; headers["X-GRIDGO-Role"] = "rider"; }
      res = await Promise.race([fetch(`${getApiBase()}${path}`, { ...fetchInit, headers: { ...headers }, signal: controller.signal }), aborted]);
      const text = await Promise.race([res.text(), aborted]);
      assertLiveGeneration(generation);
      data = null;
      if (text) {
        try {
          data = JSON.parse(text);
        } catch {
          data = text;
        }
      }
      // A probe never signs anyone out, and an unmapped identity is an answer
      // about the account; a fresher token changes nothing about either.
      if (res.status !== 401 || attempt > 0 || !sentBearer || !provider || ignoreUnauthorized ||
          apiErrorCode(new ApiError(res.status, data)) === "unmapped_identity") break;
      bearer = await Promise.race([refreshBearer(provider), aborted]);
      if (!bearer) {
        confirmedUnauthorized = false;
        break;
      }
    }
  } finally {
    clearTimeout(timer);
    init.signal?.removeEventListener("abort", abort);
  }
  assertLiveGeneration(generation);
  if (!res.ok) {
    reportUpdateRequired(res.status, data);
    // Expired/invalid bearer — wipe local auth so the routing gate leaves (tabs).
    // Login 401 is wrong password, not session death; skip that path.
    //
    // A 401 on a request that carried no bearer at all proves nothing about the
    // stored session — it usually means the request went out before the session
    // was read back from the phone. Treating it as expiry deleted the very
    // session that was still loading, which signed the rider out on every cold
    // start.
    if (!ignoreUnauthorized && sentBearer && confirmedUnauthorized &&
        shouldInvalidateSessionOnStatus(res.status, path)) {
      if (holdUnauthorized) {
        const error = new ApiError(res.status, data);
        error.sessionEnded = true;
        throw error;
      }
      endExpiredSession();
    }
    throw new ApiError(res.status, data);
  }
  onServerDate?.(res.headers?.get("Date") ?? null);
  return data as T;
}

/**
 * `/auth/me` and the rider profile both speak `plateNumber`. This app's
 * session has always called it `vehiclePlate`, so both reads are mapped here
 * rather than at every screen.
 */
function sessionUser(user: User): User {
  if (!user) return user;
  const profile = user.riderProfile as (RiderProfile & { plateNumber?: string }) | undefined;
  if (!profile) return user;
  return {
    ...user,
    riderProfile: {
      vehicleType: profile.vehicleType,
      vehiclePlate: profile.vehiclePlate || profile.plateNumber || "",
      licenseNumber: profile.licenseNumber || "",
    },
  };
}

export async function login(email: string, password: string): Promise<{ token: string; user: User }> {
  const result = await request<{ token: string; user: User }>("/auth/login", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
  setToken(result.token);
  return { ...result, user: sessionUser(result.user) };
}

/**
 * Public rider apply — `POST /auth/clerk/enroll/rider`.
 *
 * Body is exact: the API rejects unexpected keys, so `role`, `email`,
 * `password` and `name` must not appear. Clerk owns the identity and the API
 * reads the name and email from the authenticated Clerk user.
 */
export type RiderEnrollment = {
  profile: {
    phone: string;
    vehicleType: RiderProfile["vehicleType"];
    plateNumber: string;
    licenseNumber?: string;
  };
  /**
   * What the rider agreed to on the form, sent as `legalConsentVersion: 1` +
   * `legalConsent` (gridgo-api `docs/LEGAL_API.md`). Omitted only against an
   * API that has no legal library, where the fields would mean nothing.
   */
  legalConsent?: EnrollmentConsentBody;
};

/**
 * Open a pending rider account from a live Clerk session.
 *
 * The caller must already have a Clerk JWT on the token provider. The enroll
 * reply is a membership projection rather than the rider `User` this app
 * hydrates, so `/auth/me` is the adopt step.
 */
export async function enrollRider(
  input: RiderEnrollment,
  idempotencyKey: string,
): Promise<User> {
  const { legalConsent, ...rest } = input;
  await request("/auth/clerk/enroll/rider", {
    method: "POST",
    headers: { "Idempotency-Key": idempotencyKey },
    body: JSON.stringify({
      ...rest,
      ...(legalConsent ? { legalConsentVersion: LEGAL_CONSENT_VERSION, legalConsent } : {}),
    }),
  });
  return me({ ignoreUnauthorized: true });
}

/** Captures this identity before UI teardown clears the provider. */
export function captureLogoutBearer(): Promise<string | null> {
  const provider = tokenProvider;
  const token = tokenMemory;
  if (!provider) return Promise.resolve(token);
  return new Promise((resolve) => {
    const deadline = setTimeout(() => resolve(null), 2_500);
    void Promise.resolve().then(() => provider()).then(resolve, () => resolve(null)).finally(() => clearTimeout(deadline));
  });
}

/**
 * Sign out, and stop this phone receiving the account's push in the same call.
 *
 * The device token goes with the sign-out rather than through
 * `POST /devices/unregister` for a sequencing reason the contract is explicit
 * about: after logout the bearer token is invalid, so a phone that signs out
 * first can no longer authenticate an unregister and would keep waking for the
 * previous rider's job offers. Sending no token stays valid and behaves exactly
 * as it did before push existed.
 *
 * `deviceUnregistered` is `false` — with a 200 and a completed sign-out —
 * when no token was sent, the session had already expired, or the token now
 * belongs to somebody else. None of those is a failure worth showing anyone.
 */
export async function logout(deviceToken?: string | null, capturedBearer?: Promise<string | null>): Promise<void> {
  if (capturedBearer) {
    const bearer = await capturedBearer;
    if (!bearer) return;
    const controller = new AbortController();
    const deadline = setTimeout(() => controller.abort(), 5_000);
    try {
      await fetch(`${getApiBase()}/auth/logout`, {
        method: "POST", signal: controller.signal,
        headers: { ...appHeaders(), Authorization: `Bearer ${bearer}`, "Content-Type": "application/json", "X-GRIDGO-Role": "rider" },
        body: JSON.stringify(deviceToken ? { deviceToken } : {}),
      });
    } finally { clearTimeout(deadline); }
    // This old session must never clear a newer account's token or handle its 401.
    return;
  }
  try {
    await request("/auth/logout", {
      method: "POST",
      body: JSON.stringify(deviceToken ? { deviceToken } : {}),
      ignoreUnauthorized: true,
    });
  } finally {
    setToken(null);
  }
}

/**
 * The `POST /devices` body, signed in or not. `installChannel` says how this
 * install arrived, so release notices reach it only once its own store has the
 * version; web reports none. Every launch re-registers, which is how an
 * install that predates the field starts reporting it.
 */
function deviceBody(
  token: string,
  platform: DevicePlatform,
  tokenProvider: PushTokenProvider,
  installChannel: InstallChannel | null,
) {
  return {
    token,
    platform,
    appRole: "rider",
    tokenProvider,
    ...(installChannel ? { installChannel } : {}),
  };
}

/**
 * Register this installation's push token against the signed-in rider.
 *
 * Idempotent and cheap by design, so it is called on every launch and on every
 * token refresh: re-registering the same token under the same account updates
 * the one record, and registering a token held by another account **moves** it,
 * which is what a shared handset produces. `201` means the token was new,
 * `200` that it was updated or moved — both are success, so only the body is
 * read.
 */
export async function registerDevice(
  token: string,
  platform: DevicePlatform,
  tokenProvider: PushTokenProvider,
  installChannel: InstallChannel | null,
  signal?: AbortSignal,
): Promise<{ device: Device; created: boolean; reassigned: boolean }> {
  return request<{ device: Device; created: boolean; reassigned: boolean }>("/devices", {
    method: "POST",
    signal,
    body: JSON.stringify(deviceBody(token, platform, tokenProvider, installChannel)),
  });
}

/**
 * Provisional. Register this phone **before anyone has signed in**.
 *
 * A rider that installs GRIDGO and does not sign in for a week is still a
 * phone GRIDGO needs to reach — "there is a new version, update your app" is
 * exactly the announcement that must land on a handset with no session.
 * `POST /devices` requires a bearer today; the platform is opening it to an
 * unauthenticated caller in parallel with this app, registering the token
 * **unclaimed**. Signing in then claims it through the ordinary
 * {@link registerDevice}, because the contract already moves a token from one
 * owner to another on registration.
 *
 * Two deliberate differences from every other call in this module:
 *
 * - It never sends a bearer, even when one exists. A claimed registration is
 *   {@link registerDevice}'s job, and mixing the two would make which one ran
 *   depend on timing.
 * - It does not go through `request()`, so its `401` cannot clear the session.
 *   A deployment without this route answers `401`, and routing that through the
 *   unauthorized handler would sign a rider out because a *provisional* route
 *   is not live yet. `store/push.ts` reads the status and treats `401`, `403`,
 *   `404` and `405` as "not open yet" rather than a failure.
 *
 * Throws {@link ApiError} exactly as `request()` would, so callers read one
 * shape.
 */
export async function registerDeviceUnclaimed(
  token: string,
  platform: DevicePlatform,
  tokenProvider: PushTokenProvider,
  installChannel: InstallChannel | null,
  signal?: AbortSignal,
): Promise<void> {
  const res = await fetch(`${getApiBase()}/devices`, {
    method: "POST",
    signal,
    headers: { Accept: "application/json", "Content-Type": "application/json", ...appHeaders() },
    body: JSON.stringify(deviceBody(token, platform, tokenProvider, installChannel)),
  });
  if (!res.ok) {
    const text = await res.text();
    let data: unknown = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = text;
      }
    }
    throw new ApiError(res.status, data);
  }
}

export async function me(options: { ignoreUnauthorized?: boolean } = {}): Promise<User> {
  const startedAt = Date.now();
  traceStartup("auth_me_start");
  try {
    const result = await request<{ user: User }>("/auth/me", {
      ignoreUnauthorized: options.ignoreUnauthorized,
    });
    traceStartup("auth_me_end", { ok: true, ms: Date.now() - startedAt });
    return sessionUser(result.user);
  } catch (error) {
    traceStartup("auth_me_end", {
      ok: false,
      ms: Date.now() - startedAt,
      ...(error instanceof ApiError ? { status: error.status } : {}),
    });
    throw error;
  }
}

/* --------------------------------------------------------------------------
   Rider document onboarding (gridgo-api `docs/RIDER_ONBOARDING_API.md`)

   `/auth/me` says only `verificationStatus: "pending"` through intake, review
   and re-upload alike. The rider projection says which of the three it is,
   and carries the current documents and the consent wording to show.
   -------------------------------------------------------------------------- */

export async function getRiderApplication(): Promise<RiderApplication> {
  const result = await request<Partial<RiderApplication> & { riderPayoutAccount?: RiderPayoutAccount | null }>(
    "/auth/me/rider",
  );
  return {
    approvalCase: result.approvalCase ?? null,
    onboardingIncomplete: result.onboardingIncomplete === true,
    documents: Array.isArray(result.documents) ? result.documents : [],
    riderVerification: result.riderVerification ?? null,
    documentStatus: result.documentStatus ?? null,
    starter: result.starter ?? null,
    missingDocuments: Array.isArray(result.missingDocuments) ? result.missingDocuments : [],
    riderPayoutAccount: result.riderPayoutAccount ?? null,
    capabilities: result.capabilities ?? null,
  };
}

/**
 * Start riding (`POST /me/rider/start`): the Start riding items are in, the
 * rider agreed to the document consent, and the server makes them a Starter
 * rider at once. A retry after success answers with the same Starter state.
 */
export async function startRiding(expectedVersion: number, consentVersion: number): Promise<void> {
  await request("/me/rider/start", {
    method: "POST",
    body: JSON.stringify({ expectedVersion, consent: { accepted: true, version: consentVersion } }),
  });
}

/** `GET /me/rider/payout-account`: the record, and the consent wording to show beside the box. */
export async function getRiderPayoutAccount(): Promise<{
  payoutAccount: RiderPayoutAccount | null;
  consentWording: string;
}> {
  const result = await request<{ payoutAccount?: RiderPayoutAccount | null; consentWording?: string }>(
    "/me/rider/payout-account",
  );
  return { payoutAccount: result.payoutAccount ?? null, consentWording: result.consentWording ?? "" };
}

/**
 * Save the payout QR (`PATCH /me/rider/payout-account`). `expectedVersion` is
 * 0 to create; the wording is the server's own, sent back exactly.
 */
export async function saveRiderPayoutAccount(input: {
  expectedVersion: number;
  accountName: string;
  holder: PayoutHolder;
  qrFileId: string;
  consentWording: string;
}): Promise<RiderPayoutAccount | null> {
  const result = await request<{ payoutAccount?: RiderPayoutAccount | null }>("/me/rider/payout-account", {
    method: "PATCH",
    body: JSON.stringify({
      expectedVersion: input.expectedVersion,
      accountName: input.accountName,
      holder: input.holder,
      qrFileId: input.qrFileId,
      consent: { accepted: true, wording: input.consentWording },
    }),
  });
  return result.payoutAccount ?? null;
}

/**
 * Send the application (or send it again after a re-upload). The server
 * records its own time and the exact consent wording; the body only says the
 * box was ticked against version 1 of it.
 */
export async function submitRiderApplication(
  expectedVersion: number,
  consentVersion: number,
  idempotencyKey: string,
): Promise<void> {
  await request("/me/approval-cases/rider/submit", {
    method: "POST",
    headers: { "Idempotency-Key": idempotencyKey },
    body: JSON.stringify({ expectedVersion, consent: { accepted: true, version: consentVersion } }),
  });
}

/* --------------------------------------------------------------------------
   Files — `POST /files` (gridgo-api `docs/STORAGE_API.md`).
   -------------------------------------------------------------------------- */

export type UploadAsset = {
  /** Local file URI from the picker or camera. */
  uri: string;
  name: string;
  mimeType?: string | null;
  size?: number | null;
  /** The browser picker already has a File. Reuse it for the multipart body. */
  file?: Blob;
};

export type UploadHandle = {
  /** Resolves after a file ID is confirmed by creation or matching replay. */
  done: Promise<{ fileId: string }>;
  cancel: () => void;
};

export type UploadOptions = {
  idempotencyKey?: string;
  /** No new bytes for this long during transfer. */
  stallMs?: number;
  /** Transfer budget, including initial connection. */
  totalMs?: number;
  /** Server response budget after the transfer finishes. */
  checkingMs?: number;
};

function retryAfterMs(value: string | null | undefined): number | undefined {
  if (!value) return undefined;
  if (/^\d+$/.test(value.trim())) return Number(value) * 1000;
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, date - Date.now()) : undefined;
}

/**
 * Device tasks stream from disk and report multipart progress. On web XHR
 * provides progress, and the browser's FormData streams the picked file.
 */
export function uploadFile(
  asset: UploadAsset,
  purpose: string,
  onProgress?: (fraction: number | null) => void,
  options: UploadOptions = {},
): UploadHandle {
  const owner = liveGeneration();
  const provider = tokenProvider;
  const url = `${getApiBase()}/files`;
  const mimeType = asset.mimeType || "application/octet-stream";
  const controller = new AbortController();
  const cancelled = new ApiError(0, { error: "upload_cancelled" });
  const cancellation = new Promise<never>((_, reject) => {
    controller.signal.addEventListener("abort", () => reject(cancelled), { once: true });
  });

  const transfer = (token: string, filePart: Blob | null) =>
    new Promise<{ status: number; data: unknown; retryAfter?: string | null }>((resolve, reject) => {
      const headers: Record<string, string> = {
        Accept: "application/json",
        Authorization: `Bearer ${token}`,
        "X-GRIDGO-Role": "rider",
        ...appHeaders(),
      };
      if (options.idempotencyKey) headers["Idempotency-Key"] = options.idempotencyKey;

      let abort: (() => void) | undefined;
      let settled = false;
      let sentAll = false;
      let lastLoaded = 0;
      let stallTimer: ReturnType<typeof setTimeout> | undefined;
      let deadline: ReturnType<typeof setTimeout> | undefined;
      const finish = () => {
        if (settled) return false;
        settled = true;
        clearTimeout(stallTimer);
        clearTimeout(deadline);
        controller.signal.removeEventListener("abort", cancelTransfer);
        return true;
      };
      const fail = (error: ApiError) => {
        if (!finish()) return;
        reject(error);
        abort?.();
      };
      const cancelTransfer = () => fail(cancelled);
      const stopWith = (error: string) => fail(new ApiError(0, { error }));
      const armStall = () => {
        clearTimeout(stallTimer);
        if (options.stallMs) stallTimer = setTimeout(() => stopWith("upload_stalled"), options.stallMs);
      };

      const sent = (loaded: number, total: number, complete = false) => {
        if (settled || sentAll) return;
        const fraction = complete ? 1 : total > 0 ? Math.min(1, loaded / total) : null;
        if (fraction === 1) {
          sentAll = true;
          clearTimeout(stallTimer);
          if (options.checkingMs) {
            clearTimeout(deadline);
            deadline = setTimeout(() => stopWith("upload_unconfirmed"), options.checkingMs);
          }
        } else if (loaded > lastLoaded) {
          lastLoaded = loaded;
          armStall();
        }
        if (owner === liveGeneration()) onProgress?.(fraction);
      };
      const answered = (status: number, text: string, retryAfter?: string | null) => {
        if (!finish()) return;
        let data: unknown = text || null;
        try {
          if (text) data = JSON.parse(text);
        } catch {
          // A proxy may send HTML instead of an API refusal.
        }
        resolve({ status, data, retryAfter });
      };
      const lost = () => stopWith(sentAll ? "upload_unconfirmed" : "upload_network");

      if (controller.signal.aborted) {
        cancelTransfer();
        return;
      }
      controller.signal.addEventListener("abort", cancelTransfer, { once: true });
      if (options.totalMs) deadline = setTimeout(() => stopWith("upload_timeout"), options.totalMs);
      armStall();

      try {
        if (!filePart) {
          const task = new LocalFile(asset.uri).createUploadTask(url, {
            uploadType: UploadType.MULTIPART,
            fieldName: "file",
            mimeType,
            parameters: { purpose },
            headers,
            onProgress: ({ bytesSent, totalBytes }) => sent(bytesSent, totalBytes),
          });
          abort = () => task.cancel();
          void task.uploadAsync().then((result) => {
            const retryAfter = Object.entries(result.headers ?? {})
              .find(([name]) => name.toLowerCase() === "retry-after")?.[1];
            answered(result.status, result.body, retryAfter);
          }, lost);
          return;
        }

        const xhr = new XMLHttpRequest();
        abort = () => xhr.abort();
        const form = new FormData();
        form.append("purpose", purpose);
        form.append("file", filePart, asset.name);
        xhr.open("POST", url);
        for (const [name, value] of Object.entries(headers)) xhr.setRequestHeader(name, value);
        xhr.upload.onprogress = (event) => sent(event.loaded, event.lengthComputable ? event.total : 0);
        xhr.upload.onload = () => sent(0, 0, true);
        xhr.onload = () => answered(xhr.status, xhr.responseText || "", xhr.getResponseHeader("Retry-After"));
        xhr.onerror = lost;
        xhr.ontimeout = () => stopWith("upload_timeout");
        xhr.onabort = lost;
        xhr.send(form);
      } catch {
        lost();
      }
    });

  const send = async () => {
    const token = await resolveBearer();
    assertLiveGeneration(owner);
    if (!token) throw new ApiError(401, { error: "unauthorized" });
    if (controller.signal.aborted) throw cancelled;
    let filePart: Blob | null = null;
    if (Platform.OS === "web") {
      try {
        filePart = asset.file ?? await (await fetch(asset.uri, { signal: controller.signal })).blob();
      } catch {
        if (controller.signal.aborted) throw cancelled;
        throw new ApiError(400, { error: "upload_unreadable" });
      }
    }
    assertLiveGeneration(owner);
    let reply = await transfer(token, filePart);
    // A picker can return after Clerk's cached token expires. Share the refresh.
    if (reply.status === 401 && provider) {
      const fresh = await refreshBearer(provider);
      assertLiveGeneration(owner);
      if (fresh) reply = await transfer(fresh, filePart);
    }
    assertLiveGeneration(owner);
    if (reply.status === 201 || reply.status === 200) {
      const file = (reply.data as { file?: { fileId?: unknown; purpose?: unknown; state?: unknown; size?: unknown } } | null)?.file;
      const matchingReplay = options.idempotencyKey && file?.purpose === purpose && file.state === "ready" &&
        (asset.size == null || asset.size === file.size);
      if (typeof file?.fileId === "string" && file.fileId && (reply.status === 201 || matchingReplay)) {
        return { fileId: file.fileId };
      }
      throw new ApiError(0, { error: "upload_unconfirmed" });
    }
    reportUpdateRequired(reply.status, reply.data);
    const error = new ApiError(reply.status, reply.data);
    error.retryAfterMs = retryAfterMs(reply.retryAfter);
    throw error;
  };

  return { done: Promise.race([send(), cancellation]), cancel: () => controller.abort() };
}

/** Bind a ready trip evidence file to the job. */
export async function attachEvidenceFile(
  fileId: string,
  target: { orderId: string; milestoneCode?: "delivered" },
  signal: AbortSignal,
): Promise<void> {
  await request(`/files/${encodeURIComponent(fileId)}/attach`, {
    method: "POST",
    body: JSON.stringify(target),
    signal,
  });
}

/** Bind an uploaded `rider_verification_document` file to one document slot. */
export async function attachRiderDocument(
  fileId: string,
  target: { riderDocumentType: string; expiresOn?: string; description?: string },
  signal?: AbortSignal,
): Promise<void> {
  await request(`/files/${encodeURIComponent(fileId)}/attach`, {
    method: "POST",
    body: JSON.stringify(target),
    signal,
  });
}

/** The commission-free week. Readable while approval is still pending. */
export async function getRiderCommissionFree(): Promise<CommissionFree | null> {
  const result = await request<{ commissionFree?: CommissionFree }>("/me/rider-commission-free");
  return result.commissionFree ?? null;
}

/* --------------------------------------------------------------------------
   The rider's own details

   The record behind the identity card on Account: the name Operations sees,
   the number they call, and the vehicle on the application. GRIDGO owns those.
   The portrait belongs to the GRIDGO sign-in and never goes through this pair.

   The write carries the version it was read at, as both `expectedVersion` in
   the body and `If-Match` in the header, or GRIDGO answers
   `400 expected_version_required`. Email is deliberately absent from the
   patch type — the platform refuses it.
   -------------------------------------------------------------------------- */

export type RiderSelfProfile = {
  userId: string;
  name: string | null;
  /** Canonical `+639XXXXXXXXX`, or null when the rider has never given one. */
  phone: string | null;
  /** Owned by the GRIDGO sign-in. Read-only everywhere in this app. */
  email: string;
  vehicleType: string;
  plateNumber: string;
  licenseNumber: string | null;
  version: number;
  updatedAt: string;
};

export type RiderSelfProfilePatch = {
  name?: string;
  phone?: string;
  vehicleType?: string;
  plateNumber?: string;
  licenseNumber?: string;
};

export async function getRiderProfile(): Promise<RiderSelfProfile> {
  const result = await request<{ profile: RiderSelfProfile }>("/me/rider-profile");
  return result.profile;
}

export async function updateRiderProfile(
  version: number,
  patch: RiderSelfProfilePatch,
): Promise<RiderSelfProfile> {
  const result = await request<{ profile: RiderSelfProfile }>("/me/rider-profile", {
    method: "PATCH",
    headers: { "If-Match": String(version) },
    body: JSON.stringify({ ...patch, expectedVersion: version }),
  });
  return result.profile;
}

export async function listOrders(): Promise<Order[]> {
  const result = await request<{ orders: Order[] }>("/orders");
  return result.orders;
}

export async function listOffers(): Promise<Order[]> {
  const result = await request<{ offers: Order[] }>("/dispatch/offers");
  return result.offers;
}

export async function getOrder(orderId: string, onServerDate?: (date: string | null) => void): Promise<Order> {
  const result = await request<{ order: Order }>(`/orders/${encodeURIComponent(orderId)}`, { onServerDate });
  return result.order;
}

/**
 * The offers read with the server's clock, for a countdown that does not
 * depend on the phone's. `serverTime` is null from an API without timed offers.
 */
export async function listDispatchOffers(): Promise<{ offers: Order[]; serverTime: string | null }> {
  const result = await request<{ offers: Order[]; serverTime?: string }>("/dispatch/offers");
  return { offers: result.offers, serverTime: typeof result.serverTime === "string" ? result.serverTime : null };
}

/**
 * Accept this rider's reservation. `offerId` names the exact offer read, so a
 * reservation that has moved on is refused (`409 dispatch_offer_stale`) rather
 * than a newer one being taken by a tap on an old screen.
 */
export async function acceptOffer(
  orderId: string,
  offerId?: string | null,
  cash?: { shopCashConfirmed?: true; idempotencyKey: string },
): Promise<Order> {
  const result = await request<{ order: Order }>(`/dispatch/${orderId}/accept`, {
    method: "POST",
    // Paid redelivery keeps the cash retry key without confirming another shop advance.
    ...(cash ? { headers: { "Idempotency-Key": cash.idempotencyKey } } : {}),
    body: JSON.stringify({
      ...(offerId ? { offerId } : {}),
      ...(cash?.shopCashConfirmed ? { shopCashConfirmed: true } : {}),
    }),
  });
  return result.order;
}

/**
 * The cash record of an assigned cash job (`GET /orders/:id/cash`): whether
 * the shop has been paid and the client's cash collected. The ordinary order
 * read does not say; only this does.
 */
export async function getOrderCash(orderId: string): Promise<OrderCashDetail> {
  const result = await request<{ cash: OrderCashDetail }>(`/orders/${encodeURIComponent(orderId)}/cash`);
  return result.cash;
}

type CashPostResult = { cash: { version: number; status: string } };

function cashPost<T>(orderId: string, action: string, body: Record<string, unknown>, idempotencyKey: string): Promise<T> {
  return request<T>(`/dispatch/${encodeURIComponent(orderId)}/cash/${action}`, {
    method: "POST",
    headers: { "Idempotency-Key": idempotencyKey },
    body: JSON.stringify(body),
  });
}

/** The exact shop price, paid in cash, with the shop's receipt (`cash_shop_receipt`). */
export function payShopCash(
  orderId: string,
  input: { expectedVersion: number; amountMinor: number; receiptFileId: string },
  idempotencyKey: string,
): Promise<CashPostResult> {
  return cashPost(orderId, "shop-payment", input, idempotencyKey);
}

/**
 * The client's exact cash, received at the door. The server issues the
 * acknowledgement receipt marked Cash in the same step and returns it, for the
 * client to sign. Only the door hook (`useAcknowledgementReceipt`) calls this.
 */
export function collectCashAtDoor(
  orderId: string,
  input: { expectedVersion: number; amountReceivedMinor: number; evidenceFileId: string },
  idempotencyKey: string,
): Promise<CashPostResult & { receipt: AcknowledgementReceipt }> {
  return cashPost(orderId, "collect", { ...input, cashReceived: true }, idempotencyKey);
}

/** The client is not there or refuses: the rider has called or messaged, and the server starts the wait. */
export function startCashNoShow(
  orderId: string,
  input: { expectedVersion: number; contactMethod: "call" | "message" },
  idempotencyKey: string,
): Promise<CashPostResult> {
  return cashPost(orderId, "no-show-start", input, idempotencyKey);
}

/** After the server-measured wait: what happened, with a photo (`cash_no_show_photo`). */
export function reportCashNoShow(
  orderId: string,
  input: { expectedVersion: number; reason: string; photoFileId: string },
  idempotencyKey: string,
): Promise<CashPostResult> {
  return cashPost(orderId, "no-show-report", input, idempotencyKey);
}

export type RiderWallet = {
  balanceMinor: number;
  reservedMinor: number;
  availableMinor: number;
  lowBalance: boolean;
  topupAmountsMinor: number[];
  /** The commission-free week (gridgo-api `docs/RIDER_COMMISSION_FREE_API.md`). Absent on an older API. */
  commissionFree?: CommissionFree | null;
  /** Daily rider payouts (gridgo-api `docs/RIDER_PAYOUTS_API.md`). Absent on an older API. */
  payouts?: RiderPayoutSummary | null;
};

/** One payout bucket: the server's total and how many deliveries it covers. */
export type RiderPayoutTotal = { amountMinor: number; deliveryCount: number };

/**
 * Where the rider's prepaid delivery earnings stand. `toBePaid` already
 * includes `failed`: earnings from a payout that could not be sent wait for
 * the next one. Times are the server's; the cutoff is the shop payout time.
 */
export type RiderPayoutSummary = {
  toBePaid: RiderPayoutTotal;
  onHold: RiderPayoutTotal;
  paid: RiderPayoutTotal;
  failed: RiderPayoutTotal;
  date: string;
  cutoffAt: string;
  payoutTime: string;
  timeZone: string;
  nextCutoffAt: string;
  simulated: boolean;
};

export type RiderPayoutStatus = "pending" | "paid" | "failed";

/** Where one delivery's earning stands on the payout ledger. */
export type DeliveryPayoutStatus = "to_be_paid" | "on_hold" | "paid" | "failed";

export type RiderPayoutOrder = {
  orderId: string;
  completedAt: string;
  amountMinor: number;
  commissionFree: boolean;
  onHold: boolean;
};

/** One daily payout attempt, as the rider may read it (no destination details). */
export type RiderPayout = {
  id: string;
  status: RiderPayoutStatus;
  date: string;
  cutoffAt: string;
  createdAt: string;
  simulated: boolean;
  deliveryCount: number;
  amountMinor: number;
  orders: RiderPayoutOrder[];
  paidAt: string | null;
  reference: string | null;
  receiptFileId: string | null;
  failedAt: string | null;
  failureCode: string | null;
  failureMessage: string | null;
};

export type RiderPayoutPage = { payouts: RiderPayout[]; nextOffset: number | null };

/** The rider's own payout history, newest settlement date first. */
export async function listRiderPayouts(
  options: { offset?: number; limit?: number; status?: RiderPayoutStatus } = {},
): Promise<RiderPayoutPage> {
  const query = new URLSearchParams();
  if (options.status) query.set("status", options.status);
  if (options.limit != null) query.set("limit", String(options.limit));
  if (options.offset) query.set("offset", String(options.offset));
  const suffix = query.toString();
  const result = await request<{ payouts?: RiderPayout[]; nextOffset?: number | null }>(
    `/me/rider-payouts${suffix ? `?${suffix}` : ""}`,
  );
  return { payouts: result.payouts ?? [], nextOffset: result.nextOffset ?? null };
}

/** One completed trip on the wallet read, newest first. Amounts are the server's, never recomputed. */
export type WalletDelivery = {
  orderId: string;
  /** Present on a paid redelivery leg, which is its own row. */
  redeliveryId?: string;
  completedAt: string;
  deliveryFeeMinor: number;
  riderCommissionBps: number;
  riderPayoutMinor: number;
  gridgoDeliveryShareMinor: number;
  commissionFree: boolean;
  serviceFeeCustodyMinor: number;
  shopDeductionCustodyMinor: number;
  /** Prepaid deliveries on the payout ledger only; absent for cash and older deliveries. */
  payoutStatus?: DeliveryPayoutStatus;
  payoutId?: string | null;
  simulated?: boolean;
};

export type WalletActivity = {
  id: string;
  type: string;
  orderId: string | null;
  at: string;
  balanceDeltaMinor: number;
  availableDeltaMinor: number;
  reservedDeltaMinor: number;
  amountMinor: number;
  reference?: string | null;
};

export type WalletIncident = {
  id: string;
  orderId: string;
  amountMinor: number;
  remainingMinor: number;
  status: string;
  createdAt: string;
};

/** The rider's wallet, its latest 100 movements and any open cash claims. Approved riders only. */
export async function getRiderWallet(): Promise<{
  wallet: RiderWallet;
  activity: WalletActivity[];
  incidents: WalletIncident[];
  deliveries: WalletDelivery[];
}> {
  const result = await request<{
    wallet: RiderWallet;
    activity?: WalletActivity[];
    incidents?: WalletIncident[];
    deliveries?: WalletDelivery[];
  }>("/me/rider-wallet");
  return {
    wallet: result.wallet,
    activity: result.activity ?? [],
    incidents: result.incidents ?? [],
    deliveries: result.deliveries ?? [],
  };
}

/** A manual top-up: the rider paid GRIDGO's QR and sends the reference. Pending until Operations confirms. */
export async function submitWalletTopup(
  input: { amountMinor: number; reference: string; screenshotFileId?: string | null },
  idempotencyKey: string,
): Promise<{ id: string; status: "pending"; amountMinor: number; reference: string }> {
  const result = await request<{ topup: { id: string; status: "pending"; amountMinor: number; reference: string } }>(
    "/me/rider-wallet/topups",
    {
      method: "POST",
      headers: { "Idempotency-Key": idempotencyKey },
      body: JSON.stringify({
        amountMinor: input.amountMinor,
        reference: input.reference,
        ...(input.screenshotFileId ? { screenshotFileId: input.screenshotFileId } : {}),
      }),
    },
  );
  return result.topup;
}

/** Pass on this rider's reservation; the server offers it to the next rider at once. */
export async function declineOffer(orderId: string, offerId: string): Promise<void> {
  await request<{ ok: boolean }>(`/dispatch/${encodeURIComponent(orderId)}/decline`, {
    method: "POST",
    body: JSON.stringify({ offerId }),
  });
}

/**
 * Tell the shop and the client how far the rider has got on the way to the
 * shop (`POST /dispatch/:id/milestones`). Changes no order state; door
 * deliveries only, and repeating one is harmless.
 */
export async function recordShopMilestone(
  orderId: string,
  milestone: "heading_to_shop" | "at_shop",
): Promise<Order> {
  const result = await request<{ order: Order }>(`/dispatch/${encodeURIComponent(orderId)}/milestones`, {
    method: "POST",
    body: JSON.stringify({ milestone }),
  });
  return result.order;
}

export async function transitionOrder(
  orderId: string,
  state: string,
  extra: Record<string, unknown> = {},
): Promise<Order> {
  const result = await request<{ order: Order }>(`/orders/${orderId}/transition`, {
    method: "POST",
    body: JSON.stringify({ state, ...extra }),
  });
  return result.order;
}

export type PickupChecklistResult = {
  order: Order;
  /** Present only when all six passed. The line the rider says out loud. */
  signOffPrompt?: string;
  /** Present only when all six passed: the signature as the server recorded it. */
  handoffSignature?: HandoffSignatureRecord;
  /** Present only when a check failed and transport is now blocked. */
  escalation?: { id: string; status: string };
};

/** What the supplier signed, as the checklist request names it. */
export type HandoffSignatureInput = {
  /** A `handoff_signature` file already attached to the order. */
  fileId: string;
  signerName: string;
};

/**
 * Submit all six pickup checks and the pieces counted.
 *
 * `counts` carries one row per `order.pickupCountItems` line; the server
 * holds the expected numbers, and any line that does not match fails
 * `quantity_match` whatever was ticked. Omit it only for an API that projects
 * no count items at all.
 *
 * All passing needs the supplier's signature — a `handoff_signature` file
 * already attached to the order, see `lib/attachments.ts` — and moves the job
 * to "package with you" with the sign-off line. Without it the server answers
 * `409 handoff_signature_required` and nothing moves. Any failure needs the
 * note and at least one already-attached photo, and leaves the job where it
 * is with an escalation open — the rider does not transport. That answer is
 * a `200`, so read `order.state`, never the status code, for whether custody
 * moved.
 */
export async function submitPickupChecklist(
  orderId: string,
  checks: PickupCheckResult[],
  counts: PickupCountInput[] | null,
  outcome?:
    | { failure: { failureNote: string; evidenceFileIds: string[] } }
    | { signature: HandoffSignatureInput },
): Promise<PickupChecklistResult> {
  const extra =
    outcome && "failure" in outcome
      ? outcome.failure
      : outcome && "signature" in outcome
        ? { signature: outcome.signature }
        : {};
  return request(`/dispatch/${orderId}/pickup-checklist`, {
    method: "POST",
    body: JSON.stringify({ checks, ...(counts ? { counts } : {}), ...extra }),
  });
}

/**
 * Hand custody over on a `rider_packs` job: the shop's signature, after the
 * unpacked check and the packed photo.
 *
 * The server uses the checks and counts it stored at the inspection, so none
 * are sent. It refuses with `409 unpacked_inspection_required` or
 * `409 packing_photo_required` when a step is missing, and the signature must
 * be a `handoff_signature` attached after the current inspection.
 */
export async function confirmPickup(
  orderId: string,
  signature: HandoffSignatureInput,
): Promise<PickupChecklistResult> {
  return request(`/dispatch/${orderId}/pickup-confirm`, {
    method: "POST",
    body: JSON.stringify({ signature }),
  });
}

/**
 * Record that the shop had already packed a `rider_packs` job when the rider
 * arrived. Only before the inspection; idempotent per assignment, and it cannot
 * be taken back. The rider still checks every piece unpacked.
 */
export async function markArrivedPacked(orderId: string): Promise<Order> {
  const result = await request<{ order: Order }>(`/dispatch/${orderId}/arrived-packed`, {
    method: "POST",
    body: JSON.stringify({}),
  });
  return result.order;
}

/**
 * Tell GRIDGO the rider is at the client's door (`POST /dispatch/:id/milestones`).
 *
 * Changes no order state; the client and Operations are told, and it opens the
 * acknowledgement receipt for this assignment. Repeating it is harmless — the
 * server keeps the first time.
 */
export async function recordArrival(orderId: string): Promise<Order> {
  const result = await request<{ order: Order }>(`/dispatch/${encodeURIComponent(orderId)}/milestones`, {
    method: "POST",
    body: JSON.stringify({ milestone: "arrived" }),
  });
  return result.order;
}

/**
 * Whether a group order's backup receiver is unlocked yet
 * (`GET /dispatch/:id/group-backup`). Locked until the server records two
 * missed delivery calls from this rider to the host, or five minutes after
 * this assignment's arrival; then it carries the receiver's name and phone.
 * The app never counts anything itself — see `lib/groupOrder.ts`.
 */
export async function getGroupBackup(orderId: string): Promise<GroupBackup> {
  const result = await request<unknown>(`/dispatch/${encodeURIComponent(orderId)}/group-backup`);
  return parseGroupBackup(result);
}

/**
 * Share the rider's own arrival estimate with a group, after pick-up
 * (`POST /dispatch/:id/group-arrival-estimate`, `minutes` 1–180). Returns the
 * arrival time the server will show the group.
 */
export async function shareGroupArrivalEstimate(orderId: string, minutes: number): Promise<{ estimatedArrivalAt: string | null }> {
  const result = await request<{ estimatedArrivalAt?: unknown }>(
    `/dispatch/${encodeURIComponent(orderId)}/group-arrival-estimate`,
    { method: "POST", body: JSON.stringify({ minutes }) },
  );
  return { estimatedArrivalAt: typeof result?.estimatedArrivalAt === "string" ? result.estimatedArrivalAt : null };
}

/**
 * The acknowledgement receipt GRIDGO already issued for this order, read at the
 * door. `404 acknowledgement_receipt_not_found` means none has been issued yet.
 * gridgo-api `docs/ACKNOWLEDGEMENT_RECEIPTS_API.md`. Never store the result.
 */
export async function getAcknowledgementReceipt(orderId: string): Promise<AcknowledgementReceipt> {
  const result = await request<ReceiptEnvelope>(
    `/orders/${encodeURIComponent(orderId)}/acknowledgement-receipt`,
  );
  return withInvoiceNote(result);
}

type ReceiptEnvelope = { receipt: AcknowledgementReceipt; invoiceNote?: unknown };

/** The response's invoice note travels with the receipt the screen holds. */
function withInvoiceNote(result: ReceiptEnvelope): AcknowledgementReceipt {
  const note = typeof result.invoiceNote === "string" && result.invoiceNote.trim() ? result.invoiceNote : null;
  return note ? { ...result.receipt, invoiceNote: note } : result.receipt;
}

/**
 * Issue the receipt, or get back the one already issued: the order is the
 * idempotency key, so a retry never takes a second number.
 */
export async function prepareAcknowledgementReceipt(orderId: string): Promise<AcknowledgementReceipt> {
  const result = await request<ReceiptEnvelope>(
    `/orders/${encodeURIComponent(orderId)}/acknowledgement-receipt`,
    { method: "POST", body: JSON.stringify({}) },
  );
  return withInvoiceNote(result);
}

/**
 * Record the delivery against evidence the server already holds.
 *
 * The file must be attached to the order first — see `lib/attachments.ts`.
 * Success moves the job to delivered and opens the issue window in one step.
 *
 * `otp` is the six-digit string typed from the client's spoken code, preserving
 * leading zeroes; the server refuses a governed delivery without it
 * (`409 handover_otp_mismatch`, `429 handover_attempts_exceeded`).
 */
export async function recordDelivery(
  orderId: string,
  evidence: {
    evidenceFileId: string;
    evidenceType: "photo" | "signature";
    otp?: string;
    /**
     * The map-flow door handover: the receiving person signs the numbered
     * receipt on screen. `"digital"` makes the server require the signature.
     */
    receiptMode?: "digital";
    acknowledgementSignature?: { arNumber: string; fileId: string; signerName: string };
  } & HandoffReminderFields,
  /** Required on a cash job: a retry returns the first answer and never settles twice. */
  idempotencyKey?: string,
): Promise<Order> {
  const result = await request<{ order: Order }>(`/dispatch/${orderId}/delivery`, {
    method: "POST",
    ...(idempotencyKey ? { headers: { "Idempotency-Key": idempotencyKey } } : {}),
    body: JSON.stringify(evidence),
  });
  return result.order;
}

/** The conversation with this job's client (`lib/deliveryChat.ts`). */
export async function getDeliveryChat(
  orderId: string,
): Promise<{ chat: DeliveryChatSummary; messages: DeliveryChatMessage[] }> {
  return request(`/orders/${encodeURIComponent(orderId)}/delivery-chat`);
}

/** `attachmentFileIds` are `delivery_chat_image` uploads; a photo may be the whole message. */
export async function sendDeliveryMessage(
  orderId: string,
  body: string,
  options?: { attachmentFileIds?: string[] },
): Promise<{ chat: DeliveryChatSummary; message: DeliveryChatMessage }> {
  return request(`/orders/${encodeURIComponent(orderId)}/delivery-chat/messages`, {
    method: "POST",
    body: JSON.stringify({
      body,
      ...(options?.attachmentFileIds?.length ? { attachmentFileIds: options.attachmentFileIds } : {}),
    }),
  });
}

/** The conversation with the shop this job is collected from (`lib/pickupChat.ts`). Reading it marks it read. */
export async function getPickupChat(
  orderId: string,
): Promise<{ chat: PickupChatSummary; messages: PickupChatMessage[] }> {
  return request(`/orders/${encodeURIComponent(orderId)}/pickup-chat`);
}

/** `attachmentFileIds` are `pickup_chat_image` uploads; a photo may be the whole message. */
export async function sendPickupMessage(
  orderId: string,
  body: string,
  options?: { attachmentFileIds?: string[] },
): Promise<{ chat: PickupChatSummary; message: PickupChatMessage }> {
  return request(`/orders/${encodeURIComponent(orderId)}/pickup-chat/messages`, {
    method: "POST",
    body: JSON.stringify({
      body,
      ...(options?.attachmentFileIds?.length ? { attachmentFileIds: options.attachmentFileIds } : {}),
    }),
  });
}

/*
  Voice calls on a job (`lib/orderCalls.ts`, gridgo-api `docs/CALLS_API.md`).
  Media never passes through here: these routes carry state, signals and ICE
  server credentials only.
*/
function callsPath(orderId: string, rest = ""): string {
  return `/orders/${encodeURIComponent(orderId)}/calls${rest}`;
}

function callOf(result: { call?: unknown }): OrderCall {
  const call = parseOrderCall(result.call);
  if (!call) throw new Error("The call could not be read. Try again.");
  return call;
}

/** This rider's calls on the job, live first then newest. */
export async function listOrderCalls(orderId: string): Promise<OrderCall[]> {
  return parseOrderCalls(await request<unknown>(callsPath(orderId)));
}

export async function startOrderCall(orderId: string, pair: CallPair): Promise<OrderCall> {
  return callOf(await request(callsPath(orderId), { method: "POST", body: JSON.stringify({ pair }) }));
}

export async function getOrderCall(orderId: string, callId: string): Promise<OrderCall> {
  return callOf(await request(callsPath(orderId, `/${encodeURIComponent(callId)}`)));
}

export type CallAction = "accept" | "decline" | "cancel" | "end" | "heartbeat";

export async function orderCallAction(orderId: string, callId: string, action: CallAction): Promise<OrderCall> {
  return callOf(
    await request(callsPath(orderId, `/${encodeURIComponent(callId)}/${action}`), {
      method: "POST",
      body: "{}",
    }),
  );
}

export type CallSignalBody =
  | { clientId: string; kind: "offer" | "answer"; sdp: string }
  | { clientId: string; kind: "ice"; candidate: string; sdpMid: string | null; sdpMLineIndex: number | null };

export type CallSignal =
  | { id: number; kind: "offer" | "answer"; sdp: string }
  | { id: number; kind: "ice"; candidate: string; sdpMid: string | null; sdpMLineIndex: number | null };

export async function sendCallSignal(orderId: string, callId: string, signal: CallSignalBody): Promise<{ id: number }> {
  return request(callsPath(orderId, `/${encodeURIComponent(callId)}/signals`), {
    method: "POST",
    body: JSON.stringify(signal),
  });
}

/** The other party's signals after `after`, with the call's current state. */
export async function getCallSignals(
  orderId: string,
  callId: string,
  after: number,
): Promise<{ signals: CallSignal[]; cursor: number; call: OrderCall }> {
  const result = await request<{ signals?: unknown; cursor?: unknown; call?: unknown }>(
    callsPath(orderId, `/${encodeURIComponent(callId)}/signals?after=${after}`),
  );
  const signals = Array.isArray(result.signals) ? (result.signals as CallSignal[]) : [];
  const cursor = typeof result.cursor === "number" ? result.cursor : after;
  return { signals, cursor, call: callOf(result) };
}

export type CallIceServer = { urls: string | string[]; username?: string; credential?: string };

/** Fresh STUN/TURN servers for one call. Never cached across calls. */
export async function getCallIceServers(
  orderId: string,
  callId: string,
): Promise<{ iceServers: CallIceServer[]; relayAvailable: boolean }> {
  const result = await request<{ iceServers?: unknown; relayAvailable?: unknown }>(
    callsPath(orderId, `/${encodeURIComponent(callId)}/ice`),
  );
  const iceServers = Array.isArray(result.iceServers)
    ? (result.iceServers as CallIceServer[]).map(({ urls, username, credential }) => ({
        urls,
        ...(username ? { username } : {}),
        ...(credential ? { credential } : {}),
      }))
    : [];
  return { iceServers, relayAvailable: result.relayAvailable === true };
}

/** Assigned riders receive a requirement only, never the client's credentials. */
export async function getHandover(orderId: string): Promise<{ otpRequired: true } | null> {
  const result = await request<{ handover: { otpRequired: true } | null }>(
    `/orders/${encodeURIComponent(orderId)}/handover`,
  );
  if (result.handover === null) return null;
  if (result.handover?.otpRequired === true) return { otpRequired: true };
  // An unexpected/older response must not silently bypass the code entry.
  throw new Error("Could not tell whether this delivery needs a handover code. Try again or call Operations.");
}

/**
 * Tell Operations the client's code did not match. Records the reason and
 * alerts Operations and Super Admin; it is not an override, so the delivery
 * stays blocked. Repeating it is harmless — the first report is the one kept.
 */
export async function escalateHandover(orderId: string, reason: string): Promise<void> {
  await request(`/orders/${encodeURIComponent(orderId)}/handover/escalate`, {
    method: "POST",
    body: JSON.stringify({ reason }),
  });
}

export type OperationalSettings = {
  /** How long a client has to raise an issue after delivery. One global value. */
  issueWindowHours: number;
  deliveryFeeBands: { maxDistanceMeters: number | null; feeMinor: number }[];
  /** Cash on delivery. Absent on an older API, which means off. */
  cash?: { enabled: boolean; limitMinor: number; noShowWaitSeconds: number };
  /** GRIDGO's one receiving QR; `imageUrl` is a path on this API, absent until one is active. */
  paymentQr?: { method: string; caption: string; imageUrl?: string };
  /** The rider's normal share of a delivery fee, in basis points. */
  riderCommissionBps?: number;
  /** The Super Admin switch for the commission-free week. Absent on an older API, which means off. */
  riderCommissionFreeEnabled?: boolean;
};

/** The platform's operational settings. Read-only for a rider. */
export async function getSettings(): Promise<OperationalSettings> {
  const result = await request<{ settings: OperationalSettings }>("/settings");
  return result.settings;
}

export type OperatingStatus = {
  isOpenNow: boolean;
  /** The next opening while closed. */
  scheduledReviewAt: string | null;
};

/**
 * Whether the commission-free week is switched on, read without a session for
 * the Welcome offer from the public `GET /rider-commission-free` (gridgo-api
 * `docs/RIDER_COMMISSION_FREE_API.md`), which carries only that one flag. Any
 * failure is false — an older API without the route answers 404 — because an
 * app must never advertise money GRIDGO is not giving. Its own `fetch`, with
 * no bearer, so a failure here cannot touch a session.
 */
export async function getCommissionFreeOfferEnabled(signal?: AbortSignal): Promise<boolean> {
  try {
    const res = await fetch(`${getApiBase()}/rider-commission-free`, { signal, headers: { Accept: "application/json", ...appHeaders() } });
    if (!res.ok) return false;
    const data = (await res.json()) as { riderCommissionFreeEnabled?: unknown } | null;
    return data?.riderCommissionFreeEnabled === true;
  } catch {
    return false;
  }
}

/** GRIDGO's live schedule, the one that decides whether new jobs are offered. Null from an API without it. */
export async function getOperatingStatus(): Promise<OperatingStatus | null> {
  const { operatingStatus } = await request<{ operatingStatus?: OperatingStatus }>("/settings");
  return typeof operatingStatus?.isOpenNow === "boolean" ? operatingStatus : null;
}

export type LocationPing = {
  id: string;
  orderId: string;
  riderId: string;
  lat: number;
  lng: number;
  accuracy: number | null;
  at: string;
};

/** Post a one-shot location ping. Never store pings client-side. */
export async function postLocation(
  orderId: string,
  coords: { lat: number; lng: number; accuracy?: number | null; recordedAt?: string },
): Promise<LocationPing> {
  const result = await request<{ ping: LocationPing }>(`/dispatch/${orderId}/location`, {
    method: "POST",
    body: JSON.stringify({
      lat: coords.lat,
      lng: coords.lng,
      accuracy: coords.accuracy ?? null,
      ...(coords.recordedAt ? { recordedAt: coords.recordedAt } : {}),
    }),
  });
  return result.ping;
}

export async function listNotifications(): Promise<Notification[]> {
  const result = await request<{ notifications: Notification[] }>("/notifications?role=rider");
  return result.notifications;
}

/** A snapshot of IDs avoids acknowledging notifications that arrive during the request. */
export async function markNotificationsRead(ids: string[]): Promise<void> {
  await Promise.all(ids.map((id) => request(`/notifications/${encodeURIComponent(id)}`, {
    method: "PATCH", body: JSON.stringify({ read: true }),
  })));
}

/**
 * Mark one notification read and return it as its owner sees it.
 *
 * A tapped support push resolves its conversation this way: the push carries
 * no thread ID, and the returned row's `threadId` is only ever the owner's.
 * A deleted or foreign notification is `404`.
 */
export async function readNotification(id: string): Promise<Notification> {
  const result = await request<{ notification: Notification }>(`/notifications/${encodeURIComponent(id)}`, {
    method: "PATCH", body: JSON.stringify({ read: true }),
  });
  return result.notification;
}

/**
 * Soft-delete one of the caller's own inbox rows.
 *
 * `GET /notifications` never returns a deleted row again. Retrying the same
 * owner delete is a success — the platform keeps the record as evidence and
 * only hides it from this inbox.
 */
export async function deleteNotification(id: string): Promise<{ id: string; deletedAt: string }> {
  return request(`/notifications/${encodeURIComponent(id)}`, { method: "DELETE" });
}

/** Public pickup point from the rider's map projection. */
export type RiderPickupShop = {
  supplierId: string;
  shopName: string;
  shop: { lat: number; lng: number; label: string } | null;
};

/** One budget covers token minting, the network, and every page of this snapshot. */
export const PICKUP_DIRECTORY_TIMEOUT_MS = 45_000;

export async function listRiderPickupShops(signal?: AbortSignal): Promise<RiderPickupShop[]> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener("abort", abort, { once: true });
  if (signal?.aborted) abort();
  const deadline = setTimeout(abort, PICKUP_DIRECTORY_TIMEOUT_MS);
  try {
    const shops: RiderPickupShop[] = [];
    const cursors = new Set<string>();
    let query = "?view=rider-map";
    for (;;) {
      const page = await request<{ view?: string; shops: RiderPickupShop[]; nextCursor: string | null }>(
        `/catalog/shops${query}`, { signal: controller.signal },
      );
      // An older API ignores the view. Its generic catalog can include unapproved suppliers.
      if (page.view !== "rider-map" || !Array.isArray(page.shops)) throw new Error("Pickup directory unavailable.");
      shops.push(...page.shops);
      if (page.nextCursor === null) return shops;
      if (!page.nextCursor || typeof page.nextCursor !== "string" || cursors.has(page.nextCursor)) {
        throw new Error("Invalid pickup directory cursor.");
      }
      cursors.add(page.nextCursor);
      query = `?view=rider-map&cursor=${encodeURIComponent(page.nextCursor)}`;
    }
  } finally {
    clearTimeout(deadline);
    signal?.removeEventListener("abort", abort);
  }
}

export type Health = {
  ok: boolean;
  /** Present only once the API ships object storage. */
  storage?: { status: "checking" | "available" | "unavailable" };
};

export async function health(): Promise<Health> {
  return request("/health");
}

/**
 * Whether this server can store proof files.
 * "unknown" means the API predates file storage — do not guess either way.
 */
export function storageStatus(health: Health | null): "available" | "unavailable" | "unknown" {
  const status = health?.storage?.status;
  if (status === "available") return "available";
  if (status === "unavailable") return "unavailable";
  return "unknown";
}

/** Format PHP minor units (centavos) for display. */
export function formatPhp(minor: number): string {
  return `₱${(minor / 100).toLocaleString("en-PH", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

/**
 * Whether a string is an internal identifier rather than something to read.
 *
 * The demo API answers failures with `{ error: "not_offerable" }`, and an
 * `HTTP 500` is no better. Either one on a rider's screen is the clearest tell
 * that nobody finished the screen, so anything shaped like a code or a status
 * line is swapped for the caller's own sentence.
 */
export function isInternalCode(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return true;
  // snake_case / kebab-case / SCREAMING_CASE identifiers, and "HTTP 503".
  if (/^[a-z][a-z0-9]*([_-][a-z0-9]+)+$/i.test(trimmed)) return true;
  if (/^HTTP\s+\d{3}$/i.test(trimmed)) return true;
  // A single lowercase word with no sentence around it is a code too.
  if (/^[a-z0-9]+$/.test(trimmed)) return true;
  return false;
}

/**
 * The machine-readable reason the API refused, for the few callers that must
 * branch on it rather than just show a sentence. Null when the failure never
 * reached the API, so a caller cannot mistake a dead connection for a verdict.
 */
export function apiErrorCode(error: unknown): string | null {
  if (!(error instanceof ApiError)) return null;
  return typeof error.body === "object" && error.body && "error" in error.body
    ? String((error.body as { error: string }).error)
    : null;
}

/** Statuses whose answer does not change by asking again: signed out, forbidden, gone, build too old. */
const TERMINAL_STATUSES: readonly number[] = [401, 403, 404, 410, 426];

/**
 * A refusal that asking again cannot change, so nothing may retry it by
 * itself: an expired session, a job that is not this rider's or is gone, or
 * `426 app_update_required`, which the API keeps answering until a new build.
 * A dead connection or a failing server is not terminal.
 */
export function isTerminalRefusal(error: unknown): boolean {
  if (!(error instanceof ApiError)) return false;
  return TERMINAL_STATUSES.includes(error.status) || apiErrorCode(error) === "app_update_required";
}

/** Map API errors to rider-facing recovery copy. Never shows a raw code. */
export function apiErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiError) {
    const code = apiErrorCode(error) ?? error.message;
    switch (code) {
      case "order_not_found":
        return "That job is gone. Open Offers to take a new one.";
      case "tracking_not_active":
        return "Location sharing only runs while a job is yours.";
      case "forbidden":
        return "This job is not assigned to you.";
      case "invalid_transition":
      case "invalid_state":
        return "This step is no longer available. Pull down to refresh the trip.";
      case "minio_unavailable":
      case "storage_initializing":
        return "Photo storage is offline, so nothing can be proven yet. Tell Operations.";
      case "balance_not_confirmed":
        return "Operations has not confirmed the client's final payment yet, so this delivery cannot be closed. Call Operations before handing the package over.";
      case "handover_verification_required":
        return "This delivery needs the client's handover code. Open the delivery step and enter the code they read aloud.";
      case "email_already_registered":
        /*
          Two situations arrive as the same refusal, and the app cannot tell them
          apart: the address is held by a second live sign-in, or by an account
          whose sign-in no longer exists. So this must not promise that another
          sign-in will work — for an orphaned account none will, and a rider
          told to go and find one would hunt for something unreachable. Name
          what is true of both, and who can actually release the address.
        */
        return "Another GRIDGO account already holds this email. Sign out and try your other sign-in if you have one — otherwise Operations has to release the address before you can apply.";
      case "application_already_exists":
        return "Your application is already on file. Sign out and sign back in to see where it stands.";
      case "invalid_password":
        return PASSWORD_RULE;
      case "invalid_email":
        return "Enter a complete email address.";
      case "name_required":
        return "Enter the name this account belongs to.";
      case "phone_required":
        return "Enter a number Operations can reach you on.";
      case "invalid_rider_profile":
        return "Fill in your vehicle, plate number and licence number.";
      case "invitation_required":
        return "This server is not taking public rider applications. Open the invitation sent by Operations.";
      case "app_update_required":
        return "Update GRIDGO to do this step. Your trip stays as it is.";
      // Play tester opt-in (gridgo-api `docs/PLAY_OPTIN_API.md`).
      case "invalid_gmail":
        return "Enter the Gmail you use on Google Play.";
      case "google_group_unavailable":
        return "Google did not answer. Try again in a moment.";
      case "group_not_configured":
        return "The tester list is not open yet. Try again later.";
      case "campaign_not_available":
        return "Testing on Google Play is closed for now.";
      case "install_not_reported":
        return "Try again in a moment.";
      case "gmail_not_confirmed":
        return "Confirm your Gmail first.";
      case "group_step_required":
        return "Join the tester group first.";
      // `uploadFile` (gridgo-client#497 copy, in the rider's words).
      case "upload_stalled":
      case "upload_network":
        return "The connection dropped while sending. Your photo is kept — tap Try again.";
      case "upload_timeout":
        return "Sending took too long. Your photo is kept — tap Try again.";
      case "upload_unconfirmed":
        return "Sent, but GRIDGO did not confirm it. Tap Try again — the same photo is sent.";
      case "upload_cancelled":
        return "Sending was stopped. Tap Try again to send the same photo.";
      case "dispatch_proof_route_retired":
      case "payment_route_retired":
        return "This app is out of date for the current GRIDGO process. Update it before taking more work.";
      default:
        break;
    }
    const refusal = riderRefusal(code, errorBody(error));
    if (refusal) return refusal.message;
    if (error.status >= 500) {
      return `${fallback} If it keeps happening, tell Operations the server is failing.`;
    }
    return isInternalCode(code) ? fallback : code;
  }
  if (error instanceof Error && error.message && !isInternalCode(error.message)) {
    return error.message;
  }
  return fallback;
}

function errorBody(error: ApiError): Record<string, unknown> {
  return typeof error.body === "object" && error.body ? (error.body as Record<string, unknown>) : {};
}

/**
 * A refusal on a trip screen: the sentence, and the step that fixes it.
 *
 * Reads the code from an API refusal or from an upload that failed on attach
 * (`lib/attachments.ts` tags those with `code`). Every documented rider code
 * says what happened and what to do next (`lib/riderRefusals.ts`); anything
 * else falls back to `apiErrorMessage` with no step to offer.
 */
export function tripRefusal(error: unknown, fallback: string): RiderRefusal {
  const tagged = error instanceof Error ? (error as Error & { code?: unknown }).code : undefined;
  const code = apiErrorCode(error) ?? (typeof tagged === "string" ? tagged : null);
  const refusal = riderRefusal(code, error instanceof ApiError ? errorBody(error) : {});
  return refusal ?? { message: apiErrorMessage(error, fallback), step: null };
}

/** Authorized file metadata and fresh signed links; never persist signed URLs. */
export async function getFile(fileId: string): Promise<StoredFile> {
  const result = await request<{ file: StoredFile }>(`/files/${encodeURIComponent(fileId)}`);
  return result.file;
}

export async function getDownloadUrl(fileId: string): Promise<DownloadUrl> {
  return request(`/files/${encodeURIComponent(fileId)}/download-url`);
}

export type SupportChatPartyRole = "client" | "supplier" | "rider";
export type SupportChatSenderRole = SupportChatPartyRole | "ops_admin" | "super_admin";

export type SupportChatThread = {
  id: string;
  partyUserId: string;
  partyRole: SupportChatPartyRole;
  partyName?: string | null;
  partyEmail?: string | null;
  lastMessageAt?: string | null;
  lastMessagePreview?: string | null;
  lastMessageSenderRole?: SupportChatSenderRole | null;
  unreadCount: number;
  createdAt: string;
  updatedAt: string;
};

export type SupportChatAttachment = {
  fileId: string;
  contentType?: string | null;
  originalFilename?: string | null;
};

export type SupportChatMessage = {
  id: string;
  threadId: string;
  senderUserId: string;
  senderRole: SupportChatSenderRole;
  senderName?: string | null;
  senderImageUrl?: string | null;
  body: string;
  attachments?: SupportChatAttachment[];
  createdAt: string;
  mine: boolean;
};

export async function getSupportChatMe(): Promise<{
  threads?: SupportChatThread[];
  thread: SupportChatThread | null;
  messages: SupportChatMessage[];
  unreadCount?: number;
}> {
  return request("/support-chat/me");
}

export async function getSupportChatThread(
  threadId: string,
  filters?: { q?: string; media?: boolean },
): Promise<{
  thread: SupportChatThread;
  messages: SupportChatMessage[];
}> {
  const params = new URLSearchParams();
  if (filters?.q?.trim()) params.set("q", filters.q.trim());
  if (filters?.media) params.set("media", "1");
  const query = params.toString();
  return request(
    `/support-chat/threads/${encodeURIComponent(threadId)}${query ? `?${query}` : ""}`,
  );
}

export async function openSupportChatThread(): Promise<{ thread: SupportChatThread }> {
  return request("/support-chat/me/threads", {
    method: "POST",
    body: JSON.stringify({}),
  });
}

export async function sendSupportChatMessage(
  body: string,
  threadId?: string,
  options?: { attachmentFileIds?: string[] },
): Promise<{
  thread: SupportChatThread;
  message: SupportChatMessage;
}> {
  return request("/support-chat/me/messages", {
    method: "POST",
    body: JSON.stringify({
      body,
      ...(threadId ? { threadId } : {}),
      ...(options?.attachmentFileIds?.length
        ? { attachmentFileIds: options.attachmentFileIds }
        : {}),
    }),
  });
}

export async function deleteSupportChatThread(threadId: string): Promise<void> {
  await request(`/support-chat/threads/${encodeURIComponent(threadId)}`, {
    method: "DELETE",
  });
}

export async function markSupportChatRead(threadId?: string): Promise<{
  thread: SupportChatThread | null;
  unreadCount?: number;
}> {
  if (threadId) {
    return request(`/support-chat/threads/${encodeURIComponent(threadId)}/read`, {
      method: "PATCH",
      body: JSON.stringify({}),
    });
  }
  return request("/support-chat/me/read", { method: "PATCH", body: JSON.stringify({}) });
}

// ---------------------------------------------------------------------------
// Legal documents, consent and privacy requests
//
// gridgo-api `docs/LEGAL_API.md` is the contract. The library is public: the
// apply form reads it before an account exists. Every acceptance carries the
// exact version IDs read here, never a hard-coded "version 1".
// ---------------------------------------------------------------------------

/** The consent protocol this build speaks. Any other value is refused. */
export const LEGAL_CONSENT_VERSION = 1;

export type LegalAudience = "all" | "client" | "supplier" | "rider" | "staff";

export type LegalVersion = {
  /** Opaque version ID — what an acceptance names. */
  id: string;
  /** The stable slot, e.g. `rider-agreement`. */
  documentId: string;
  version: number;
  title: string;
  audience: LegalAudience | string;
  /** Plain text. Never rendered as HTML. */
  text: string;
  pdfFileId?: string | null;
  pdfUrl?: string | null;
  effectiveAt: string;
  publishedAt?: string | null;
  placeholder: boolean;
  material: boolean;
  penalties?: boolean;
  changeSummary?: string | null;
  status: "placeholder" | "live" | string;
};

export type LegalPending = {
  blocking: boolean;
  pending: LegalVersion[];
  notices: LegalVersion[];
};

/** Who is agreeing from where: caller-reported, never a hardware identity. */
export type LegalAcceptanceContext = { app: string; device: string };

export type EnrollmentConsentBody = LegalAcceptanceContext & {
  accepted: true;
  versionIds: string[];
  method: "checkbox";
  /** Rider accounts are for people 18 and over: a rider never declares junior. */
  junior: false;
  marketing: boolean;
};

export async function listLegalDocuments(
  audience: LegalAudience = "rider",
): Promise<LegalVersion[]> {
  const result = await request<{ documents: LegalVersion[] }>(
    `/legal/documents?audience=${encodeURIComponent(audience)}`,
  );
  return result.documents ?? [];
}

export async function getLegalVersion(versionId: string): Promise<LegalVersion> {
  const result = await request<{ document: LegalVersion }>(
    `/legal/versions/${encodeURIComponent(versionId)}`,
  );
  return result.document;
}

export function getLegalVersionPdf(
  versionId: string,
): Promise<{ url: string; expiresAt: string; expiresInSeconds: number }> {
  return request(`/legal/versions/${encodeURIComponent(versionId)}/pdf`);
}

export function getLegalPending(): Promise<LegalPending> {
  return request<LegalPending>("/me/legal/pending");
}

export function acceptLegalVersions(
  versionIds: string[],
  context: LegalAcceptanceContext,
): Promise<LegalPending & { recorded: number }> {
  return request("/me/legal/accept", {
    method: "POST",
    body: JSON.stringify({
      accepted: true,
      versionIds,
      method: "blocking_screen",
      ...context,
    }),
  });
}

export type PrivacyRequestKind = "access" | "correction" | "deletion";

export type PrivacyRequest = {
  id: string;
  kind: PrivacyRequestKind | string;
  status: "pending" | "in_progress" | "completed" | "rejected" | string;
  details?: string | null;
  resolution?: string | null;
  requestedAt: string;
  dueAt: string;
  updatedAt?: string | null;
};

/**
 * See my data, Correct my data and Delete my account all land here: a manual
 * queue Operations answer by hand. Nothing is exported, edited or deleted by
 * the request itself.
 */
export async function createPrivacyRequest(
  kind: PrivacyRequestKind,
  details?: string,
): Promise<PrivacyRequest> {
  const trimmed = details?.trim();
  const result = await request<{ request: PrivacyRequest }>("/me/privacy-requests", {
    method: "POST",
    body: JSON.stringify({ kind, confirmed: true, ...(trimmed ? { details: trimmed } : {}) }),
  });
  return result.request;
}

export async function listPrivacyRequests(): Promise<PrivacyRequest[]> {
  const result = await request<{ requests: PrivacyRequest[] }>("/me/privacy-requests");
  return result.requests ?? [];
}

/**
 * The account deletion request Sign in with Apple's disconnect hangs off
 * (gridgo-api `docs/APPLE_REVOCATION_API.md`). The privacy request above is
 * still what this app files and shows; this one is filed beside it only on an
 * Apple-linked iPhone, because the revocation route refuses without it.
 * Idempotent: a repeat answers the same `202`.
 */
export async function fileAccountDeletionRequest(): Promise<void> {
  await request("/me/account-deletion-request", {
    method: "POST",
    body: JSON.stringify({ confirmed: true }),
    holdUnauthorized: true,
  });
}

export type AppleRevocation = {
  clientId: string;
  status: "revoked" | "retry_required" | string;
  attemptedAt?: string | null;
  revokedAt: string | null;
  error: string | null;
};

/** A revocation answer, with the deletion request its attempt belongs to. */
export type AppleRevocationAnswer = AppleRevocation & {
  /** A replayed code answers for the request it was first sent for. */
  requestId?: string | null;
};

export type PendingAccountDeletion = {
  id: string;
  /** Latest attempt per bundle. Empty means unknown, not "not required". */
  appleRevocations?: AppleRevocation[] | null;
};

/**
 * This account's pending deletion request and its recorded Apple attempts,
 * read before Apple is ever asked for a new code: a bundle already revoked
 * must not be authorized again.
 */
export async function getAccountDeletionRequest(): Promise<PendingAccountDeletion | null> {
  const result = await request<{ request: PendingAccountDeletion | null }>(
    "/me/account-deletion-request",
    { holdUnauthorized: true },
  );
  return result.request ?? null;
}

/**
 * Hand GRIDGO a fresh Apple authorization code to revoke. The code is single
 * use and never stored or logged here; sending the same code again replays the
 * recorded result instead of spending it twice.
 */
export async function revokeAppleAuthorization(
  clientId: string,
  authorizationCode: string,
): Promise<AppleRevocationAnswer | null> {
  const result = await request<{ requestId?: string; appleRevocation?: AppleRevocation }>(
    "/me/account-deletion-request/apple-revocation",
    {
      method: "POST",
      body: JSON.stringify({ confirmed: true, clientId, authorizationCode }),
      holdUnauthorized: true,
    },
  );
  return result.appleRevocation ? { ...result.appleRevocation, requestId: result.requestId ?? null } : null;
}

// ---------------------------------------------------------------------------
// Google Play closed-test opt-in. Contract: gridgo-api `docs/PLAY_OPTIN_API.md`.
// A Gmail confirmation and telemetry only: nothing here touches a job, an
// offer, a trip or pay. `lib/playOptIn.ts` owns what the rider sees.
// ---------------------------------------------------------------------------

export type PlayOptInStep = "confirm_gmail" | "join_group" | "open_optin" | "install_from_play" | "opted_in";
export type PlayOptInPlatform = "android" | "ios" | "web";
/** The APK reports `sideload`; device registration keeps its own `apk` value. */
export type PlayOptInChannel = "play" | "sideload";
export type PlayOptInEvent = "shown" | "tapped" | "dismissed" | "group_opened" | "optin_opened";

export type PlayOptInState = {
  app: string;
  show: boolean;
  step: PlayOptInStep;
  gmailSuggestion: string | null;
  /** `automatic`: GRIDGO adds the Gmail to the tester group. `link`: the rider joins it. */
  groupMode: "automatic" | "link";
  campaignEnabled: boolean;
  optInUrl: string;
  groupJoinUrl: string | null;
  target: number;
  optedIn: boolean;
  dismissCount: number;
  playStoreUrl: string;
};

/** Where and how this install runs; sent on every opt-in call. */
export type PlayOptInInstall = { platform: PlayOptInPlatform; channel: PlayOptInChannel };

/** Also this install's report: an Android `play` read records the rider as opted in. */
export async function getPlayOptIn(install: PlayOptInInstall): Promise<PlayOptInState> {
  return request<PlayOptInState>(`/me/play-optin?app=rider&platform=${install.platform}&channel=${install.channel}`);
}

/** `googleAccount` is the rider's own word that a non-Gmail address is a Google account. */
export async function confirmPlayOptInGmail(
  install: PlayOptInInstall,
  email: string,
  googleAccount: boolean,
): Promise<PlayOptInState> {
  return request<PlayOptInState>("/me/play-optin/confirm-gmail", {
    method: "POST",
    body: JSON.stringify({ app: "rider", ...install, email, ...(googleAccount ? { googleAccount: true } : {}) }),
  });
}

/** `dismissed` counts once per call on GRIDGO: never retry it. */
export async function reportPlayOptInEvent(install: PlayOptInInstall, type: PlayOptInEvent): Promise<void> {
  await request<{ ok: true }>("/me/play-optin/event", {
    method: "POST",
    body: JSON.stringify({ app: "rider", ...install, type }),
  });
}
