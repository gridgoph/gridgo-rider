import { isHomePrinter } from "@/lib/homePrinter";
import type { Order, ProductionItem } from "@/lib/api";

/**
 * The one offer a rider is looking at, and how long it has left.
 *
 * gridgo-api `docs/RIDER_MAP_HOME_API.md` is the contract: each rider holds at
 * most one unaccepted, exclusive reservation with a snapshotted countdown, and
 * the server refuses it at its expiry instant. The countdown here is a reading
 * of the server's clock, not the phone's — a phone a minute fast would
 * otherwise hide a live offer, and one a minute slow would offer a dead one.
 *
 * Pure, so the countdown and the choice of offer can be tested without a map.
 */

/** Milliseconds to add to this phone's clock to read the server's. */
export function serverClockOffsetMs(serverTime: string | null, receivedAtMs: number): number {
  if (!serverTime) return 0;
  const server = Date.parse(serverTime);
  return Number.isFinite(server) ? server - receivedAtMs : 0;
}

/**
 * The job this rider may accept right now, or null.
 *
 * On an exclusive-offer API that is the one `ready_for_dispatch` job whose
 * `dispatchOffer` is `offered` to this rider and not yet expired by the
 * server's clock. An older API with no `dispatchOffer` at all keeps its shared
 * pool, so its newest open job stands in as the one offer.
 */
export function currentOffer(
  offers: readonly Order[],
  riderId: string | null,
  serverNowMs: number,
): Order | null {
  const open = openOffers(offers);
  if (!open.some(isTimed)) {
    return [...open].sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))[0] ?? null;
  }
  return liveOffers(offers, riderId, serverNowMs)[0] ?? null;
}

/**
 * Every offer still open to this rider, by the same rule as `currentOffer`,
 * which draws the first of them. An offer missing from this list has ended:
 * expired, taken, declined or withdrawn.
 */
export function liveOffers(
  offers: readonly Order[],
  riderId: string | null,
  serverNowMs: number,
): Order[] {
  const open = openOffers(offers);
  const timed = open.filter(isTimed);
  if (!timed.length) return open;
  return timed.filter((order) => {
    const offer = order.dispatchOffer;
    if (offer?.status !== "offered") return false;
    if (riderId && offer.riderId && offer.riderId !== riderId) return false;
    const expires = offer.expiresAt ? Date.parse(offer.expiresAt) : NaN;
    return Number.isFinite(expires) && expires > serverNowMs;
  });
}

function openOffers(offers: readonly Order[]): Order[] {
  return offers.filter((order) => order.state === "ready_for_dispatch" && !order.riderId);
}

function isTimed(order: Order): boolean {
  return order.dispatchOffer != null;
}

/**
 * Whole seconds left on the offer, never below zero and never above the
 * countdown the server snapshotted. Null for an untimed (older API) offer.
 */
export function offerSecondsLeft(order: Order, serverNowMs: number): number | null {
  const offer = order.dispatchOffer;
  if (!offer?.expiresAt) return null;
  const expires = Date.parse(offer.expiresAt);
  if (!Number.isFinite(expires)) return null;
  const left = Math.max(0, Math.ceil((expires - serverNowMs) / 1000));
  const cap = offer.timeoutSeconds;
  return typeof cap === "number" && cap > 0 ? Math.min(left, cap) : left;
}

/** How much of the countdown remains, 0–1, for the draining bar. */
export function offerFractionLeft(order: Order, serverNowMs: number): number | null {
  const left = offerSecondsLeft(order, serverNowMs);
  const total = order.dispatchOffer?.timeoutSeconds;
  if (left == null || typeof total !== "number" || total <= 0) return null;
  return Math.min(1, Math.max(0, left / total));
}

