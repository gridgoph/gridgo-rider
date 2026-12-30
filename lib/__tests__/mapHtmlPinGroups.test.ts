/**
 * @jest-environment jsdom
 */
import { groupablePlaces, stopSizes } from "@/lib/browseMap";
import { GRIDGO_OFFICE } from "@/lib/gridgoOffice";
import { buildMapHtml, type MapModel, type MapPlace } from "@/lib/mapHtml";
import { FAN_ZOOM, pinGroupsByZoom, projectPoint } from "@/lib/pinGroups";
import { DEFAULT_ZOOM, LONE_SHOPS, MAP_FIXTURE, OFFICE, pixelsFrom, place, UM_BOLTON, UM_MATINA } from "@/test/pinGroupFixtures";

// The rider's Map tab page itself, run against a stand-in for Leaflet that
// records what the page asks of the map: which pins it draws, where a tap
// zooms to, and what a tap posts back. Ported from gridgo-client#565.

type Handler = (event?: unknown) => void;
type FakeMarker = {
  latlng: [number, number];
  options: { icon: { html: string; iconSize?: number[] }; title?: string; interactive?: boolean; zIndexOffset?: number };
  handlers: Record<string, Handler>;
  element: HTMLElement;
  click: () => void;
};

type Point = { x: number; y: number; subtract: (other: Point) => Point; add: (other: Point | number[]) => Point };
const point = (x: number, y: number): Point => ({
  x,
  y,
  subtract: (other) => point(x - other.x, y - other.y),
  add: (other) => (Array.isArray(other) ? point(x + other[0], y + other[1]) : point(x + other.x, y + other.y)),
});
const WIDTH = 360;
const HEIGHT = 740;

/** Web Mercator back from 256px-tile pixels, to move the fake camera. */
function unprojectPoint(at: { x: number; y: number }, zoom: number): [number, number] {
  const scale = 256 * 2 ** zoom;
  const lng = (at.x / scale) * 360 - 180;
  const n = Math.PI - (2 * Math.PI * at.y) / scale;
  return [(180 / Math.PI) * Math.atan(Math.sinh(n)), lng];
}

type Page = {
  markers: () => FakeMarker[];
  pins: () => FakeMarker[];
  map: {
    zoom: number;
    /** The map's size on screen; change it, then fire "resize". */
    size: Point;
    setView: jest.Mock;
    fire: (name: string) => void;
    /** Hold animated camera moves until `finish`, as Leaflet's zoom animation does. */
    hold: boolean;
    finish: () => void;
  };
  posted: unknown[];
  apply: (model: MapModel) => void;
};

