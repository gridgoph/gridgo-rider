import type { Order } from "@/lib/api";
import {
  QUANTITY_UNAVAILABLE,
  cargoLineQuantityLabel,
  cargoLines,
  cargoTotalLabel,
  countdownLabel,
  countdownSpoken,
  currentOffer,
  offerDistanceLabel,
  offerFractionLeft,
  offerIdOf,
  offerSpecLine,
  piecesLabel,
  offerSecondsLeft,
  serverClockOffsetMs,
} from "@/lib/dispatchOffer";

const NOW = Date.parse("2026-11-18T03:00:00.000Z");

function job(partial: Partial<Order> & Pick<Order, "id">): Order {
  return {
    state: "ready_for_dispatch",
    riderId: null,
    title: "Flyers",
    quantity: 100,
    updatedAt: "2026-11-18T00:00:00.000Z",
    ...partial,
  } as Order;
}

function timed(id: string, expiresAt: string, extra: Partial<NonNullable<Order["dispatchOffer"]>> = {}): Order {
  return job({
    id,
    dispatchOffer: {
      id: `dof_${id}`,
      status: "offered",
      riderId: "user_rider",
      offeredAt: "2026-11-18T02:59:30.000Z",
      timeoutSeconds: 30,
      expiresAt,
      ...extra,
    },
  });
}

describe("reading the server's clock", () => {
  it("measures how far this phone is from the server", () => {
    expect(serverClockOffsetMs("2026-11-18T03:00:05.000Z", NOW)).toBe(5000);
    expect(serverClockOffsetMs("2026-11-18T02:59:00.000Z", NOW)).toBe(-60_000);
  });

  it("trusts the phone when the server sent no time", () => {
    expect(serverClockOffsetMs(null, NOW)).toBe(0);
    expect(serverClockOffsetMs("not a time", NOW)).toBe(0);
  });
});

describe("the one offer", () => {
  it("is the live reservation held for this rider", () => {
    const live = timed("live", "2026-11-18T03:00:20.000Z");
    expect(currentOffer([live], "user_rider", NOW)).toBe(live);
  });

  it("is gone at the server's expiry instant, whatever the phone thinks", () => {
    const ending = timed("ending", "2026-11-18T03:00:00.000Z");
    expect(currentOffer([ending], "user_rider", NOW)).toBeNull();
    expect(currentOffer([ending], "user_rider", NOW - 1)).toBe(ending);
  });

  it("is never another rider's reservation, nor one already answered", () => {
    expect(currentOffer([timed("theirs", "2026-11-18T03:00:20.000Z", { riderId: "user_other" })], "user_rider", NOW)).toBeNull();
    expect(currentOffer([timed("declined", "2026-11-18T03:00:20.000Z", { status: "declined" })], "user_rider", NOW)).toBeNull();
  });

  it("falls back to the newest open job on an API with no exclusive offers", () => {
    const older = job({ id: "older", updatedAt: "2026-11-17T00:00:00.000Z" });
    const newer = job({ id: "newer", updatedAt: "2026-11-18T00:00:00.000Z" });
    expect(currentOffer([older, newer], "user_rider", NOW)?.id).toBe("newer");
    expect(currentOffer([job({ id: "taken", riderId: "user_other" })], "user_rider", NOW)).toBeNull();
  });
});

describe("the countdown", () => {
  const offer = timed("o", "2026-11-18T03:00:18.000Z");

  it("counts whole seconds down to zero, never past the snapshotted timeout", () => {
    expect(offerSecondsLeft(offer, NOW)).toBe(18);
    expect(offerSecondsLeft(offer, NOW + 17_500)).toBe(1);
    expect(offerSecondsLeft(offer, NOW + 60_000)).toBe(0);
    // A server clock behind the offer time never shows more than was offered.
    expect(offerSecondsLeft(offer, NOW - 60_000)).toBe(30);
  });

  it("has no countdown on an untimed offer", () => {
    expect(offerSecondsLeft(job({ id: "plain" }), NOW)).toBeNull();
    expect(offerFractionLeft(job({ id: "plain" }), NOW)).toBeNull();
  });

  it("drains the bar in proportion", () => {
    expect(offerFractionLeft(offer, NOW)).toBeCloseTo(0.6);
    expect(offerFractionLeft(offer, NOW + 60_000)).toBe(0);
  });

  it("reads like a clock, and says the seconds aloud", () => {
    expect(countdownLabel(18)).toBe("0:18");
    expect(countdownLabel(75)).toBe("1:15");
    expect(countdownSpoken(1)).toBe("1 second left to accept");
    expect(countdownSpoken(12)).toBe("12 seconds left to accept");
  });
});

