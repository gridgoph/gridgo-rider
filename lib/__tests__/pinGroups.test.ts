import { groupablePlaces } from "@/lib/browseMap";
import {
  boxesOverlap,
  chipSize,
  FAN_ZOOM,
  fanFits,
  fanLayout,
  groupsAtZoom,
  groupTap,
  pinGroupsByZoom,
  pinGroupsFor,
  pinSize,
  projectPoint,
  targetSize,
  type GroupablePin,
  type PinGroup,
} from "@/lib/pinGroups";
import {
  DEFAULT_ZOOM,
  LONE_SHOPS,
  MAP_FIXTURE,
  MATINA_SHOPS,
  OFFICE,
  pin,
  PIN_FIXTURE,
  pixelsFrom,
  place,
  scatteredPlaces,
  STREET_PAIR,
  UM_MATINA,
} from "@/test/pinGroupFixtures";

// Shop pins that sit on top of each other at the current zoom become one
// numbered pin (captain, 7 December 2026). Ported from gridgo-client#565.

function ids(group: PinGroup, pins = PIN_FIXTURE): string[] {
  return group.members.map((index) => pins[index].id).sort();
}

function groupOf(groups: PinGroup[], id: string, pins = PIN_FIXTURE): PinGroup | undefined {
  return groups.find((group) => group.members.some((index) => pins[index].id === id));
}

function box(row: GroupablePin, zoom: number, scale = 1) {
  return { ...projectPoint(row.lat, row.lng, zoom), ...pinSize(row, scale) };
}

/** Every pin drawn at a zoom, at its real footprint: groups, and shops on their own (Office included). */
function drawnBoxes(pins: GroupablePin[], zoom: number, scale = 1) {
  const drawn = groupsAtZoom(pinGroupsByZoom(pins, { textScale: scale }), zoom);
  const grouped = new Set(drawn.flatMap((group) => group.members));
  return [
    ...drawn.map((group) => ({ alone: false, ...projectPoint(group.lat, group.lng, zoom), width: group.width, height: group.height, dy: group.dy })),
    ...pins.flatMap((row, index) => (grouped.has(index) ? [] : [{ alone: !!row.alone, ...box(row, zoom, scale) }])),
  ];
}

/** No two of these touch; Office (`alone`) is left out, as it stands over whatever is under it. */
function noOverlaps(boxes: ReturnType<typeof drawnBoxes>): boolean {
  const shops = boxes.filter((row) => !row.alone);
  return shops.every((a, i) => shops.slice(i + 1).every((b) => !boxesOverlap(a, b, 0)));
}