function loadPage(model: MapModel): Page {
  const live: FakeMarker[] = [];
  const handlers: Record<string, Handler[]> = {};
  let center: [number, number] = [7.07, 125.6];
  let held: (() => void) | null = null;
  const asLatLng = (at: unknown): [number, number] =>
    Array.isArray(at) ? [at[0] as number, at[1] as number] : [(at as { lat: number }).lat, (at as { lng: number }).lng];
  type FakeMap = Page["map"] & Record<string, unknown>;
  const map: FakeMap = {
    zoom: 12,
    size: point(WIDTH, HEIGHT),
    view: false,
    hold: false,
    on(names: string, fn: Handler): unknown {
      for (const name of names.split(" ")) (handlers[name] ??= []).push(fn);
      return map;
    },
    fire(name: string) {
      for (const fn of (handlers[name] ?? []).slice()) fn({});
    },
    finish() {
      const done = held;
      held = null;
      done?.();
    },
    getZoom: () => map.zoom,
    getBoundsZoom: () => 14, // Legacy opening zoom before host panel measurements.
    getSize: () => map.size,
    // As Leaflet does: movestart, then (after any animation) zoomend, moveend.
    setView: jest.fn((at: unknown, z?: number, options?: { animate?: boolean }): unknown => {
      const first = !map.view;
      const changed = typeof z === "number" && z !== map.zoom;
      map.fire("movestart");
      if (changed) map.fire("zoomstart");
      const land = () => {
        map.view = true;
        center = asLatLng(at);
        if (typeof z === "number") map.zoom = z;
        if (first || changed) map.fire("zoomend");
        map.fire("moveend");
      };
      if (map.hold && options?.animate && !first) held = land;
      else land();
      return map;
    }),
    fitBounds: jest.fn((): unknown => {
      map.fire("movestart");
      map.view = true;
      map.fire("zoomend");
      map.fire("moveend");
      return map;
    }),
    removeLayer(layer: FakeMarker) {
      const index = live.indexOf(layer);
      if (index >= 0) live.splice(index, 1);
      layer.element?.remove();
    },
    project(at: unknown, z: number) {
      const [lat, lng] = asLatLng(at);
      const p = projectPoint(lat, lng, z);
      return point(p.x, p.y);
    },
    unproject(at: Point, z: number) {
      return unprojectPoint(at, z);
    },
    latLngToContainerPoint(at: unknown) {
      const [lat, lng] = asLatLng(at);
      const p = projectPoint(lat, lng, map.zoom);
      const c = projectPoint(center[0], center[1], map.zoom);
      return point(p.x - c.x + map.size.x / 2, p.y - c.y + map.size.y / 2);
    },
    latLngToLayerPoint(at: unknown) {
      return (map.latLngToContainerPoint as (a: unknown) => Point)(at);
    },
  };
  const layer = () => ({ addTo: () => layer(), getBounds: () => ({ pad: () => null }) });
  const L = {
    map: () => map,
    point,
    control: { zoom: () => ({ addTo: () => null }), attribution: () => ({ addTo: () => null }) },
    tileLayer: () => ({ addTo: () => ({}) }),
    polyline: layer,
    featureGroup: layer,
    circle: layer,
    latLngBounds: () => ({ pad: () => null }),
    divIcon: (options: { html: string }) => options,
    marker(latlng: [number, number], options: FakeMarker["options"] & { keyboard?: boolean }) {
      const element = document.createElement("div");
      element.innerHTML = options.icon?.html ?? "";
      if (options.keyboard) element.tabIndex = 0;
      const marker: FakeMarker & { addTo: () => FakeMarker; on: (n: string, fn: Handler) => FakeMarker; getElement: () => HTMLElement } = {
        latlng,
        options,
        handlers: {},
        element,
        click: () => marker.handlers.click?.(),
        addTo: () => {
          live.push(marker);
          document.body.appendChild(element);
          return marker;
        },
        on: (name: string, fn: Handler) => {
          marker.handlers[name] = fn;
          return marker;
        },
        getElement: () => element,
      };
      return marker;
    },
  };
  const html = buildMapHtml(model);
  document.body.innerHTML =
    '<div id="nav-chip"></div><div id="nav-kicker"></div><div id="nav-line"></div><div id="route-banner"></div><div id="map"></div>';
  const script = html.slice(html.lastIndexOf("<script>") + "<script>".length, html.lastIndexOf("</script>"));
  const posted: unknown[] = [];
  const win = window as unknown as Record<string, unknown>;
  win.L = L;
  win.ReactNativeWebView = { postMessage: (text: string) => posted.push(JSON.parse(text)) };
  // The page's script, as the WebView runs it, with a way to push a new model in.
  const run = new Function(`${script}\nreturn applyModel;`) as () => (model: MapModel) => void;
  const apply = run();
  return {
    markers: () => live,
    pins: () => live.filter((marker) => marker.element.querySelector(".pin-shop, .pin-office")),
    map,
    posted,
    apply,
  };
}

type LatLngLike = { lat: number; lng: number };
type Stops = { pickup?: LatLngLike | null; dropoff?: LatLngLike | null; pickupLabel?: string; dropoffLabel?: string; pickupId?: string | null };
type ModelOptions = {
  selected?: string | null;
  foot?: number;
  top?: number;
  rider?: LatLngLike | null;
  theme?: "light" | "dark";
  reduceMotion?: boolean;
  /** An offer's two stops, as the Map tab passes them to BrowseMap. */
  stops?: Stops;
  textScale?: number;
};