describe("distance and cargo", () => {
  it("states the stored distance, never a time", () => {
    expect(offerDistanceLabel(job({ id: "a", travelEstimate: { distanceMeters: 2400, durationSeconds: null, source: "x" } } as never))).toBe(
      "2.4 km from shop to drop-off",
    );
    expect(offerDistanceLabel(job({ id: "b", deliveryDistanceMeters: 640 }))).toBe("600 m from shop to drop-off");
    expect(offerDistanceLabel(job({ id: "c" }))).toBeNull();
  });

  it("lists the cargo lines, or the job itself on an older API", () => {
    const withLines = job({
      id: "a",
      cargoSummary: {
        lines: [
          { lineItemId: "l1", description: "Business cards", quantity: 200 },
          { lineItemId: "l2", description: "", quantity: 50 },
          { lineItemId: "l3", description: "Nothing", quantity: 0 },
        ],
        totalQuantity: 250,
      },
    });
    expect(cargoLines(withLines)).toEqual([
      { key: "l1", description: "Business cards", quantity: 200 },
      { key: "l2", description: "Flyers", quantity: 50 },
    ]);
    expect(cargoTotalLabel(withLines)).toBe("250 pieces");
    expect(cargoLines(job({ id: "b", quantity: 1 }))).toEqual([{ key: "b", description: "Flyers", quantity: 1 }]);
    expect(cargoTotalLabel(job({ id: "b", quantity: 1 }))).toBe("1 piece");
  });

  it("sends the offer id only for a live reservation", () => {
    expect(offerIdOf(timed("o", "2026-11-18T03:00:18.000Z"))).toBe("dof_o");
    expect(offerIdOf(timed("o", "2026-11-18T03:00:18.000Z", { status: "expired" }))).toBeNull();
    expect(offerIdOf(job({ id: "plain" }))).toBeNull();
  });
});

