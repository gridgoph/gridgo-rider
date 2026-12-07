/**
 * Map pins that would sit on top of each other become one numbered pin
 * ("3 · shops"); a tap zooms in until they come apart, and shops that never
 * come apart (one building) fan out round their spot, or are listed when a
 * fan would not fit on the screen.
 *
 * Pure: no React Native, no DOM, no Leaflet. Ported from gridgo-client
 * `lib/pinGroups.ts` (gridgo-client#565) and kept the same wherever it can be,
 * so the two apps stay in step. Deliberate differences, all because the
 * rider's shop pin is a teardrop standing on its tip rather than a price chip
 * centred on its point:
 *
 * - `chipSize` measures the rider's teardrop (`lib/mapHtml.ts`, `.pin`): 34 by
 *   48, anchored at its tip, with the order badge on its shoulder and a caption
 *   under it (the selected shop's name, or a group's "shops"). The box's centre
 *   sits `dy` above the point, and `boxesOverlap` honours that.
 * - A fan's offsets are where each fanned pin's tip stands.
 * - Pins carry `badge` (orders waiting for this rider). A group shows their sum
 *   on the same shoulder and says it.
 * - `alone` pins (GRIDGO Office) are drawn as they are and never grouped.
 * - Rider pins show no price and no open state, so a group's label is "shops".
 *   `groupFace` still reads prices and shared labels exactly as the client's
 *   does, so a future rider pin that shows one groups truthfully.
 *
 * Grouping is by on-screen overlap. In Web Mercator two points' pixel distance
 * depends on the zoom alone, not on where the map is panned, so the groups for
 * every whole zoom (Leaflet's `zoomSnap` is 1) are worked out once per set of
 * pins and a pan never regroups anything. They are built from the deepest zoom
 * outwards, merging only, so groups nest: zooming in only ever splits one.
 *
 * The selected pin is never grouped with shops that zoom can separate from
 * it, so its card's pin stays where the rider tapped it. Shops that share its
 * spot even at the deepest zoom (one building) cannot be separated, so they
 * stay one group pin at that spot, drawn selected; a tap fans or lists them
 * again. Nothing is ever drawn away from its own spot except in an open fan.
 */

/** What a pin needs for grouping: where it is, what its chip says, whether it can be grouped. */
export type GroupablePin = {
  id: string;
  lat: number;
  lng: number;
  /** The chip's own text. Rider shop pins show none (""). */
  label: string;
  open: boolean;
  /** The price the chip already shows, in minor units; null when it shows none. */
  priceMinor?: number | null;
  /** The pin whose card is open: never grouped with shops zoom can separate from it. */
  selected?: boolean;
  /** The shop's name, said when its building's group pin is the selected one, and captioned under the selected pin. */
  name?: string;
  /** The smaller, quieter "Ask price" chip (client only). */
  ask?: boolean;
  kind?: string;
  /** Information only: cannot be opened, so a group of only these is no button. */
  locationOnly?: boolean;
  /** Orders waiting at this shop for this rider: a count on the pin's shoulder. */
  badge?: number;
  /** Never grouped, never selected into a group: GRIDGO Office is not a shop pin. */
  alone?: boolean;
};

/** A pixel offset from a point, at the zoom it was worked out for. */
export type Offset = [number, number];

export type PinGroup = {
  /** Stable for the same members: their indices, sorted, joined. */
  key: string;
  /** Indices into the pins array. */
  members: number[];
  /** Where the numbered pin stands: the members' centre. */
  lat: number;
  lng: number;
  /** "shops" on the rider map; "from ₱3", "Closed", a shared label or "Not available" where pins say more. */
  label: string;
  /** No member is open: the chip is greyed. */
  closed: boolean;
  /** Every member is a home printer. */
  home: boolean;
  /** At least one member can be opened; a group of information-only pins is not a button. */
  tappable: boolean;
  /** Spoken: "3 shops here, 1 order for you, double tap to zoom". */
  title: string;
  /** The first deeper zoom at which this group splits; null when it never does (one building). */
  split: number | null;
  /** The pin's size, px, and how far its box's centre sits from its point. */
  width: number;
  height: number;
  dy: number;
  /** Orders waiting for this rider at its shops, summed. */
  badge: number;
  /** It holds the selected shop (one building): drawn in the selected style. */
  selected?: boolean;
};

/** A same-building group spread round its spot. */
export type PinFan = {
  /** Pin indices, in ring order. Includes the selected pin when it is in the building. */
  members: number[];
  /** Where each member's tip stands from the spot, px. */
  offsets: Offset[];
  /** Each member's tap target, px: [width, height, dy] (the pin plus its 44px hit area). */
  targets: [number, number, number][];
  /** The ring's whole extent from the spot, px: [left, top, right, bottom]. */
  box: [number, number, number, number];
};