function modelFor(places: MapPlace[], options: ModelOptions = {}): MapModel {
  const selected = options.selected ?? null;
  const stops = options.stops ?? {};
  const scale = options.textScale ?? 1;
  return {
    theme: options.theme ?? "light",
    pickup: stops.pickup ?? null,
    dropoff: stops.dropoff ?? null,
    pickupLabel: stops.pickupLabel ?? "",
    dropoffLabel: stops.dropoffLabel ?? "",
    pickupKind: "shop",
    dropoffKind: "client",
    stopSizes: stopSizes(stops.pickupLabel ?? "", stops.dropoffLabel ?? "", scale),
    routeCoordinates: [],
    routeColor: "#FFDE58",
    rider: options.rider ?? null,
    routeUnavailable: false,
    places,
    selectedPlaceId: selected,
    placeGroups: pinGroupsByZoom(groupablePlaces(places, selected, stops.pickupId ?? null), { textScale: scale }),
    safeTop: options.top ?? 96,
    safeBottom: options.foot ?? 0,
    fanInsetBottom: options.foot ?? 0,
    reduceMotion: options.reduceMotion,
  };
}

function fanned(page: Page) {
  return page.pins().filter((marker) => marker.element.querySelector(".is-fanned"));
}

function groupPins(page: Page) {
  return page.pins().filter((marker) => marker.element.querySelector(".pin-group"));
}

function groupOf(page: Page, count: number) {
  return groupPins(page).find((marker) => marker.element.querySelector("text")?.textContent === String(count));
}

/** Where Leaflet stacks a marker: its point's screen y plus its offset (higher is on top). */
function stackOf(page: Page, marker: FakeMarker): number {
  const at = (page.map as unknown as { latLngToContainerPoint: (a: unknown) => Point }).latLngToContainerPoint(marker.latlng);
  return at.y + (marker.options.zIndexOffset ?? 0);
}

function markerTitled(page: Page, title: string) {
  return page.markers().find((marker) => marker.options.title === title)!;
}

/** The centre the fake camera last moved to. */
function centreNow(page: Page): LatLngLike {
  const at = page.map.setView.mock.calls.at(-1)![0] as [number, number] | LatLngLike;
  return Array.isArray(at) ? { lat: at[0], lng: at[1] } : at;
}

function lettered(page: Page) {
  return page
    .pins()
    .filter((marker) => !marker.element.querySelector(".pin-group"))
    .map((marker) => marker.options.title)
    .sort();
}

function open(places: MapPlace[], options: ModelOptions = {}, at: [number, number] = [7.08, 125.61], zoom = DEFAULT_ZOOM): Page {
  const page = loadPage(modelFor(places, options));
  page.map.setView(at, zoom);
  return page;
}

