import { groupablePlaces } from "@/lib/browseMap";
import { GRIDGO_OFFICE } from "@/lib/gridgoOffice";
import type { MapPlace } from "@/lib/mapHtml";
import { projectPoint, type GroupablePin } from "@/lib/pinGroups";

/**
 * Shops as the rider's Map tab pins them, for the pin-grouping tests and
 * screenshots: three in one building, two in another, a pair on the same
 * street, a few on their own, and GRIDGO Office. Test names only; the
 * coordinates are public campus spots in Davao. Same layout as
 * gridgo-client's `test/pinGroupFixtures.ts`, so the two maps are checked on
 * the same ground.
 */
export const UM_MATINA = { lat: 7.06555, lng: 125.59595 };
export const UM_BOLTON = { lat: 7.07131, lng: 125.61284 };

export function place(id: string, at: { lat: number; lng: number }, overrides: Partial<MapPlace> = {}): MapPlace {
  return { id, name: `Test ${id}`, lat: at.lat, lng: at.lng, kind: "shop", ...overrides };
}

/** A shop pin as `lib/pinGroups.ts` reads it. */
export function pin(id: string, at: { lat: number; lng: number }, overrides: Partial<GroupablePin> = {}): GroupablePin {
  return { ...groupablePlaces([place(id, at)], null)[0], ...overrides };
}

/** Three shops in one building (UM Matina): no zoom ever separates them. */
export const MATINA_SHOPS = [place("matina_a", UM_MATINA), place("matina_b", UM_MATINA), place("matina_c", UM_MATINA)];

/** Two shops in one building (UM Bolton), one with an order waiting for this rider. */
export const BOLTON_SHOPS = [place("bolton_a", UM_BOLTON, { badge: 1 }), place("bolton_b", UM_BOLTON)];

/** Two shops about 120 m apart on one street: one pin at the default zoom, two pins a few zooms in. */
export const STREET_PAIR = [place("street_a", { lat: 7.09, lng: 125.6 }), place("street_b", { lat: 7.09, lng: 125.6011 })];

/** Shops far from everything: never grouped at the default zoom. */
export const LONE_SHOPS = [place("lone_north", { lat: 7.1, lng: 125.62 }), place("lone_east", { lat: 7.08, lng: 125.64 })];

/** GRIDGO Office (`lib/gridgoOffice.ts` pin): never grouped. */
export const OFFICE = place("gridgo-office", GRIDGO_OFFICE, { name: "GRIDGO Office", kind: "office" });

export const MAP_FIXTURE: MapPlace[] = [...MATINA_SHOPS, ...BOLTON_SHOPS, ...STREET_PAIR, ...LONE_SHOPS];

/** The same shops as `lib/pinGroups.ts` reads them, nothing selected. */
export const PIN_FIXTURE: GroupablePin[] = groupablePlaces(MAP_FIXTURE, null);

/** The fit the map opens on for this fixture: zoom 14 over Davao. */
export const DEFAULT_ZOOM = 14;

/** `count` shops scattered over downtown Davao, for timing the grouping. */
export function scatteredPlaces(count: number): MapPlace[] {
  let seed = 7;
  const next = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  return Array.from({ length: count }, (_, index) => place(`shop_${index}`, { lat: 7.04 + next() * 0.08, lng: 125.56 + next() * 0.1 }));
}

/** The point `dx`, `dy` screen pixels from `at` at a zoom (east and south positive), for "4px south at zoom 18". */
export function pixelsFrom(at: { lat: number; lng: number }, dx: number, dy: number, zoom: number): { lat: number; lng: number } {
  const scale = 256 * 2 ** zoom;
  const p = projectPoint(at.lat, at.lng, zoom);
  const x = p.x + dx;
  const y = p.y + dy;
  const n = Math.PI - (2 * Math.PI * y) / scale;
  return { lat: (180 / Math.PI) * Math.atan(Math.sinh(n)), lng: (x / scale) * 360 - 180 };
}