/** "0:18" — minutes and seconds, the way a countdown is read at a glance. */
export function countdownLabel(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

/** What a screen reader says, once the number is worth saying. */
export function countdownSpoken(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  return whole === 1 ? "1 second left to accept" : `${whole} seconds left to accept`;
}

/**
 * The shop-to-drop-off distance, from the order's stored figure.
 *
 * Straight-line metres the delivery fee was banded from — never a road
 * distance and never a travel time. The API has no routing provider
 * (`durationSeconds` is always null), so this app does not invent one.
 */
export function offerDistanceMetres(order: Order): number | null {
  if (order.activeTrip?.kind === "redelivery") return null; // The stored distance starts at the original shop.
  const metres = order.travelEstimate?.distanceMeters ?? order.deliveryDistanceMeters ?? null;
  return typeof metres === "number" && Number.isFinite(metres) && metres >= 0 ? metres : null;
}

export function offerDistanceLabel(order: Order): string | null {
  const metres = offerDistanceMetres(order);
  if (metres == null) return null;
  // A home printer's figure is already rounded up to 500 m by the server, so
  // it is said as "about" and never re-rounded into false precision.
  if (isHomePrinter(order) || order.travelEstimate?.distanceApproximate) {
    const about = metres < 1000 ? `${metres} m` : `${Number((metres / 1000).toFixed(1))} km`;
    return `About ${about} from pickup to drop-off`;
  }
  const amount = metres < 1000 ? `${Math.max(100, Math.round(metres / 100) * 100)} m` : `${(metres / 1000).toFixed(1)} km`;
  return `${amount} from shop to drop-off`;
}

export type CargoLine = { key: string; description: string; quantity: number | null };

function positiveSafeInt(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : null;
}

/** What the rider will carry, line by line, with the order title as the fallback on legacy offers. */
export function cargoLines(order: Order): CargoLine[] {
  const summary = order.cargoSummary;
  if (summary != null) {
    const named: CargoLine[] = [];
    for (const line of summary.lines ?? []) {
      if (line.quantity === 0) continue;
      const qty = positiveSafeInt(line.quantity);
      named.push({
        key: line.lineItemId,
        description: line.description?.trim() || order.title,
        quantity: qty,
      });
    }
    return named;
  }
  const fallback = positiveSafeInt(order.quantity);
  return fallback != null ? [{ key: order.id, description: order.title, quantity: fallback }] : [];
}

function validCargoQuantity(order: Pick<Order, "quantity" | "cargoSummary">): number | null {
  const summary = order.cargoSummary;
  if (summary != null) {
    const lines = summary.lines ?? [];
    if (summary.totalQuantity === null) return null;
    if (lines.some((line) => line.quantity === null || (line.quantity !== 0 && positiveSafeInt(line.quantity) == null))) {
      return null;
    }
    if (summary.totalQuantity !== undefined) return positiveSafeInt(summary.totalQuantity);
    let sum = 0;
    for (const line of lines) {
      const qty = positiveSafeInt(line.quantity);
      if (qty == null) continue;
      if (sum + qty > Number.MAX_SAFE_INTEGER) return null;
      sum += qty;
    }
    return sum > 0 ? sum : null;
  }
  return positiveSafeInt(order.quantity);
}

function isPackLine(item: Pick<ProductionItem, "pricingUnit" | "packageQty">): boolean {
  return (
    item.pricingUnit === "per_package"
    || item.pricingUnit === "per_pack"
    || positiveSafeInt(item.packageQty) != null
  );
}

function cargoUnit(order: Partial<Pick<Order, "cargoSummary" | "productionItems">>): "pack" | "piece" | "item" {
  const items = order.productionItems ?? [];
  if (!items.length) return "piece";
  const summaryIds = new Set(
    (order.cargoSummary?.lines ?? [])
      .filter((line) => positiveSafeInt(line.quantity) != null)
      .map((line) => line.lineItemId),
  );
  const relevant = summaryIds.size ? items.filter((item) => summaryIds.has(item.id)) : items;
  if (!relevant.length) return "piece";
  const packCount = relevant.filter(isPackLine).length;
  if (packCount === 0) return "piece";
  if (packCount === relevant.length) return "pack";
  return "item";
}

function formatCargoCount(quantity: number | null | undefined, unit: "pack" | "piece" | "item" = "piece"): string | null {
  const safe = positiveSafeInt(quantity);
  if (safe == null) return null;
  const formatted = safe.toLocaleString("en-PH");
  if (unit === "pack") return safe === 1 ? "1 pack" : `${formatted} packs`;
  if (unit === "item") return safe === 1 ? "1 item" : `${formatted} items`;
  return safe === 1 ? "1 piece" : `${formatted} pieces`;
}

/** "12 pieces" or "3 packs" across every line, or null when nothing is counted. */
export function cargoTotalLabel(order: Order): string | null {
  return formatCargoCount(validCargoQuantity(order), cargoUnit(order));
}

/** "1 piece", "12 pieces", or null for no usable count. */
export function piecesLabel(quantity: number | null | undefined): string | null {
  return formatCargoCount(quantity, "piece");
}

/**
 * The offer card's spec line: size, material and how many, with only the
 * parts the order has. Prefers a valid `cargoSummary` count over placeholder
 * `order.quantity` (e.g. whole-job `1`), labels packs when existing line metadata
 * marks pack units, and falls back to `order.quantity` on older offers.
 */
export function offerSpecLine(
  order: Pick<Order, "size" | "material" | "quantity"> & Partial<Pick<Order, "cargoSummary" | "productionItems">>,
): string | null {
  const count = formatCargoCount(validCargoQuantity(order), cargoUnit(order));
  const parts = [order.size?.trim(), order.material?.trim(), count].filter(Boolean);
  return parts.length ? parts.join(" · ") : null;
}

/** The id to send with Accept or Decline, when the server issued one. */
export function offerIdOf(order: Order): string | null {
  return order.dispatchOffer?.status === "offered" && order.dispatchOffer.id ? order.dispatchOffer.id : null;
}