export type PinGroups = {
  /** The deepest zoom worked out (the map's own limit). */
  maxZoom: number;
  /** Below this zoom the groups at `lowZoom` stand for those zooms too. */
  lowZoom: number;
  /** Groups of two or more for each zoom from `lowZoom` to `maxZoom`. */
  zooms: Record<number, PinGroup[]>;
  /**
   * For each group that never splits: its fan, or null when no ring clears
   * every target (too many shops for a phone). The map lists those instead.
   */
  fans: Record<string, PinFan | null>;
  /** Every pin's size, px: [width, height, dy], for checking what a fan would cover. */
  sizes: [number, number, number][];
};

export type PinGroupOptions = {
  /** The map's deepest zoom; OSM tiles stop at 19. */
  maxZoom?: number;
  /** The phone's text scale: a larger font makes every caption wider. */
  textScale?: number;
};

/** The deepest zoom the map draws tiles for. */
export const PIN_GROUP_MAX_ZOOM = 19;
/** Where a tap on a group that never splits takes the map before fanning it out: a building's own street. */
export const FAN_ZOOM = 18;
/** Space kept between two pins, px. */
const GAP = 4;
/** The teardrop (`.pin-head`): 34 by 48, its tip 45 down. */
const PIN_WIDTH = 34;
const PIN_HEIGHT = 48;
const PIN_TIP = 45;
/** The order badge reaches 10px past the pin's shoulder: counted on both sides so the box stays centred. */
const BADGE_REACH = 10;
/** `.pin-label`: 6px below the pin, 10px bold text over 3px padding and a 1px border, at most 132px of text. */
const CAPTION_GAP = 6;
const CAPTION_FONT = 10;
const CAPTION_MAX = 132;
/** The smallest tappable target, and the reach of a pin's hit area beyond its outline. */
export const TOUCH = 44;
const HIT_SLOP = 4;
/** A ring wider than this cannot fit a phone: list the shops instead. */
const MAX_FAN_RADIUS = 240;

/** Rough advance of one character of a bold label, px. */
function textWidth(text: string, size: number, scale: number): number {
  let em = 0;
  for (const char of text) em += char === "." || char === "," || char === " " ? 0.3 : char === "…" ? 0.9 : 0.6;
  return em * size * scale;
}

/** The words under a pin: the part of a name before its first comma, as the map's `pinCaption` cuts it. */
export function pinCaption(value: string | null | undefined): string {
  const text = String(value ?? "").trim();
  const comma = text.indexOf(",");
  return comma > 0 ? text.slice(0, comma).trim() : text;
}

export type PinSize = { width: number; height: number; dy: number };

/**
 * A pin's box, px: the teardrop in `lib/mapHtml.ts`, standing on its point,
 * with its badge and any caption. `dy` is where the box's centre sits from
 * the point (negative: above it).
 */
export function chipSize(
  pin: Pick<GroupablePin, "badge"> & { caption?: string | null },
  scale = 1,
): PinSize {
  let width = PIN_WIDTH + (pin.badge && pin.badge > 0 ? 2 * BADGE_REACH : 0);
  const top = -PIN_TIP;
  let bottom = PIN_HEIGHT - PIN_TIP;
  const caption = pin.caption ? pinCaption(pin.caption) : "";
  if (caption) {
    width = Math.max(width, Math.min(CAPTION_MAX, textWidth(caption, CAPTION_FONT, scale)) + 16);
    bottom += CAPTION_GAP + CAPTION_FONT * 1.25 * scale + 8;
  }
  return { width, height: bottom - top, dy: (top + bottom) / 2 };
}

/** What a single shop's pin shows under it: its name, only while it is selected. */
export function pinSize(pin: GroupablePin, scale = 1): PinSize {
  return chipSize({ badge: pin.badge, caption: pin.selected ? pin.name ?? "" : null }, scale);
}

/** A pin's tap target: the pin grown by its hit area, never under 44px either way. */
export function targetSize(size: PinSize): PinSize {
  return {
    width: Math.max(TOUCH, size.width + 2 * HIT_SLOP),
    height: Math.max(TOUCH, size.height + 2 * HIT_SLOP),
    dy: size.dy,
  };
}

/** Web Mercator, 256px tiles: where a point lands at a zoom, the same numbers Leaflet uses. */
export function projectPoint(lat: number, lng: number, zoom: number): { x: number; y: number } {
  const scale = 256 * 2 ** zoom;
  const sin = Math.min(Math.max(Math.sin((lat * Math.PI) / 180), -0.9999), 0.9999);
  return {
    x: ((lng + 180) / 360) * scale,
    y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * scale,
  };
}