// QA on rider 71f6d09: " · · 1 pcs" on an offer with no size or material.
describe("offerSpecLine", () => {
  it("joins only the parts the order has, and counts pieces in words", () => {
    expect(offerSpecLine({ size: "", material: "", quantity: 1 })).toBe("1 piece");
    expect(offerSpecLine({ size: "A5", material: "matte", quantity: 1200 })).toBe("A5 · matte · 1,200 pieces");
    expect(offerSpecLine({ size: null as never, material: "matte", quantity: 0 })).toBe("matte");
    expect(offerSpecLine({ size: "", material: "", quantity: 0 })).toBeNull();
  });

  it("says one piece, and pieces for more", () => {
    expect(piecesLabel(1)).toBe("1 piece");
    expect(piecesLabel(2)).toBe("2 pieces");
    expect(piecesLabel(null)).toBeNull();
  });

  it("uses trusted cargoSummary.lines[].packageQty even on unassigned offers with productionItems: []", () => {
    const shirts = job({
      id: "ord_shirts",
      title: "Shirts",
      size: "",
      material: "",
      quantity: 1,
      productionItems: [],
      cargoSummary: {
        lines: [{ lineItemId: "oli_1", description: "Shirts", quantity: 25 }],
        totalQuantity: 25,
      },
    });
    expect(offerSpecLine(shirts)).toBe("25 pieces");
    expect(cargoTotalLabel(shirts)).toBe("25 pieces");
    expect(cargoLineQuantityLabel(cargoLines(shirts)[0]!)).toBe("× 25");

    const threePacks = job({
      id: "ord_packs",
      title: "Stickers",
      size: "",
      material: "",
      quantity: 1,
      productionItems: [],
      cargoSummary: {
        lines: [{ lineItemId: "oli_pack", description: "Stickers", quantity: 3, packageQty: 100 }],
        totalQuantity: 3,
      },
      pickupCountItems: [{ lineItemId: "oli_pack", itemName: "Stickers", expectedQuantity: 300 }],
    });
    expect(offerSpecLine(threePacks)).toBe("3 packs of 100");
    expect(cargoTotalLabel(threePacks)).toBe("3 packs of 100");
    expect(cargoLines(threePacks)).toEqual([{ key: "oli_pack", description: "Stickers", quantity: 3, packageQty: 100 }]);
    expect(cargoLineQuantityLabel(cargoLines(threePacks)[0]!)).toBe("3 packs of 100");

    const tenPacks = job({
      ...threePacks,
      id: "ord_ten_packs",
      cargoSummary: {
        lines: [{ lineItemId: "oli_pack", description: "Stickers", quantity: 10, packageQty: 100 }],
        totalQuantity: 10,
      },
    });
    expect(offerSpecLine(tenPacks)).toBe("10 packs of 100");
    expect(cargoTotalLabel(tenPacks)).toBe("10 packs of 100");

    const onePackThousands = job({
      ...threePacks,
      id: "ord_one_pack",
      cargoSummary: {
        lines: [{ lineItemId: "oli_pack", description: "Stickers", quantity: 1, packageQty: 1000 }],
        totalQuantity: 1,
      },
    });
    expect(offerSpecLine(onePackThousands)).toBe("1 pack of 1,000");
    expect(cargoTotalLabel(onePackThousands)).toBe("1 pack of 1,000");
    expect(cargoLineQuantityLabel(cargoLines(onePackThousands)[0]!)).toBe("1 pack of 1,000");

    // Different pack sizes across lines roll up cleanly to total packs without guessing one size.
    const diffPacks = job({
      id: "ord_diff_packs",
      size: "",
      material: "",
      quantity: 1,
      productionItems: [],
      cargoSummary: {
        lines: [
          { lineItemId: "oli_a", description: "Small stickers", quantity: 2, packageQty: 50 },
          { lineItemId: "oli_b", description: "Large stickers", quantity: 3, packageQty: 100 },
        ],
        totalQuantity: 5,
      },
    });
    expect(offerSpecLine(diffPacks)).toBe("5 packs");
    expect(cargoTotalLabel(diffPacks)).toBe("5 packs");
    expect(cargoLines(diffPacks).map(cargoLineQuantityLabel)).toEqual(["2 packs of 50", "3 packs of 100"]);

    // Mixed packs and pieces with productionItems: [] never mislabel packs as pieces.
    const mixed = job({
      id: "ord_mixed",
      size: "",
      material: "",
      quantity: 1,
      productionItems: [],
      cargoSummary: {
        lines: [
          { lineItemId: "oli_1", description: "Shirts", quantity: 25 },
          { lineItemId: "oli_pack", description: "Stickers", quantity: 3, packageQty: 100 },
        ],
        totalQuantity: 28,
      },
    });
    expect(offerSpecLine(mixed)).toBe("28 items");
    expect(cargoTotalLabel(mixed)).toBe("28 items");
    expect(cargoLines(mixed).map(cargoLineQuantityLabel)).toEqual(["× 25", "3 packs of 100"]);

    // Never parses description text for pack sizes.
    const descOnly = job({
      id: "ord_desc_only",
      size: "",
      material: "",
      quantity: 1,
      productionItems: [],
      cargoSummary: {
        lines: [{ lineItemId: "oli_d", description: "Stickers (packs of 100)", quantity: 3 }],
        totalQuantity: 3,
      },
    });
    expect(offerSpecLine(descOnly)).toBe("3 pieces");
    expect(cargoTotalLabel(descOnly)).toBe("3 pieces");
  });

  it("shows Quantity unavailable on card and header for any bad/null line even outside the first 3", () => {
    const nullTotal = job({
      id: "ord_null_total",
      title: "Shirts",
      size: "",
      material: "",
      quantity: 1,
      productionItems: [],
      cargoSummary: {
        lines: [{ lineItemId: "oli_1", description: "Shirts", quantity: null }],
        totalQuantity: null,
      },
    });
    expect(cargoLines(nullTotal)).toEqual([{ key: "oli_1", description: "Shirts", quantity: null }]);
    expect(cargoLineQuantityLabel(cargoLines(nullTotal)[0]!)).toBe(QUANTITY_UNAVAILABLE);
    expect(cargoTotalLabel(nullTotal)).toBe(QUANTITY_UNAVAILABLE);
    expect(offerSpecLine(nullTotal)).toBe(QUANTITY_UNAVAILABLE);

    // Fourth line (outside OfferSheet's first 3 lines) has null quantity: header and Jobs card must still show unavailable.
    const badFourthLine = job({
      id: "ord_bad_fourth",
      title: "Mixed order",
      size: "2XL",
      material: "",
      quantity: 1,
      productionItems: [],
      cargoSummary: {
        lines: [
          { lineItemId: "oli_1", description: "Shirts", quantity: 25 },
          { lineItemId: "oli_2", description: "Mugs", quantity: 10 },
          { lineItemId: "oli_3", description: "Caps", quantity: 5 },
          { lineItemId: "oli_4", description: "Bags", quantity: null },
        ],
        totalQuantity: null,
      },
    });
    expect(cargoLines(badFourthLine)[3]).toEqual({ key: "oli_4", description: "Bags", quantity: null });
    expect(cargoTotalLabel(badFourthLine)).toBe(QUANTITY_UNAVAILABLE);
    expect(offerSpecLine(badFourthLine)).toBe(`2XL · ${QUANTITY_UNAVAILABLE}`);

    const unsafeQty = job({
      id: "ord_unsafe",
      size: "A5",
      material: "",
      quantity: 1,
      productionItems: [],
      cargoSummary: {
        lines: [{ lineItemId: "oli_1", description: "Shirts", quantity: 1.5 }],
        totalQuantity: Number.MAX_SAFE_INTEGER + 1,
      },
    });
    expect(cargoLines(unsafeQty)).toEqual([{ key: "oli_1", description: "Shirts", quantity: null }]);
    expect(cargoTotalLabel(unsafeQty)).toBe(QUANTITY_UNAVAILABLE);
    expect(offerSpecLine(unsafeQty)).toBe(`A5 · ${QUANTITY_UNAVAILABLE}`);
  });

  it("keeps legacy fallback when cargoSummary is absent and productionItems fallback for older APIs", () => {
    const legacy = job({ id: "old", size: "A4", material: "gloss", quantity: 1200, cargoSummary: null });
    expect(offerSpecLine(legacy)).toBe("A4 · gloss · 1,200 pieces");
    expect(cargoTotalLabel(legacy)).toBe("1,200 pieces");
    expect(cargoLines(legacy)).toEqual([{ key: "old", description: "Flyers", quantity: 1200 }]);

    const olderApiPack = job({
      id: "ord_old_pack",
      size: "",
      material: "",
      quantity: 1,
      cargoSummary: {
        lines: [{ lineItemId: "oli_pack", description: "Stickers", quantity: 3 }],
        totalQuantity: 3,
      },
      productionItems: [{
        id: "oli_pack",
        itemName: "Stickers",
        quantity: 1,
        pricingUnit: "whole_job",
        packageQty: 100,
        measurement: null,
        structuredSpec: {},
        options: [],
        artworkFileId: null,
        mockupFileId: null,
      }],
    });
    expect(offerSpecLine(olderApiPack)).toBe("3 packs of 100");
    expect(cargoTotalLabel(olderApiPack)).toBe("3 packs of 100");
  });
});
