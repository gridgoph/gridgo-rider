import type { Order, PickupCountItem, ProductionItem } from "@/lib/api";
import { QUANTITY_UNAVAILABLE } from "@/lib/dispatchOffer";

export type SpecValue = { label: string; value: string };

export type ProductionSpecOptions = {
  /** Tester-only design preview flag (`useDesignPreview`). Ordinary accounts keep the released behavior. */
  preview?: boolean;
  /** Physical pieces per line (`order.pickupCountItems`); `null` when the server has no safe count for the order. */
  pickupCountItems?: readonly PickupCountItem[] | null;
};

export function readableSpec(value: string): string {
  return value.replace(/_/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").trim();
}

function positiveSafeInt(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : null;
}

function formatPieces(count: number): string {
  return count === 1 ? "1 piece" : `${count.toLocaleString("en-PH")} pieces`;
}

function formatPacks(packs: number, packQty: number): string {
  const packWord = packs === 1 ? "1 pack" : `${packs.toLocaleString("en-PH")} packs`;
  return `${packWord} of ${packQty.toLocaleString("en-PH")}`;
}

/**
 * A trial product line in an enrolled account. Only the server's marker says so:
 * scan and copy, regular listings and older quotes are priced by `whole_job` too.
 */
export function showsConfirmedCount(item: ProductionItem, preview: boolean): boolean {
  return preview && item.confirmedProduct === true;
}

function releasedQuantityRows(item: ProductionItem): SpecValue[] {
  const rows: SpecValue[] = [{ label: "Quantity", value: String(item.quantity) }];
  if (item.pricingUnit) rows.push({ label: "Unit", value: readableSpec(item.pricingUnit) });
  if (item.packageQty) rows.push({ label: "Pack size", value: String(item.packageQty) });
  return rows;
}

/** The counter count for one line, or "Quantity unavailable". Never the raw line quantity. */
function confirmedQuantityRows(item: ProductionItem, pickupCountItems: ProductionSpecOptions["pickupCountItems"]): SpecValue[] {
  const unavailable = [{ label: "Quantity", value: QUANTITY_UNAVAILABLE }];
  const matches = (pickupCountItems ?? []).filter((entry) => entry.lineItemId === item.id);
  const expected = matches.length === 1 ? positiveSafeInt(matches[0].expectedQuantity) : null;
  if (expected == null) return unavailable;
  if (item.packageQty == null) return [{ label: "Quantity", value: formatPieces(expected) }];
  const packQty = positiveSafeInt(item.packageQty);
  if (packQty == null || packQty < 2 || expected % packQty !== 0) return unavailable;
  return [
    { label: "Quantity", value: formatPacks(expected / packQty, packQty) },
    { label: "Total pieces", value: formatPieces(expected) },
  ];
}

/** Production values only. Money and evidence never become specification rows. */
export function productionSpecRows(item: ProductionItem, options?: ProductionSpecOptions): SpecValue[] {
  const rows = showsConfirmedCount(item, options?.preview === true)
    ? confirmedQuantityRows(item, options?.pickupCountItems)
    : releasedQuantityRows(item);
  const measurement = item.measurement;
  if (measurement) {
    if (measurement.pages != null) rows.push({ label: "Pages", value: String(measurement.pages) });
    for (const [key, label] of [["widthMilli", "Width"], ["heightMilli", "Height"], ["lengthMilli", "Length"]] as const) {
      const value = measurement[key];
      if (value != null) rows.push({ label, value: `${value / 1000}${measurement.unit ? ` ${measurement.unit}` : " (unit not recorded)"}` });
    }
  }
  for (const [key, value] of Object.entries(item.structuredSpec ?? {})) {
    if (/price|cost|amount|payment|commission|settlement|receipt|file|token|secret/i.test(key)) continue;
    const text = typeof value === "string" ? readableSpec(value) : typeof value === "number" ? String(value) : typeof value === "boolean" ? (value ? "Yes" : "No") : null;
    if (!text) continue;
    const label = readableSpec(key);
    rows.push({ label: label.charAt(0).toUpperCase() + label.slice(1), value: text });
  }
  for (const option of item.options ?? []) {
    if (option.label) rows.push({ label: option.groupName || "Selected option", value: option.label });
  }
  return rows;
}

export function orderProductionItems(order: Pick<Order, "id" | "title" | "quantity" | "size" | "material" | "finish" | "productionItems">): ProductionItem[] {
  if (order.productionItems?.length) return order.productionItems;
  return [{ id: order.id, itemName: order.title, quantity: order.quantity, pricingUnit: null, packageQty: null, measurement: null,
    structuredSpec: { size: order.size, material: order.material, finish: order.finish }, options: [], artworkFileId: null, mockupFileId: null }];
}