type Box = { x: number; y: number; width: number; height: number; dy?: number };

/** Two boxes standing on their points touch, or come closer than `gap`. */
export function boxesOverlap(a: Box, b: Box, gap = GAP): boolean {
  return (
    Math.abs(a.x - b.x) < (a.width + b.width) / 2 + gap &&
    Math.abs(a.y + (a.dy ?? 0) - (b.y + (b.dy ?? 0))) < (a.height + b.height) / 2 + gap
  );
}

/** "₱43.50" → "43.50 pesos", for a screen reader. */
function spokenPrice(label: string): string {
  return `${label.replace(/₱\s*/, "").trim()} pesos`;
}

const CLOSED = "Closed";
const NOT_AVAILABLE = "Not available";

/** "1 order for you", "3 orders for you": what a badged pin already says. */
function ordersWords(count: number): string | null {
  if (!(count > 0)) return null;
  return `${count} ${count === 1 ? "order" : "orders"} for you`;
}

/**
 * What a group says, from what its members already say: nothing is priced
 * afresh. "Closed" only when every shop in it is closed; shops that cannot
 * take the order say what their own pins say, and a mix says "Not
 * available". Rider pins say nothing but their orders, so theirs is "shops".
 */
export function groupFace(
  pins: GroupablePin[],
  members: number[],
): { label: string; closed: boolean; home: boolean; tappable: boolean; title: string; badge: number } {
  const rows = members.map((index) => pins[index]);
  const open = rows.filter((pin) => pin.open);
  const priced = open.filter((pin) => typeof pin.priceMinor === "number" && Number.isFinite(pin.priceMinor));
  const cheapest = priced.reduce<GroupablePin | null>(
    (best, pin) => (best == null || (pin.priceMinor as number) < (best.priceMinor as number) ? pin : best),
    null,
  );
  const shared = (list: GroupablePin[]) => (list.length > 0 && list.every((pin) => pin.label && pin.label === list[0].label) ? list[0].label : null);
  const closed = open.length === 0;
  let label: string;
  let said: string | null;
  if (cheapest) {
    label = `from ${cheapest.label}`;
    said = `from ${spokenPrice(cheapest.label)}`;
  } else if (!closed) {
    label = shared(open) ?? "shops";
    said = shared(open);
  } else {
    label = shared(rows) ?? NOT_AVAILABLE;
    said = label === CLOSED ? "all closed" : label.toLowerCase();
  }
  const tappable = rows.some((pin) => !pin.locationOnly);
  const selected = rows.find((pin) => pin.selected);
  const badge = rows.reduce((sum, pin) => sum + (pin.badge && pin.badge > 0 ? pin.badge : 0), 0);
  return {
    label,
    closed,
    home: rows.every((pin) => pin.kind === "home"),
    tappable,
    badge,
    title: [
      `${rows.length} shops here`,
      said,
      ordersWords(badge),
      selected ? `${selected.name || "one"} selected` : null,
      tappable ? "double tap to zoom" : null,
    ].filter(Boolean).join(", "),
  };
}

type Cluster = { members: number[]; lat: number; lng: number; width: number; height: number; dy: number; x: number; y: number };

function groupBox(pins: GroupablePin[], members: number[], scale: number): PinSize {
  if (members.length === 1) return pinSize(pins[members[0]], scale);
  // The count stands in the pin's head; the group's words are its caption.
  const face = groupFace(pins, members);
  return chipSize({ badge: face.badge, caption: face.label }, scale);
}

/** Merge every pair of clusters whose pins overlap at this zoom, until none do. */
function mergeAt(pins: GroupablePin[], clusters: Cluster[], zoom: number, scale: number): Cluster[] {
  let live = clusters;
  for (const cluster of live) Object.assign(cluster, projectPoint(cluster.lat, cluster.lng, zoom));
  for (let pass = 0; pass < 50; pass += 1) {
    let merged = false;
    live.sort((a, b) => a.x - b.x);
    const widest = live.reduce((max, cluster) => Math.max(max, cluster.width), 0);
    const gone = new Set<Cluster>();
    for (let i = 0; i < live.length; i += 1) {
      const a = live[i];
      if (gone.has(a)) continue;
      for (let j = i + 1; j < live.length; j += 1) {
        const b = live[j];
        if (b.x - a.x >= (a.width + widest) / 2 + GAP) break;
        if (gone.has(b) || !boxesOverlap(a, b)) continue;
        const count = a.members.length + b.members.length;
        a.lat = (a.lat * a.members.length + b.lat * b.members.length) / count;
        a.lng = (a.lng * a.members.length + b.lng * b.members.length) / count;
        a.members = a.members.concat(b.members);
        Object.assign(a, groupBox(pins, a.members, scale), projectPoint(a.lat, a.lng, zoom));
        gone.add(b);
        merged = true;
      }
    }
    live = live.filter((cluster) => !gone.has(cluster));
    if (!merged) break;
  }
  return live;
}