describe("rider map pin groups, in the page", () => {
  it("draws one numbered pin for each overlapping set of shops, said for a screen reader", () => {
    const page = open(MAP_FIXTURE);
    expect(groupPins(page)).toHaveLength(3);
    const matina = groupOf(page, 3)!;
    expect(matina.element.querySelector(".pin-label")?.textContent).toBe("shops");
    expect(matina.element.getAttribute("aria-label")).toBe("3 shops here, double tap to zoom");
    expect(matina.options.title).toBe("3 shops here, double tap to zoom");
    // The order waiting at Bolton stays on the group's shoulder, and is said.
    const bolton = groupPins(page).find((marker) => marker.options.title?.includes("order"))!;
    expect(bolton.element.querySelector(".pin-badge")?.textContent).toBe("1");
    expect(bolton.options.title).toBe("2 shops here, 1 order for you, double tap to zoom");
    // Nine shops, two lone pins and three groups.
    expect(page.pins()).toHaveLength(5);
    expect(lettered(page)).toEqual(["Test lone_east", "Test lone_north"]);
  });

  it("changes nothing when no pins overlap: each shop is the same pin it always was", () => {
    const page = open([...LONE_SHOPS, OFFICE]);
    expect(groupPins(page)).toHaveLength(0);
    const north = page.pins().find((marker) => marker.options.title === "Test lone_north")!;
    expect(north.element.querySelector(".pin.pin-shop")?.className).toBe("pin pin-shop");
    expect(north.element.querySelector("text")?.textContent).toBe("T");
    expect(north.options.icon.iconSize).toEqual([34, 48]);
    expect(north.options.zIndexOffset).toBe(0);
    north.click();
    expect(page.posted).toContainEqual({ type: "place", id: "lone_north" });
  });

  it("never groups GRIDGO Office, even with a shop at its door", () => {
    const page = open([OFFICE, place("next_door", OFFICE)], {}, [OFFICE.lat, OFFICE.lng], 19);
    expect(groupPins(page)).toHaveLength(0);
    expect(page.pins().map((marker) => marker.options.title).sort()).toEqual(["GRIDGO Office", "Test next_door"]);
  });

  it("a tap on a group that comes apart zooms in to where it does, and the shops stand alone there", () => {
    const page = open(MAP_FIXTURE);
    const street = groupPins(page).find((marker) => {
      const [lat] = marker.latlng;
      return Math.abs(lat - 7.09) < 1e-6;
    })!;
    street.click();
    const [at, zoom, options] = page.map.setView.mock.calls.at(-1)!;
    expect(zoom).toBeGreaterThan(DEFAULT_ZOOM);
    expect(at[0]).toBeCloseTo(7.09, 6);
    expect(options).toEqual({ animate: true });
    expect(lettered(page)).toEqual(expect.arrayContaining(["Test street_a", "Test street_b"]));
  });

  it("a tap on one building's shops zooms to its street and fans them out, each tappable, each with a line home", () => {
    const page = open(MAP_FIXTURE, { foot: 200 });
    groupOf(page, 3)!.click();
    expect(page.map.setView.mock.calls.at(-1)![1]).toBe(FAN_ZOOM);
    const ring = fanned(page);
    expect(ring.map((marker) => marker.options.title).sort()).toEqual(["Test matina_a", "Test matina_b", "Test matina_c"]);
    for (const marker of ring) {
      expect(marker.element.querySelector(".pfan-line")).not.toBeNull();
      expect(marker.element.querySelector(".pfan.is-new")).not.toBeNull();
      expect(marker.options.interactive).toBe(true);
      // The marker stays on the shop's own spot; only the drawing moves.
      expect(marker.latlng[0]).toBeCloseTo(UM_MATINA.lat, 9);
    }
    // A fanned shop is picked as any pin is: its card opens.
    ring.find((marker) => marker.options.title === "Test matina_c")!.click();
    expect(page.posted).toContainEqual({ type: "place", id: "matina_c" });
    // Keyboard focus lands on the first shop the fan revealed.
    expect(document.activeElement).toBe(ring[0].element);
  });

  it("does not slide a fan out under reduced motion, and the camera jumps", () => {
    const page = open(MAP_FIXTURE, { reduceMotion: true });
    groupOf(page, 3)!.click();
    expect(page.map.setView.mock.calls.at(-1)![2]).toEqual({ animate: false });
    expect(fanned(page)).toHaveLength(3);
    for (const marker of fanned(page)) expect(marker.element.querySelector(".pfan.is-new")).toBeNull();
  });

  it("keeps the fan open while one of its shops is selected, and folds it on a tap elsewhere back to one pin at its spot, drawn selected", () => {
    const page = open(MAP_FIXTURE, { foot: 200 });
    groupOf(page, 3)!.click();
    page.apply(modelFor(MAP_FIXTURE, { foot: 200, selected: "matina_c" }));
    expect(fanned(page)).toHaveLength(3);
    expect(fanned(page).find((marker) => marker.options.title === "Test matina_c")!.element.querySelector(".is-selected")).not.toBeNull();
    page.map.fire("click");
    expect(fanned(page)).toHaveLength(0);
    // No displaced pins: the building is its group pin, at its spot, selected.
    const building = groupOf(page, 3)!;
    expect(building.element.querySelector(".pin-group.is-selected")).not.toBeNull();
    expect(building.latlng[0]).toBeCloseTo(UM_MATINA.lat, 9);
    expect(building.element.getAttribute("aria-label")).toBe("3 shops here, Test matina_c selected, double tap to zoom");
    expect(page.pins().some((marker) => marker.element.querySelector(".pfan"))).toBe(false);
    building.click();
    expect(fanned(page)).toHaveLength(3);
  });

  it("folds an open fan when the panel over the map's foot grows over it, and does not move it", () => {
    const page = open(MAP_FIXTURE, { foot: 200 });
    groupOf(page, 3)!.click();
    expect(fanned(page)).toHaveLength(3);
    const moves = page.map.setView.mock.calls.length;
    page.apply(modelFor(MAP_FIXTURE, { foot: 500 }));
    expect(fanned(page)).toHaveLength(0);
    expect(groupOf(page, 3)).toBeDefined();
    expect(page.map.setView.mock.calls.length).toBe(moves);
    expect(page.posted.filter((message) => (message as { type: string }).type === "group")).toEqual([]);
  });

  it("folds an open fan when a shop arrives under it", () => {
    const pair = [place("a", UM_MATINA), place("b", UM_MATINA)];
    const page = open(pair, {}, [UM_MATINA.lat, UM_MATINA.lng], FAN_ZOOM);
    groupOf(page, 2)!.click();
    expect(fanned(page)).toHaveLength(2);
    // ~60px north at zoom 18: clear of the group pin, under the fan's top pin.
    page.apply(modelFor([...pair, place("c", { lat: UM_MATINA.lat + 0.00032, lng: UM_MATINA.lng })]));
    expect(fanned(page)).toHaveLength(0);
    expect(lettered(page)).toContain("Test c");
    expect(groupOf(page, 2)).toBeDefined();
  });

  it("folds an open fan when the rider rides under it", () => {
    const page = open(MAP_FIXTURE, { foot: 200 });
    groupOf(page, 3)!.click();
    expect(fanned(page)).toHaveLength(3);
    page.apply(modelFor(MAP_FIXTURE, { foot: 200, rider: { lat: 7.07, lng: 125.6 } }));
    expect(fanned(page)).toHaveLength(3);
    page.apply(modelFor(MAP_FIXTURE, { foot: 200, rider: { lat: UM_MATINA.lat + 0.0002, lng: UM_MATINA.lng } }));
    expect(fanned(page)).toHaveLength(0);
  });

  it("folds an open fan when the map gets smaller than it", () => {
    const page = open(MAP_FIXTURE);
    groupOf(page, 3)!.click();
    expect(fanned(page)).toHaveLength(3);
    // A phone turned on its side: the map is now shorter than the ring between its panels.
    page.map.size = point(740, 220);
    page.map.fire("resize");
    expect(fanned(page)).toHaveLength(0);
  });

  it("folds a fan on any zoom out, not only below the zoom it opened at", () => {
    const page = open(MAP_FIXTURE);
    groupOf(page, 3)!.click();
    expect(fanned(page)).toHaveLength(3);
    page.map.setView([UM_MATINA.lat, UM_MATINA.lng], 19);
    expect(fanned(page)).toHaveLength(3);
    page.map.setView([UM_MATINA.lat, UM_MATINA.lng], 18);
    expect(fanned(page)).toHaveLength(0);
  });

  it("takes one group action per camera move: a tap while the map is still zooming is ignored", () => {
    const page = open(MAP_FIXTURE);
    page.map.hold = true;
    groupOf(page, 3)!.click();
    const calls = page.map.setView.mock.calls.length;
    groupPins(page).find((marker) => marker.options.title?.includes("order"))!.click();
    expect(page.map.setView.mock.calls.length).toBe(calls);
    // Nothing fans until its own move ends, and then only the first building.
    expect(fanned(page)).toHaveLength(0);
    page.map.finish();
    expect(fanned(page).map((marker) => marker.options.title).sort()).toEqual(["Test matina_a", "Test matina_b", "Test matina_c"]);
  });

  it("lists the shops instead of fanning them when the ring cannot fit above the panel", () => {
    const crowd = Array.from({ length: 24 }, (_, index) => place(`crowd_${index}`, UM_BOLTON));
    const page = open(crowd, { foot: 260 });
    groupOf(page, 24)!.click();
    expect(fanned(page)).toHaveLength(0);
    expect(page.posted).toContainEqual({ type: "group", ids: expect.arrayContaining(["crowd_0", "crowd_23"]) });
  });

  it("lists instead of fanning over a shop drawn nearby", () => {
    const pins = [place("a", UM_MATINA), place("b", UM_MATINA), place("c", { lat: UM_MATINA.lat + 0.00032, lng: UM_MATINA.lng })];
    const page = open(pins, {}, [UM_MATINA.lat, UM_MATINA.lng], FAN_ZOOM);
    expect(lettered(page)).toContain("Test c");
    groupOf(page, 2)!.click();
    expect(fanned(page)).toHaveLength(0);
    expect(page.posted).toContainEqual({ type: "group", ids: ["a", "b"] });
  });

  it("regroups on zoom, never on a pan, and a GPS tick redraws no shop", () => {
    const page = open(MAP_FIXTURE, { rider: { lat: 7.05, lng: 125.58 } });
    const before = page.pins().slice();
    page.map.fire("move");
    page.map.fire("moveend");
    // The very same markers: nothing was redrawn.
    expect(page.pins()).toEqual(before);
    page.apply(modelFor(MAP_FIXTURE, { rider: { lat: 7.0501, lng: 125.5801 } }));
    expect(page.pins()).toEqual(before);
    // A zoom redraws only what changed: a lone shop's pin is the very same marker.
    const lone = before.find((marker) => marker.options.title === "Test lone_north");
    page.map.setView([7.07, 125.6], DEFAULT_ZOOM + 1);
    expect(page.pins()).toContain(lone);
    page.map.setView([7.07, 125.6], 3);
    expect(groupPins(page)).toHaveLength(1);
    expect(groupPins(page)[0].element.querySelector("text")?.textContent).toBe(String(MAP_FIXTURE.length));
  });

  it("review: an offer's pickup marker stands over every shop and group pin, and the shop it stands for joins no group", () => {
    // The offered pickup on shop A, shop B 4px south, at zoom 18.
    const pins = [place("a", UM_MATINA), place("b", pixelsFrom(UM_MATINA, 0, 4, 18))];
    const stops = { pickup: UM_MATINA, pickupLabel: "Offer pickup", pickupId: "a" };
    const page = open(pins, { stops }, [UM_MATINA.lat, UM_MATINA.lng], 18);
    expect(groupPins(page)).toHaveLength(0);
    const pickup = markerTitled(page, "Offer pickup");
    for (const pin of page.pins().filter((marker) => marker !== pickup)) expect(stackOf(page, pin)).toBeLessThan(stackOf(page, pickup));
    // A building of two shops 2px south of a pickup that is not theirs: the group pin is under the pickup too.
    const building = [place("c", pixelsFrom(UM_MATINA, 0, 2, 18)), place("d", pixelsFrom(UM_MATINA, 0, 2, 18))];
    const other = open(building, { stops: { pickup: UM_MATINA, pickupLabel: "Offer pickup", pickupId: "elsewhere" } }, [UM_MATINA.lat, UM_MATINA.lng], 18);
    const group = groupOf(other, 2)!;
    expect(stackOf(other, group)).toBeLessThan(stackOf(other, markerTitled(other, "Offer pickup")));
    // Selected, the group is still under it.
    other.apply(modelFor(building, { selected: "c", stops: { pickup: UM_MATINA, pickupLabel: "Offer pickup" } }));
    expect(stackOf(other, groupOf(other, 2)!)).toBeLessThan(stackOf(other, markerTitled(other, "Offer pickup")));
  });

  it("review: a stop's caption blocks a fan it would sit under; the building is listed instead", () => {
    const pair = [place("a", UM_MATINA), place("b", UM_MATINA)];
    // The drop-off's tip 70px east and 80px north of the building, at zoom 18.
    const dropoff = pixelsFrom(UM_MATINA, 70, -80, 18);
    const long = open(pair, { foot: 200, stops: { dropoff, dropoffLabel: "Test Client With A Rather Long Name" } }, [UM_MATINA.lat, UM_MATINA.lng], 18);
    groupOf(long, 2)!.click();
    expect(fanned(long)).toHaveLength(0);
    expect(long.posted).toContainEqual({ type: "group", ids: ["a", "b"] });
    // A short caption there is clear of the ring: the fan opens.
    const short = open(pair, { foot: 200, stops: { dropoff, dropoffLabel: "C" } }, [UM_MATINA.lat, UM_MATINA.lng], 18);
    groupOf(short, 2)!.click();
    expect(fanned(short)).toHaveLength(2);
  });

  it("review: a selected shop with a second shop 25px east at zoom 18 is one group pin, drawn selected and saying its name", () => {
    const pins = [place("a", UM_MATINA, { name: "Al" }), place("b", pixelsFrom(UM_MATINA, 25, 0, 18))];
    const page = open(pins, { selected: "a" }, [UM_MATINA.lat, UM_MATINA.lng], 18);
    expect(page.pins()).toHaveLength(1);
    const group = groupOf(page, 2)!;
    expect(group.element.querySelector(".pin-group.is-selected")).not.toBeNull();
    expect(group.element.getAttribute("aria-label")).toBe("2 shops here, Al selected, double tap to zoom");
    // Zoomed in to where they come apart, the selected shop is its own pin again.
    group.click();
    expect(page.map.zoom).toBe(19);
    expect(groupPins(page)).toHaveLength(0);
    expect(page.pins().find((marker) => marker.options.title === "Al")!.element.querySelector(".is-selected")).not.toBeNull();
  });

  it("review: shops at the Office's door are one group pin drawn under the Office pin, never over it", () => {
    const pins = [OFFICE, place("door_a", GRIDGO_OFFICE), place("door_b", GRIDGO_OFFICE)];
    const page = open(pins, {}, [GRIDGO_OFFICE.lat, GRIDGO_OFFICE.lng], 19);
    const office = page.pins().find((marker) => marker.options.title === "GRIDGO Office")!;
    const group = groupOf(page, 2)!;
    expect(stackOf(page, group)).toBeLessThan(stackOf(page, office));
    // Selected, still under it.
    page.apply(modelFor(pins, { selected: "door_a" }));
    expect(stackOf(page, groupOf(page, 2)!)).toBeLessThan(stackOf(page, office));
  });

  it("review: a pan that takes an open fan under the panel folds it when the camera settles, without regrouping", () => {
    const pair = [place("a", UM_MATINA), place("b", UM_MATINA)];
    const page = loadPage(modelFor(pair, { top: 64, foot: 200 }));
    page.map.size = point(360, 624);
    page.map.setView([UM_MATINA.lat, UM_MATINA.lng], 18);
    groupOf(page, 2)!.click();
    expect(fanned(page)).toHaveLength(2);
    // A short drag that keeps the ring in view keeps it open.
    page.map.setView(pixelsFrom(centreNow(page), 0, -20, 18), 18);
    expect(fanned(page)).toHaveLength(2);
    // Dragging the map content down 150px puts the lower pin under the panel.
    const moves = page.map.setView.mock.calls.length;
    page.map.setView(pixelsFrom(centreNow(page), 0, -150, 18), 18);
    expect(fanned(page)).toHaveLength(0);
    expect(groupOf(page, 2)).toBeDefined();
    expect(page.map.setView.mock.calls.length).toBe(moves + 1);
    expect(page.posted.filter((message) => (message as { type: string }).type === "group")).toEqual([]);
  });

  it("draws nothing of the kind on a trip map, which has no places", () => {
    const page = loadPage({ ...modelFor([]), places: null, placeGroups: null, pickup: UM_MATINA, dropoff: UM_BOLTON });
    expect(groupPins(page)).toHaveLength(0);
    expect(page.markers()).toHaveLength(2);
  });
});