describe("pin groups", () => {
  it("the fixture really overlaps at the default zoom: same building and same street", () => {
    expect(boxesOverlap(box(PIN_FIXTURE[0], DEFAULT_ZOOM), box(PIN_FIXTURE[1], DEFAULT_ZOOM))).toBe(true);
    expect(boxesOverlap(box(PIN_FIXTURE[5], DEFAULT_ZOOM), box(PIN_FIXTURE[6], DEFAULT_ZOOM))).toBe(true);
    expect(boxesOverlap(box(PIN_FIXTURE[0], DEFAULT_ZOOM), box(PIN_FIXTURE[7], DEFAULT_ZOOM))).toBe(false);
  });

  it("measures the teardrop standing on its tip: the box sits above the point", () => {
    expect(chipSize({})).toEqual({ width: 34, height: 48, dy: -21 });
    // The badge reaches past the shoulder; a caption hangs under the tip.
    expect(chipSize({ badge: 2 }).width).toBe(54);
    const captioned = chipSize({ caption: "shops" });
    expect(captioned.height).toBeGreaterThan(48);
    expect(captioned.dy).toBeGreaterThan(-21);
    // Two pins side by side touch; the same two one pin-height apart do not.
    const a = { x: 0, y: 0, ...chipSize({}) };
    expect(boxesOverlap(a, { ...a, x: 30 })).toBe(true);
    expect(boxesOverlap(a, { ...a, y: 60 })).toBe(false);
  });

  it("groups the pins that overlap at the default zoom and leaves the rest alone", () => {
    const groups = groupsAtZoom(pinGroupsByZoom(PIN_FIXTURE), DEFAULT_ZOOM);
    expect(groups.map((group) => ids(group))).toEqual(
      expect.arrayContaining([
        ["matina_a", "matina_b", "matina_c"],
        ["bolton_a", "bolton_b"],
        ["street_a", "street_b"],
      ]),
    );
    expect(groups).toHaveLength(3);
    for (const lone of LONE_SHOPS) expect(groupOf(groups, lone.id)).toBeUndefined();
  });

  it("shows the count with 'shops', and says it: rider pins show no price or open state", () => {
    const matina = groupOf(groupsAtZoom(pinGroupsByZoom(PIN_FIXTURE), DEFAULT_ZOOM), "matina_a")!;
    expect(matina.members).toHaveLength(3);
    expect(matina.label).toBe("shops");
    expect(matina.closed).toBe(false);
    expect(matina.badge).toBe(0);
    expect(matina.title).toBe("3 shops here, double tap to zoom");
  });

  it("carries the orders waiting for this rider onto the group's shoulder, and says them", () => {
    const bolton = groupOf(groupsAtZoom(pinGroupsByZoom(PIN_FIXTURE), DEFAULT_ZOOM), "bolton_a")!;
    expect(bolton.badge).toBe(1);
    expect(bolton.title).toBe("2 shops here, 1 order for you, double tap to zoom");
    const both = groupablePlaces([place("a", UM_MATINA, { badge: 1 }), place("b", UM_MATINA, { badge: 2 })], null);
    expect(groupsAtZoom(pinGroupsByZoom(both), DEFAULT_ZOOM)[0]).toMatchObject({ badge: 3, title: "2 shops here, 3 orders for you, double tap to zoom" });
  });

  // Kept from the client's module so a rider pin that one day shows a state groups truthfully.
  it("says a label every member shares, 'Not available' for a mix, and 'Closed' only when all are closed", () => {
    const closed = [pin("a", UM_MATINA, { label: "Closed", open: false }), pin("b", UM_MATINA, { label: "Closed", open: false })];
    expect(groupsAtZoom(pinGroupsByZoom(closed), DEFAULT_ZOOM)[0]).toMatchObject({ label: "Closed", closed: true, title: "2 shops here, all closed, double tap to zoom" });
    const mixed = [pin("a", UM_MATINA, { label: "Too far", open: false }), pin("c", UM_MATINA, { label: "Closed", open: false })];
    expect(groupsAtZoom(pinGroupsByZoom(mixed), DEFAULT_ZOOM)[0]).toMatchObject({ label: "Not available", title: "2 shops here, not available, double tap to zoom" });
    const someOpen = [pin("a", UM_MATINA, { label: "Open" }), pin("c", UM_MATINA, { label: "Closed", open: false })];
    expect(groupsAtZoom(pinGroupsByZoom(someOpen), DEFAULT_ZOOM)[0]).toMatchObject({ label: "Open", closed: false });
  });

  it("never groups GRIDGO Office: it is not a shop pin", () => {
    const pins = groupablePlaces([OFFICE, place("next_door", OFFICE)], null);
    const groups = pinGroupsByZoom(pins);
    for (const zoom of [12, DEFAULT_ZOOM, 19]) expect(groupsAtZoom(groups, zoom)).toEqual([]);
    // Selecting it changes nothing either.
    expect(groupsAtZoom(pinGroupsByZoom(groupablePlaces([OFFICE, place("next_door", OFFICE)], OFFICE.id)), 19)).toEqual([]);
  });

  it("does not regroup when a screen hands over the same pins again", () => {
    const first = pinGroupsFor(PIN_FIXTURE);
    expect(pinGroupsFor(PIN_FIXTURE.map((row) => ({ ...row })))).toBe(first);
    expect(pinGroupsFor(PIN_FIXTURE.map((row) => (row.id === "lone_east" ? { ...row, badge: 1 } : row)))).not.toBe(first);
  });

  it("groups a selected shop with the shops it overlaps, like any other, and the group is drawn selected and says its name", () => {
    const pins = groupablePlaces(MAP_FIXTURE, "street_a");
    const groups = pinGroupsByZoom(pins);
    const street = groupOf(groupsAtZoom(groups, DEFAULT_ZOOM), "street_a", pins)!;
    expect(ids(street, pins)).toEqual(["street_a", "street_b"]);
    expect(street.selected).toBe(true);
    expect(street.title).toBe("2 shops here, Test street_a selected, double tap to zoom");
    // Zoomed in to where they come apart, the selected shop is its own pin again, with its name under it.
    expect(groupOf(groupsAtZoom(groups, street.split!), "street_a", pins)).toBeUndefined();
    // A group without the selected shop is not drawn selected.
    expect(groupOf(groupsAtZoom(groups, DEFAULT_ZOOM), "bolton_a", pins)!.selected).toBeFalsy();
  });

  it("review: a selected shop and a second shop 25px east at zoom 18 are one group pin, and no zoom draws two overlapping pins", () => {
    const east = pixelsFrom(UM_MATINA, 25, 0, 18);
    const pins = groupablePlaces([place("a", UM_MATINA, { name: "Al" }), place("b", east)], "a");
    const at18 = groupsAtZoom(pinGroupsByZoom(pins), 18);
    expect(at18).toHaveLength(1);
    expect(at18[0].selected).toBe(true);
    expect(at18[0].title).toBe("2 shops here, Al selected, double tap to zoom");
    for (let zoom = 0; zoom <= 19; zoom += 1) expect(noOverlaps(drawnBoxes(pins, zoom))).toBe(true);
  });

  it("review: a selected building pair with a shop 48px south at zoom 18, at 130% text, never draws the group's caption over the shop", () => {
    const south = pixelsFrom(UM_MATINA, 0, 48, 18);
    for (const selected of [null, "a", "c"]) {
      const pins = groupablePlaces([place("a", UM_MATINA), place("b", UM_MATINA), place("c", south)], selected);
      for (let zoom = 0; zoom <= 19; zoom += 1) expect(noOverlaps(drawnBoxes(pins, zoom, 1.3))).toBe(true);
    }
  });

  it("measures every overlap at the real drawn footprint: selected caption, order badge and text scale included", () => {
    const pins = groupablePlaces(
      scatteredPlaces(200).map((row, index) => (index % 7 === 0 ? { ...row, badge: 1 + (index % 3) } : row)),
      scatteredPlaces(200)[11].id,
    );
    for (const scale of [1, 1.3]) {
      const groups = pinGroupsByZoom(pins, { textScale: scale });
      for (let zoom = groups.lowZoom; zoom <= groups.maxZoom; zoom += 1) expect(noOverlaps(drawnBoxes(pins, zoom, scale))).toBe(true);
    }
  });

  it("keeps a building that holds the selected shop as one group pin at its spot, drawn selected, at every zoom", () => {
    const pins = groupablePlaces(MAP_FIXTURE, "matina_b");
    const groups = pinGroupsByZoom(pins);
    for (const zoom of [DEFAULT_ZOOM, 16, 18, 19]) {
      const building = groupOf(groupsAtZoom(groups, zoom), "matina_b", pins)!;
      expect(ids(building, pins)).toEqual(["matina_a", "matina_b", "matina_c"]);
      expect(building.selected).toBe(true);
      expect(building.split).toBeNull();
      expect(building.lat).toBeCloseTo(UM_MATINA.lat, 9);
      expect(building.label).toBe("shops");
      expect(building.title).toBe("3 shops here, Test matina_b selected, double tap to zoom");
      // Its fan is the same fan as when nothing is selected.
      expect(groups.fans[building.key]).toEqual(pinGroupsByZoom(PIN_FIXTURE).fans[building.key]);
    }
  });

  it("draws a separate shop 90px south of a building holding the selected shop on its own spot, clear of the group pin", () => {
    const perPixel = (UM_MATINA.lat - 0.001 - UM_MATINA.lat) / (projectPoint(UM_MATINA.lat - 0.001, UM_MATINA.lng, 18).y - projectPoint(UM_MATINA.lat, UM_MATINA.lng, 18).y);
    const south = { lat: UM_MATINA.lat + 90 * perPixel, lng: UM_MATINA.lng };
    const pins = groupablePlaces([place("a", UM_MATINA), place("b", UM_MATINA), place("c", south)], "a");
    const drawn = groupsAtZoom(pinGroupsByZoom(pins), 18);
    expect(drawn.map((group) => group.members)).toEqual([[0, 1]]);
    const group = { ...projectPoint(drawn[0].lat, drawn[0].lng, 18), width: drawn[0].width, height: drawn[0].height, dy: drawn[0].dy };
    const lone = box(pins[2], 18);
    expect(Math.round(lone.y - group.y)).toBe(90);
    expect(boxesOverlap(group, lone, 0)).toBe(false);
  });

  it("changes nothing when no pins overlap", () => {
    const groups = pinGroupsByZoom(groupablePlaces(LONE_SHOPS, null));
    for (let zoom = 12; zoom <= 19; zoom += 1) expect(groupsAtZoom(groups, zoom)).toEqual([]);
  });

  it("is worked out per zoom: zooming in splits a street pair, never a building", () => {
    const groups = pinGroupsByZoom(PIN_FIXTURE);
    const street = groupOf(groupsAtZoom(groups, DEFAULT_ZOOM), "street_a")!;
    expect(street.split).toBeGreaterThan(DEFAULT_ZOOM);
    expect(groupOf(groupsAtZoom(groups, street.split!), "street_a")).toBeUndefined();
    const matina = groupOf(groupsAtZoom(groups, DEFAULT_ZOOM), "matina_a")!;
    expect(matina.split).toBeNull();
    expect(groupOf(groupsAtZoom(groups, 19), "matina_a")!.members).toHaveLength(3);
    // Zoomed far out, everything is one pin.
    expect(groupsAtZoom(groups, 3)).toHaveLength(1);
    expect(groupsAtZoom(groups, 3)[0].members).toHaveLength(PIN_FIXTURE.length);
  });

  it("groups nest: every group at a zoom is a union of the groups one zoom in", () => {
    const groups = pinGroupsByZoom(groupablePlaces(scatteredPlaces(120), null));
    for (let zoom = groups.lowZoom; zoom < groups.maxZoom; zoom += 1) {
      const inner = groupsAtZoom(groups, zoom + 1);
      for (const group of groupsAtZoom(groups, zoom)) {
        for (const child of inner) {
          const shared = child.members.filter((index) => group.members.includes(index));
          expect(shared.length === 0 || shared.length === child.members.length).toBe(true);
        }
      }
    }
  });

  it("leaves no two drawn pins overlapping at any zoom", () => {
    const pins = groupablePlaces(scatteredPlaces(200), null);
    const groups = pinGroupsByZoom(pins);
    for (const zoom of [12, 14, 16, 18]) {
      const drawn = groupsAtZoom(groups, zoom);
      const grouped = new Set(drawn.flatMap((group) => group.members));
      const boxes = [
        ...drawn.map((group) => ({ ...projectPoint(group.lat, group.lng, zoom), width: group.width, height: group.height, dy: group.dy })),
        ...pins.filter((_, index) => !grouped.has(index)).map((row) => box(row, zoom)),
      ];
      for (let i = 0; i < boxes.length; i += 1) for (let j = i + 1; j < boxes.length; j += 1) expect(boxesOverlap(boxes[i], boxes[j])).toBe(false);
    }
  });

  it("makes captions wider under large text, so groups reach their neighbours sooner", () => {
    expect(chipSize({ caption: "shops" }, 2).width).toBeGreaterThan(chipSize({ caption: "shops" }).width);
    expect(chipSize({ caption: "shops" }, 2).height).toBeGreaterThan(chipSize({ caption: "shops" }).height);
    // A group pin and a shop 80px under it: clear at normal text, touching at twice the size.
    const under = { x: 0, y: 80, ...chipSize({}) };
    expect(boxesOverlap({ x: 0, y: 0, ...chipSize({ caption: "shops" }) }, under)).toBe(false);
    expect(boxesOverlap({ x: 0, y: 0, ...chipSize({ caption: "shops" }, 2) }, under)).toBe(true);
  });

  it("fans a same-building group out so no two targets touch, each at least 44pt each way, clear of the spot", () => {
    const groups = pinGroupsByZoom(PIN_FIXTURE);
    const matina = groupOf(groupsAtZoom(groups, 19), "matina_a")!;
    const fan = groups.fans[matina.key]!;
    expect(fan.members.map((index) => PIN_FIXTURE[index].id).sort()).toEqual(["matina_a", "matina_b", "matina_c"]);
    const boxes = fan.offsets.map(([x, y], index) => ({ x, y, width: fan.targets[index][0], height: fan.targets[index][1], dy: fan.targets[index][2] }));
    for (const target of boxes) {
      expect(target.height).toBeGreaterThanOrEqual(44);
      expect(target.width).toBeGreaterThanOrEqual(44);
    }
    for (let i = 0; i < boxes.length; i += 1) {
      expect(boxesOverlap(boxes[i], { x: 0, y: 0, width: 12, height: 12 }, 0)).toBe(false);
      for (let j = i + 1; j < boxes.length; j += 1) expect(boxesOverlap(boxes[i], boxes[j], 0)).toBe(false);
    }
    // It fits a 360pt phone between the status strip and the panel.
    expect(fanFits(fan, { x: 180, y: 300 }, { width: 360, height: 640, padTop: 80, padBottom: 240 })).toBe(true);
  });

  it("gives no fan when no ring a phone can show clears every target: those shops are listed", () => {
    const hundred = Array.from({ length: 100 }, (_, index) => pin(`dense_${index}`, UM_MATINA));
    const groups = pinGroupsByZoom(hundred);
    const [group] = groupsAtZoom(groups, 19);
    expect(group.split).toBeNull();
    expect(groups.fans[group.key]).toBeNull();
    expect(fanLayout(Array.from({ length: 100 }, () => chipSize({})))).toBeNull();
  });

  it("does not fit twelve shops at 360pt between the status strip and the panel, with large text", () => {
    const twelve = Array.from({ length: 12 }, (_, index) => pin(`twelve_${index}`, UM_MATINA, { badge: 1 }));
    const groups = pinGroupsByZoom(twelve, { textScale: 1.3 });
    const fan = groups.fans[groupsAtZoom(groups, 19)[0].key];
    expect(fan === null || !fanFits(fan, { x: 180, y: 250 }, { width: 360, height: 640, padTop: 80, padBottom: 240 })).toBe(true);
  });

  it("does not fit a fan that would cover a pin drawn nearby", () => {
    const fan = fanLayout([chipSize({}), chipSize({})])!;
    const spot = { x: 180, y: 320 };
    const view = { width: 360, height: 740, padTop: 80, padBottom: 200 };
    expect(fanFits(fan, spot, view)).toBe(true);
    const north = { x: 180, y: 320 - 50, ...targetSize(chipSize({})) };
    expect(fanFits(fan, spot, view, [north])).toBe(false);
  });

  it("a tap zooms to where the group splits, or (one building) to its street and fans out", () => {
    expect(groupTap({ split: 17 }, 14)).toEqual({ zoom: 17, fan: false });
    expect(groupTap({ split: null }, 14)).toEqual({ zoom: FAN_ZOOM, fan: true });
    expect(groupTap({ split: null }, 19)).toEqual({ zoom: 19, fan: true });
  });

  it("works out 200 pins quickly", () => {
    const pins = groupablePlaces(scatteredPlaces(200), null);
    pinGroupsByZoom(pins);
    const started = performance.now();
    for (let run = 0; run < 10; run += 1) pinGroupsByZoom(pins);
    const each = (performance.now() - started) / 10;
    // On this laptop's Node it is a few milliseconds; the budget leaves room for a slow phone.
    expect(each).toBeLessThan(50);
  });

  it("groups only the pins given, and nothing of one or none", () => {
    expect(MATINA_SHOPS.every((row) => row.kind === "shop")).toBe(true);
    expect(pinGroupsByZoom([]).zooms[19]).toEqual([]);
    expect(pinGroupsByZoom(groupablePlaces([STREET_PAIR[0]], null)).zooms[19]).toEqual([]);
  });
});