/**
 * Where each member of a group that never splits goes when it fans out: a
 * ring of tips round the spot, grown until no tap target touches another or
 * covers the spot. Null when that takes a ring wider than a phone: list them
 * instead.
 */
export function fanLayout(sizes: PinSize[]): Pick<PinFan, "offsets" | "targets" | "box"> | null {
  const count = sizes.length;
  const targets = sizes.map(targetSize);
  for (let radius = 40; radius <= MAX_FAN_RADIUS; radius += 6) {
    const spots = targets.map((size, index) => {
      // From the top, clockwise; the ring is wider than tall to suit a phone held upright.
      const angle = -Math.PI / 2 + (2 * Math.PI * index) / count;
      return { x: Math.round(Math.cos(angle) * radius * 1.2), y: Math.round(Math.sin(angle) * radius), ...size };
    });
    const clear = spots.every(
      (spot, index) =>
        !boxesOverlap(spot, { x: 0, y: 0, width: 12, height: 12 }, 0) &&
        spots.slice(index + 1).every((other) => !boxesOverlap(spot, other, 0)),
    );
    if (!clear) continue;
    const box: [number, number, number, number] = [
      Math.min(...spots.map((spot) => spot.x - spot.width / 2)),
      Math.min(...spots.map((spot) => spot.y + spot.dy - spot.height / 2)),
      Math.max(...spots.map((spot) => spot.x + spot.width / 2)),
      Math.max(...spots.map((spot) => spot.y + spot.dy + spot.height / 2)),
    ];
    return {
      offsets: spots.map((spot) => [spot.x, spot.y]),
      targets: targets.map((size) => [Math.round(size.width), Math.round(size.height), Math.round(size.dy)]),
      box: box.map(Math.round) as [number, number, number, number],
    };
  }
  return null;
}

/**
 * The groups for every zoom. The selected pin is never grouped with shops zoom
 * can separate from it; the shops at its own spot (still overlapping at the
 * deepest zoom: one building) stay one group pin there, drawn selected.
 */
export function pinGroupsByZoom(pins: GroupablePin[], options: PinGroupOptions = {}): PinGroups {
  const maxZoom = options.maxZoom ?? PIN_GROUP_MAX_ZOOM;
  const scale = options.textScale != null && Number.isFinite(options.textScale) ? Math.max(1, options.textScale) : 1;
  const zooms: Record<number, PinGroup[]> = {};
  const fans: Record<string, PinFan | null> = {};
  const sizes = pins.map((pin) => {
    const size = pinSize(pin, scale);
    return [Math.round(size.width), Math.round(size.height), Math.round(size.dy)] as [number, number, number];
  });
  const placed = (pin: GroupablePin) => Number.isFinite(pin.lat) && Number.isFinite(pin.lng) && !pin.alone;
  const selectedIndex = pins.findIndex((pin) => pin.selected && placed(pin));
  const fanFor = (key: string, members: number[]) => {
    if (key in fans) return;
    // A fanned pin carries no caption, selected or not: its card already names it.
    const layout = fanLayout(members.map((index) => chipSize({ badge: pins[index].badge }, scale)));
    fans[key] = layout ? { members, ...layout } : null;
  };
  const single = (index: number): Cluster => ({ members: [index], lat: pins[index].lat, lng: pins[index].lng, x: 0, y: 0, ...pinSize(pins[index], scale) });
  // The selected shop's spot: whatever still overlaps it at the deepest zoom.
  let spot: number[] = [];
  if (selectedIndex >= 0) {
    const everyone = pins.flatMap((pin, index) => (placed(pin) ? [single(index)] : []));
    const deepest = mergeAt(pins, everyone, maxZoom, scale).find((cluster) => cluster.members.includes(selectedIndex));
    spot = (deepest?.members ?? [selectedIndex]).slice().sort((a, b) => a - b);
  }
  const atSpot = new Set(spot);
  const spotGroup: PinGroup | null = spot.length >= 2
    ? (() => {
        const lat = spot.reduce((sum, index) => sum + pins[index].lat, 0) / spot.length;
        const lng = spot.reduce((sum, index) => sum + pins[index].lng, 0) / spot.length;
        const key = spot.join("-");
        fanFor(key, spot);
        return { key, members: spot, lat, lng, ...groupFace(pins, spot), ...groupBox(pins, spot, scale), split: null, selected: true };
      })()
    : null;
  let clusters: Cluster[] = [];
  pins.forEach((pin, index) => {
    if (atSpot.has(index) || pin.selected || !placed(pin)) return;
    clusters.push(single(index));
  });
  let deeper = new Map<string, PinGroup>();
  let lowZoom = maxZoom;
  for (let zoom = maxZoom; zoom >= 0; zoom -= 1) {
    clusters = mergeAt(pins, clusters, zoom, scale);
    const here = new Map<string, PinGroup>();
    const drawn: PinGroup[] = spotGroup ? [spotGroup] : [];
    for (const cluster of clusters) {
      if (cluster.members.length < 2) continue;
      const members = cluster.members.slice().sort((a, b) => a - b);
      const key = members.join("-");
      const same = deeper.get(key);
      const group: PinGroup = {
        key,
        members,
        lat: cluster.lat,
        lng: cluster.lng,
        ...groupFace(pins, members),
        ...groupBox(pins, members, scale),
        split: zoom === maxZoom ? null : same ? same.split : zoom + 1,
      };
      here.set(key, group);
      drawn.push(group);
      if (group.split == null) fanFor(key, members);
    }
    zooms[zoom] = drawn;
    deeper = here;
    lowZoom = zoom;
    if (clusters.length <= 1 || zoom === 0) break;
  }
  return { maxZoom, lowZoom, zooms, fans, sizes };
}

