/**
 * City-map helpers for the Map tab.
 *
 * Trip maps stay on pickup / drop-off / route. This file is the browse
 * envelope: shop pins, the office pin, a camera, and the one message a pin
 * tap sends back.
 */

import type { Order } from "@/lib/api";
import { GRIDGO_OFFICE_PLACE_ID, type DirectoryShop } from "@/lib/directoryShops";
import type { LatLng } from "@/lib/geo";
import type { MapPlace, MapView } from "@/lib/mapHtml";
import { chipSize, type GroupablePin } from "@/lib/pinGroups";

/** Camera used when the rider recenters before a GPS fix arrives. */
export const DAVAO_MAP_CENTER: LatLng = { lat: 7.1907, lng: 125.4553 };
export const DAVAO_MAP_ZOOM = 13;

export type BrowseMapTap =
  | { type: "place"; id: string }
  /** A same-building group whose fan would not fit: list these shops instead. */
  | { type: "group"; ids: string[] };

export function shopsToMapPlaces(
  shops: readonly DirectoryShop[],
  badges: Readonly<Record<string, number>> = {},
): MapPlace[] {
  return shops.map((shop) => ({
    id: shop.id,
    name: shop.name,
    lat: shop.lat,
    lng: shop.lng,
    kind: shop.kind === "office" ? "office" : "shop",
    ...(badges[shop.id] ? { badge: badges[shop.id] } : {}),
  }));
}

/** Pin the office for paid redelivery even though the original supplier is still on the order. */
export function pickupPlaceId(order: Pick<Order, "supplierId" | "activeTrip">) {
  return order.activeTrip?.kind === "redelivery" ? GRIDGO_OFFICE_PLACE_ID : order.supplierId;
}

/** Count the offer and the job in hand once per order at the actual pickup. */
export function shopOrderBadges(
  orders: readonly (Pick<Order, "id" | "supplierId" | "activeTrip"> | null | undefined)[],
): Record<string, number> {
  const seen = new Set<string>();
  const badges: Record<string, number> = {};
  for (const order of orders) {
    if (!order || seen.has(order.id)) continue;
    const id = pickupPlaceId(order);
    if (!id) continue;
    seen.add(order.id);
    badges[id] = (badges[id] ?? 0) + 1;
  }
  return badges;
}

/**
 * The map's places as `lib/pinGroups.ts` reads them, index for index: shop
 * pins can group; GRIDGO Office never does, and nor does the shop an offer's
 * pickup marker already stands for (`pickupId`), which is drawn over it. Rider pins show no price or open
 * state, so their label is empty and a group says "shops".
 */
export function groupablePlaces(
  places: readonly MapPlace[],
  selectedId: string | null,
  pickupId: string | null = null,
): GroupablePin[] {
  return places.map((place) => ({
    id: place.id,
    lat: place.lat,
    lng: place.lng,
    label: "",
    open: true,
    name: place.name,
    kind: place.kind ?? "shop",
    selected: selectedId != null && place.id === selectedId,
    ...(place.badge ? { badge: place.badge } : {}),
    ...(place.kind === "office" || (pickupId != null && place.id === pickupId) ? { alone: true } : {}),
  }));
}

/**
 * What an offer's two stop markers cover on screen, px [width, height, dy]:
 * the teardrop and the caption the page draws under it (`m.pickupLabel ||
 * 'Shop'`), at the phone's text scale. A fan must not open over either.
 */
export function stopSizes(
  pickupLabel: string,
  dropoffLabel: string,
  textScale = 1,
): { pickup: [number, number, number]; dropoff: [number, number, number] } {
  const size = (caption: string): [number, number, number] => {
    const box = chipSize({ caption }, Math.max(1, textScale));
    return [Math.round(box.width), Math.round(box.height), Math.round(box.dy)];
  };
  return { pickup: size(pickupLabel || "Shop"), dropoff: size(dropoffLabel || "Client") };
}

/** The locate button's row over the panel: 48pt and 12pt under it. */
export const LOCATE_ROW = 60;

/**
 * The tallest a building's list may be: what the map screen leaves between
 * the top strip and the locate button, less the list's own 12pt margin and a
 * 12pt gap under the strip. It scrolls past that rather than covering them.
 */
export function groupListHeight(screen: number, top: number, panel: number): number {
  if (!(screen > 0)) return 240;
  return Math.max(120, screen - top - panel - LOCATE_ROW - 24);
}

export function viewOn(point: LatLng, zoom = 15): MapView {
  return { lat: point.lat, lng: point.lng, zoom };
}

/** First time Map opens: you, if GPS is already there; otherwise the city. */
export function firstOpenView(
  here: LatLng | null,
  fallback: LatLng,
  fallbackZoom: number,
): MapView {
  return here ? viewOn(here, 15) : viewOn(fallback, fallbackZoom);
}

export function parseBrowseMapMessage(raw: string): BrowseMapTap | null {
  try {
    const value = JSON.parse(raw) as { type?: unknown; id?: unknown; ids?: unknown };
    if (value.type === "group" && Array.isArray(value.ids) && value.ids.length > 0 && value.ids.length <= 500) {
      const ids = (value.ids as unknown[]).filter((id): id is string => typeof id === "string" && id.trim().length > 0);
      return ids.length === value.ids.length ? { type: "group", ids } : null;
    }
    if (value.type !== "place" || typeof value.id !== "string" || !value.id.trim()) {
      return null;
    }
    return { type: "place", id: value.id };
  } catch {
    return null;
  }
}