describe("preview framing with real projected coordinates", () => {
  const rider = { lat: 66, lng: 10 };
  const pickup = { lat: 66.01, lng: 10.001 };
  const dropoff = { lat: 65.989, lng: 10.009 };
  const offer = { ...modelFor([], { stops: { pickup, dropoff }, rider }), preview: true };
  const trip = { ...offer, places: null, focus: "pickup" as const };
  const position = (page: Page, stop: LatLngLike) => {
    const center = centreNow(page);
    const mid = projectPoint(center.lat, center.lng, page.map.zoom);
    const at = projectPoint(stop.lat, stop.lng, page.map.zoom);
    return { x: at.x - mid.x + page.map.size.x / 2, y: at.y - mid.y + page.map.size.y / 2 };
  };

  it("fits the standard map again when a no-show replaces the client stop and the panel settles", () => {
    const back = { ...trip, preview: false, focus: "dropoff" as const, returning: true,
      dropoffKind: "office" as const, dropoff: pickup, pickup: dropoff };
    const page = loadPage(back);
    page.apply({ ...back, safeTop: 96, safeBottom: 400 });
    expect(position(page, pickup).y).toBeGreaterThan(96 + 45);
    expect(position(page, rider).y).toBeLessThan(HEIGHT - 400 - 18);
    page.map.fire("dragstart");
    const moves = page.map.setView.mock.calls.length;
    page.apply({ ...back, safeBottom: 320 });
    expect(page.map.setView.mock.calls.length).toBe(moves);
  });

  it("does not leave an idle zoom running when a measured offer arrives", () => {
    const page = loadPage({ ...modelFor([], { rider }), preview: true });
    expect(page.map.setView.mock.calls.at(-1)?.[2]).toEqual({ animate: false });
    page.apply({ ...offer, safeBottom: 440 });
    expect(position(page, pickup).y).toBeGreaterThan(96 + 45);
    expect(position(page, dropoff).y).toBeLessThan(HEIGHT - 440 - 18);
  });

  it("refits late host measurements and a resize without waiting for a new route or fix", () => {
    const page = loadPage(trip);
    const measured = { ...trip, safeTop: 110, safeBottom: 400 };
    const credit = document.createElement("div");
    credit.className = "leaflet-control-attribution";
    Object.defineProperty(credit, "offsetHeight", { value: 30 });
    const corner = document.createElement("div");
    corner.className = "leaflet-bottom leaflet-right";
    corner.appendChild(credit);
    document.body.appendChild(corner);
    page.apply(measured);
    expect(corner.style.bottom).toBe("400px");
    expect(position(page, pickup).y).toBeGreaterThan(110 + 45);
    expect(position(page, rider).y).toBeLessThan(HEIGHT - 400 - 30 - 18);
    page.map.size = point(320, 710);
    page.map.fire("resize");
    expect(position(page, pickup).y).toBeGreaterThan(110 + 45);
    expect(position(page, rider).y).toBeLessThan(710 - 400 - 30 - 18);
  });

  it.each(["dragstart", "zoomstart"])("respects %s despite panel changes and new fixes", (gesture) => {
    const page = loadPage(trip);
    page.map.fire(gesture);
    const moves = page.map.setView.mock.calls.length;
    page.apply({ ...trip, safeBottom: 300, rider: pickup, routeCoordinates: [[10, 66], [10.001, 66.01]] });
    expect(page.map.setView).toHaveBeenCalledTimes(moves);
  });

  it("keeps both offer stops above the foot and honors repeated recenter taps after a drag", () => {
    const page = loadPage(offer);
    const measured = { ...offer, safeTop: 80, safeBottom: 440, fanInsetBottom: 440 };
    page.apply(measured);
    for (const stop of [rider, pickup, dropoff]) {
      expect(position(page, stop).y).toBeGreaterThan(80 + 45);
      expect(position(page, stop).y).toBeLessThan(HEIGHT - 440 - 18);
    }
    page.map.fire("dragstart");
    const moves = page.map.setView.mock.calls.length;
    page.apply({ ...measured, safeBottom: 430 });
    expect(page.map.setView).toHaveBeenCalledTimes(moves);
    for (const request of [1, 2]) page.apply({ ...measured, view: { ...rider, zoom: 15, request } });
    expect(page.map.setView).toHaveBeenCalledTimes(moves + 2);
  });
});