/** The zoom whose groups stand for a map zoom, clamped to the zooms worked out. */
export function groupZoom(groups: Pick<PinGroups, "maxZoom" | "lowZoom">, zoom: number): number {
  return Math.min(groups.maxZoom, Math.max(groups.lowZoom, Math.round(zoom)));
}

/** The groups to draw at a zoom. */
export function groupsAtZoom(groups: PinGroups, zoom: number): PinGroup[] {
  return groups.zooms[groupZoom(groups, zoom)] ?? [];
}

/** What a tap on a group does: zoom to where it splits, or (one building) zoom to its street and fan it out. */
export function groupTap(group: Pick<PinGroup, "split">, zoom: number): { zoom: number; fan: boolean } {
  if (group.split != null) return { zoom: Math.max(group.split, Math.round(zoom) + 1), fan: false };
  return { zoom: Math.max(FAN_ZOOM, Math.round(zoom)), fan: true };
}

/**
 * Whether a fan fits where the map shows it: every target inside the visible
 * map (the screen less the panels over its top and foot, `margin` in from each
 * edge) and clear of every other pin drawn there. Positions are container
 * pixels. The page runs the same check (`fanFitsHere` in `lib/mapHtml.ts`).
 */
export function fanFits(
  fan: Pick<PinFan, "offsets" | "targets">,
  spot: { x: number; y: number },
  view: { width: number; height: number; padTop?: number; padBottom?: number; margin?: number },
  others: Box[] = [],
): boolean {
  const margin = view.margin ?? 8;
  const top = (view.padTop ?? 0) + margin;
  const bottom = view.height - (view.padBottom ?? 0) - margin;
  return fan.offsets.every(([dx, dy], index) => {
    const [width, height, lift] = fan.targets[index];
    const box = { x: spot.x + dx, y: spot.y + dy, width, height, dy: lift };
    const middle = box.y + lift;
    const inside = box.x - width / 2 >= margin && box.x + width / 2 <= view.width - margin && middle - height / 2 >= top && middle + height / 2 <= bottom;
    return inside && others.every((other) => !boxesOverlap(box, other, 0));
  });
}

let cached: { key: string; groups: PinGroups } | null = null;

/**
 * `pinGroupsByZoom`, kept while the pins say the same things: a screen that
 * rebuilds its pin list on every render does not regroup on every render.
 */
export function pinGroupsFor(pins: GroupablePin[], options: PinGroupOptions = {}): PinGroups {
  const key = JSON.stringify([
    options.maxZoom ?? null,
    options.textScale ?? null,
    pins.map((pin) => [pin.id, pin.lat, pin.lng, pin.label, pin.open, pin.priceMinor ?? null, !!pin.selected, pin.name ?? null, !!pin.ask, pin.kind ?? null, !!pin.locationOnly, pin.badge ?? 0, !!pin.alone]),
  ]);
  if (cached?.key !== key) cached = { key, groups: pinGroupsByZoom(pins, options) };
  return cached.groups;
}
