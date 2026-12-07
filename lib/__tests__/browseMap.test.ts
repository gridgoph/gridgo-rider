import { firstOpenView, groupablePlaces, groupListHeight, parseBrowseMapMessage, shopOrderBadges, shopsToMapPlaces, stopSizes, viewOn } from "@/lib/browseMap";
import { chipSize } from "@/lib/pinGroups";

describe("browse map messages", () => {
  it("accepts a pin tap and ignores everything else", () => {
    expect(parseBrowseMapMessage(JSON.stringify({ type: "place", id: "shop-vicenta" }))).toEqual({
      type: "place",
      id: "shop-vicenta",
    });
    expect(parseBrowseMapMessage("{")).toBeNull();
    expect(parseBrowseMapMessage(JSON.stringify({ type: "route" }))).toBeNull();
    expect(parseBrowseMapMessage(JSON.stringify({ type: "place", id: "  " }))).toBeNull();
  });

  it("accepts a building's list of shops, and nothing malformed", () => {
    expect(parseBrowseMapMessage(JSON.stringify({ type: "group", ids: ["a", "b"] }))).toEqual({ type: "group", ids: ["a", "b"] });
    expect(parseBrowseMapMessage(JSON.stringify({ type: "group", ids: [] }))).toBeNull();
    expect(parseBrowseMapMessage(JSON.stringify({ type: "group", ids: ["a", 3] }))).toBeNull();
    expect(parseBrowseMapMessage(JSON.stringify({ type: "group", ids: ["a", " "] }))).toBeNull();
    expect(parseBrowseMapMessage(JSON.stringify({ type: "group", ids: "a" }))).toBeNull();
  });

  it("caps a building's list at the room the map screen leaves, never the window", () => {
    // 740pt map screen, 70pt top strip, 230pt panel: 740 - 70 - 230 - 60 (locate row) - 24.
    expect(groupListHeight(740, 70, 230)).toBe(356);
    expect(groupListHeight(400, 70, 230)).toBe(120);
    expect(groupListHeight(0, 70, 230)).toBe(240);
  });

  it("reads places for grouping index for index: shops can group, GRIDGO Office never", () => {
    const pins = groupablePlaces(
      [
        { id: "gridgo-office", name: "GRIDGO Office", lat: 7.09, lng: 125.62, kind: "office" },
        { id: "shop_a", name: "Shop A", lat: 7.1, lng: 125.6, kind: "shop", badge: 2 },
        { id: "shop_b", name: "Shop B", lat: 7.1, lng: 125.6 },
      ],
      "shop_b",
    );
    expect(pins.map((row) => row.id)).toEqual(["gridgo-office", "shop_a", "shop_b"]);
    expect(pins[0]).toMatchObject({ alone: true, kind: "office" });
    expect(pins[1]).toMatchObject({ badge: 2, label: "", open: true, selected: false });
    expect(pins[2]).toMatchObject({ kind: "shop", selected: true, name: "Shop B" });
    expect(pins[2].alone).toBeUndefined();
  });

  it("keeps the shop an offer's pickup marker stands for out of every group", () => {
    const places = [
      { id: "shop_a", name: "Shop A", lat: 7.1, lng: 125.6 },
      { id: "shop_b", name: "Shop B", lat: 7.1, lng: 125.6 },
    ];
    expect(groupablePlaces(places, null, "shop_a").map((row) => !!row.alone)).toEqual([true, false]);
    expect(groupablePlaces(places, null, null).map((row) => !!row.alone)).toEqual([false, false]);
  });

  it("measures an offer's stop markers with their captions, at the phone's text scale", () => {
    const sizes = stopSizes("Test Print Shop, Matina", "", 1);
    const shop = chipSize({ caption: "Test Print Shop" });
    expect(sizes.pickup).toEqual([Math.round(shop.width), Math.round(shop.height), Math.round(shop.dy)]);
    // An empty drop-off label is drawn as "Client", as the page draws it.
    const client = chipSize({ caption: "Client" });
    expect(sizes.dropoff[0]).toBe(Math.round(client.width));
    expect(stopSizes("Test Print Shop", "C", 1.3).pickup[1]).toBeGreaterThan(sizes.pickup[1]);
  });

  it("keeps shop identity when projecting onto the map model", () => {
    expect(
      shopsToMapPlaces([
        {
          id: "user_lovis_printshop",
          name: "Lovis Printshop",
          address: "Iñigo, Corner Cervantes St, Poblacion, Davao City",
          lat: 7.1,
          lng: 125.6,
        },
        {
          id: "gridgo-office",
          name: "GRIDGO Office",
          address: "Poblacion District, Davao City",
          lat: 7.09,
          lng: 125.62,
          kind: "office",
        },
      ]),
    ).toEqual([
      { id: "user_lovis_printshop", name: "Lovis Printshop", lat: 7.1, lng: 125.6, kind: "shop" },
      { id: "gridgo-office", name: "GRIDGO Office", lat: 7.09, lng: 125.62, kind: "office" },
    ]);
    expect(viewOn({ lat: 7.19, lng: 125.45 }, 14)).toEqual({
      lat: 7.19,
      lng: 125.45,
      zoom: 14,
    });
    expect(firstOpenView({ lat: 7.07, lng: 125.61 }, { lat: 7.19, lng: 125.45 }, 13)).toEqual({
      lat: 7.07,
      lng: 125.61,
      zoom: 15,
    });
    expect(firstOpenView(null, { lat: 7.19, lng: 125.45 }, 13)).toEqual({
      lat: 7.19,
      lng: 125.45,
      zoom: 13,
    });
  });
});

describe("shop order badges", () => {
  it("counts the rider's own orders by the shop they leave from, once each", () => {
    const offer = { id: "ord_1", supplierId: "user_shop_a" };
    const trip = { id: "ord_2", supplierId: "user_shop_a" };
    expect(shopOrderBadges([offer, trip, offer, null, undefined, { id: "ord_3", supplierId: "user_shop_b" }])).toEqual({
      user_shop_a: 2,
      user_shop_b: 1,
    });
  });

  it("puts the count on the shop's pin and nowhere else", () => {
    const places = shopsToMapPlaces(
      [
        { id: "user_shop_a", kind: "shop", name: "A", address: "A St", lat: 7, lng: 125 },
        { id: "user_shop_b", kind: "shop", name: "B", address: "B St", lat: 7.1, lng: 125.1 },
      ] as never,
      { user_shop_a: 2 },
    );
    expect(places.find((place) => place.id === "user_shop_a")?.badge).toBe(2);
    expect(places.find((place) => place.id === "user_shop_b")?.badge).toBeUndefined();
  });
});
