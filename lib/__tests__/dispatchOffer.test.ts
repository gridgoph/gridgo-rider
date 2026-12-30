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

  it("keeps ordinary non-preview accounts on the released strings and algorithm", () => {
    const packOrder = job({
      id: "ord_regular_pack",
      size: "A5",
      material: "matte",
      quantity: 2,
      productionItems: [],
      cargoSummary: {
        lines: [
          { lineItemId: "oli_1", description: "Shirts", quantity: 25 },
          { lineItemId: "oli_2", description: "Stickers", quantity: 10, packageQty: 100 },
        ],
        totalQuantity: 35,
      },
    });
    // Ordinary accounts: OfferCard uses order.quantity, OfferSheet uses total pieces without preview pack labels.
    expect(offerSpecLine(packOrder)).toBe("A5 · matte · 2 pieces");
    expect(offerSpecLine(packOrder, { preview: false })).toBe("A5 · matte · 2 pieces");
    expect(cargoTotalLabel(packOrder)).toBe("35 pieces");
    expect(cargoLines(packOrder)).toEqual([
      { key: "oli_1", description: "Shirts", quantity: 25 },
      { key: "oli_2", description: "Stickers", quantity: 10 },
    ]);
    // Empty summary on ordinary account stays null (no Quantity unavailable).
    expect(cargoTotalLabel(job({ id: "empty_ord", quantity: 0, cargoSummary: { lines: [], totalQuantity: 0 } }))).toBeNull();
    expect(offerSpecLine({ size: "", material: "", quantity: 0, cargoSummary: { lines: [], totalQuantity: 0 } })).toBeNull();
  });

  it("uses trusted cargoSummary.lines[].packageQty and keeps mixed units apart in tester preview", () => {
    const preview = { preview: true } as const;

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
    expect(offerSpecLine(shirts, preview)).toBe("25 pieces");
    expect(cargoTotalLabel(shirts, preview)).toBe("25 pieces");
    expect(cargoLineQuantityLabel(cargoLines(shirts, preview)[0]!)).toBe("× 25");

    const threePacks = job({
      id: "ord_packs",
      title: "Stickers",
      size: "",
      material: "",
      quantity: 1,
      productionItems: [],
      cargoSummary: {
        lines: [{ lineItemId: "oli_pack", description: "Stickers (packs of 100)", quantity: 3, packageQty: 100 }],
        totalQuantity: 3,
      },
      pickupCountItems: [{ lineItemId: "oli_pack", itemName: "Stickers", expectedQuantity: 300 }],
    });
    expect(offerSpecLine(threePacks, preview)).toBe("3 packs of 100");
    expect(cargoTotalLabel(threePacks, preview)).toBe("3 packs of 100");
    // Exact trailing "(packs of 100)" is stripped when trusted packageQty is already shown beside the line.
    expect(cargoLines(threePacks, preview)).toEqual([{ key: "oli_pack", description: "Stickers", quantity: 3, packageQty: 100 }]);
    expect(cargoLineQuantityLabel(cargoLines(threePacks, preview)[0]!)).toBe("3 packs of 100");

    const tenPacks = job({
      ...threePacks,
      id: "ord_ten_packs",
      cargoSummary: {
        lines: [{ lineItemId: "oli_pack", description: "Stickers", quantity: 10, packageQty: 100 }],
        totalQuantity: 10,
      },
    });
    expect(offerSpecLine(tenPacks, preview)).toBe("10 packs of 100");
    expect(cargoTotalLabel(tenPacks, preview)).toBe("10 packs of 100");

    const onePackThousands = job({
      ...threePacks,
      id: "ord_one_pack",
      cargoSummary: {
        lines: [{ lineItemId: "oli_pack", description: "Stickers", quantity: 1, packageQty: 1000 }],
        totalQuantity: 1,
      },
    });
    expect(offerSpecLine(onePackThousands, preview)).toBe("1 pack of 1,000");
    expect(cargoTotalLabel(onePackThousands, preview)).toBe("1 pack of 1,000");
    expect(cargoLineQuantityLabel(cargoLines(onePackThousands, preview)[0]!)).toBe("1 pack of 1,000");

    // Reproducer from review finding 1: mixed packs (different sizes) + pieces keeps units apart ("14 packs + 25 pieces").
    const mixedFourLines = job({
      id: "ord_mixed_four",
      size: "",
      material: "",
      quantity: 1,
      productionItems: [],
      cargoSummary: {
        lines: [
          { lineItemId: "oli_1", description: "Flyers", quantity: 10, packageQty: 100 },
          { lineItemId: "oli_2", description: "Stickers", quantity: 3, packageQty: 50 },
          { lineItemId: "oli_3", description: "Shirts", quantity: 25 },
          { lineItemId: "oli_4", description: "Business cards", quantity: 1, packageQty: 100 },
        ],
        totalQuantity: 39,
      },
    });
    expect(offerSpecLine(mixedFourLines, preview)).toBe("14 packs + 25 pieces");
    expect(cargoTotalLabel(mixedFourLines, preview)).toBe("14 packs + 25 pieces");
    expect(cargoLines(mixedFourLines, preview).map(cargoLineQuantityLabel)).toEqual([
      "10 packs of 100",
      "3 packs of 50",
      "× 25",
      "1 pack of 100",
    ]);

    // Mixed uniform pack + pieces preserves pack size and keeps units apart.
    const mixedUniform = job({
      id: "ord_mixed_uniform",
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
    expect(offerSpecLine(mixedUniform, preview)).toBe("3 packs of 100 + 25 pieces");
    expect(cargoTotalLabel(mixedUniform, preview)).toBe("3 packs of 100 + 25 pieces");

    // Never parses description text for pack sizes when packageQty is absent.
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
    expect(offerSpecLine(descOnly, preview)).toBe("3 pieces");
    expect(cargoTotalLabel(descOnly, preview)).toBe("3 pieces");
    expect(cargoLines(descOnly, preview)[0]?.description).toBe("Stickers (packs of 100)");
  });

  it("shows Quantity unavailable in preview for explicit 0, null, bad 4th line, empty summary, or ambiguous total", () => {
    const preview = { preview: true } as const;

    const zeroLine = job({
      id: "ord_zero_line",
      title: "Shirts",
      size: "",
      material: "",
      quantity: 1,
      productionItems: [],
      cargoSummary: {
        lines: [{ lineItemId: "oli_1", description: "Shirts", quantity: 0 }],
        totalQuantity: null,
      },
    });
    expect(cargoLines(zeroLine, preview)).toEqual([{ key: "oli_1", description: "Shirts", quantity: null }]);
    expect(cargoLineQuantityLabel(cargoLines(zeroLine, preview)[0]!)).toBe(QUANTITY_UNAVAILABLE);
    expect(cargoTotalLabel(zeroLine, preview)).toBe(QUANTITY_UNAVAILABLE);
    expect(offerSpecLine(zeroLine, preview)).toBe(QUANTITY_UNAVAILABLE);

    const emptyZero = job({
      id: "ord_empty_zero",
      title: "Shirts",
      size: "",
      material: "",
      quantity: 1,
      productionItems: [],
      cargoSummary: { lines: [], totalQuantity: 0 },
    });
    expect(cargoTotalLabel(emptyZero, preview)).toBe(QUANTITY_UNAVAILABLE);
    expect(offerSpecLine(emptyZero, preview)).toBe(QUANTITY_UNAVAILABLE);

    // Fourth line (outside OfferSheet's first 3 lines) has null quantity: header and Jobs card still show unavailable.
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
    expect(cargoLines(badFourthLine, preview)[3]).toEqual({ key: "oli_4", description: "Bags", quantity: null });
    expect(cargoTotalLabel(badFourthLine, preview)).toBe(QUANTITY_UNAVAILABLE);
    expect(offerSpecLine(badFourthLine, preview)).toBe(`2XL · ${QUANTITY_UNAVAILABLE}`);

    // Ambiguous total (does not match sum of lines) refuses to guess.
    const mismatchedTotal = job({
      id: "ord_mismatch",
      size: "",
      material: "",
      quantity: 1,
      productionItems: [],
      cargoSummary: {
        lines: [{ lineItemId: "oli_1", description: "Shirts", quantity: 25 }],
        totalQuantity: 99,
      },
    });
    expect(cargoTotalLabel(mismatchedTotal, preview)).toBe(QUANTITY_UNAVAILABLE);
    expect(offerSpecLine(mismatchedTotal, preview)).toBe(QUANTITY_UNAVAILABLE);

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
    expect(cargoLines(unsafeQty, preview)).toEqual([{ key: "oli_1", description: "Shirts", quantity: null }]);
    expect(cargoTotalLabel(unsafeQty, preview)).toBe(QUANTITY_UNAVAILABLE);
    expect(offerSpecLine(unsafeQty, preview)).toBe(`A5 · ${QUANTITY_UNAVAILABLE}`);
  });

  it("keeps legacy fallback when cargoSummary is absent and productionItems fallback in preview", () => {
    const preview = { preview: true } as const;
    const legacy = job({ id: "old", size: "A4", material: "gloss", quantity: 1200, cargoSummary: null });
    expect(offerSpecLine(legacy, preview)).toBe("A4 · gloss · 1,200 pieces");
    expect(cargoTotalLabel(legacy, preview)).toBe("1,200 pieces");
    expect(cargoLines(legacy, preview)).toEqual([{ key: "old", description: "Flyers", quantity: 1200 }]);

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
    expect(offerSpecLine(olderApiPack, preview)).toBe("3 packs of 100");
    expect(cargoTotalLabel(olderApiPack, preview)).toBe("3 packs of 100");
  });
});
