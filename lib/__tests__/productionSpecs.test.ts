import type { PickupCountItem, ProductionItem } from "@/lib/api";
import { QUANTITY_UNAVAILABLE } from "@/lib/dispatchOffer";
import { orderProductionItems, productionSpecRows } from "@/lib/productionSpecs";

const item: ProductionItem = { id: "line1", itemName: "Banner", quantity: 2, pricingUnit: "per_sqft", packageQty: null, measurement: { widthMilli: 2500, heightMilli: 4000, unit: "ft" }, structuredSpec: { material: "mesh_banner", finish: "hem_grommet", priceMinor: 20000 }, options: [{ groupName: "Print sides", label: "Both sides" }], artworkFileId: "file1", mockupFileId: null };

it("shows quantity, all measured dimensions, readable spec and selected options without money", () => {
  const rows = productionSpecRows(item);
  expect(rows).toEqual(expect.arrayContaining([{ label: "Width", value: "2.5 ft" }, { label: "Height", value: "4 ft" }, { label: "Material", value: "mesh banner" }, { label: "Print sides", value: "Both sides" }]));
  expect(JSON.stringify(rows)).not.toContain("20000");
});
it("does not infer millimetres from thousandths when old data has no unit", () => expect(productionSpecRows({ ...item, measurement: { widthMilli: 2500 } })).toContainEqual({ label: "Width", value: "2.5 (unit not recorded)" }));
it("preserves every item instead of flattening a multi-item job into its first line", () => {
  const order = { id: "order1", title: "Job", quantity: 3, size: "", material: "", productionItems: [item, { ...item, id: "line2" }] };
  expect(orderProductionItems(order).map((line) => line.id)).toEqual(["line1", "line2"]);
});
it("retains readable summary specs for legacy orders", () => {
  const items = orderProductionItems({ id: "old", title: "Legacy print", quantity: 5, size: "A4", material: "paper", finish: "matte" });
  expect(productionSpecRows(items[0])).toContainEqual({ label: "Size", value: "A4" });
});

describe("trial confirmed counts (design preview)", () => {
  const packItem: ProductionItem = {
    id: "oli_pack",
    itemName: "Stickers",
    quantity: 3,
    pricingUnit: "whole_job",
    packageQty: 50,
    measurement: null,
    structuredSpec: { finish: "round" },
    options: [{ groupName: "Cut", label: "Round" }],
    artworkFileId: "file_1",
    mockupFileId: null,
    confirmedProduct: true,
  };

  it("keeps ordinary accounts unchanged even when pickupCountItems are present", () => {
    const counts: PickupCountItem[] = [{ lineItemId: "oli_pack", itemName: "Stickers", expectedQuantity: 150 }];
    const rows = productionSpecRows(packItem, { preview: false, pickupCountItems: counts });
    expect(rows.slice(0, 3)).toEqual([
      { label: "Quantity", value: "3" },
      { label: "Unit", value: "whole job" },
      { label: "Pack size", value: "50" },
    ]);
  });

  it("shows confirmed packs and physical pieces without double-multiplying or showing whole job", () => {
    const counts: PickupCountItem[] = [{ lineItemId: "oli_pack", itemName: "Stickers", expectedQuantity: 150 }];
    const rows = productionSpecRows(packItem, { preview: true, pickupCountItems: counts });
    expect(rows).toEqual([
      { label: "Quantity", value: "3 packs of 50" },
      { label: "Total pieces", value: "150 pieces" },
      { label: "Finish", value: "round" },
      { label: "Cut", value: "Round" },
    ]);
    expect(rows.find((row) => row.label === "Unit")).toBeUndefined();
    expect(rows.find((row) => row.label === "Pack size")).toBeUndefined();
  });

  it("recovers confirmed pack count from pickupCountItems even when raw line quantity is 1", () => {
    const rawOnePack: ProductionItem = { ...packItem, id: "oli_pack_100", quantity: 1, packageQty: 100 };
    const counts: PickupCountItem[] = [{ lineItemId: "oli_pack_100", itemName: "Stickers", expectedQuantity: 300 }];
    const rows = productionSpecRows(rawOnePack, { preview: true, pickupCountItems: counts });
    expect(rows.slice(0, 2)).toEqual([
      { label: "Quantity", value: "3 packs of 100" },
      { label: "Total pieces", value: "300 pieces" },
    ]);
  });

  it("formats single pack and very large pack counts cleanly", () => {
    const onePack = productionSpecRows(
      { ...packItem, quantity: 1, packageQty: 50 },
      { preview: true, pickupCountItems: [{ lineItemId: "oli_pack", itemName: "Stickers", expectedQuantity: 50 }] },
    );
    expect(onePack.slice(0, 2)).toEqual([
      { label: "Quantity", value: "1 pack of 50" },
      { label: "Total pieces", value: "50 pieces" },
    ]);

    const huge = productionSpecRows(
      { ...packItem, quantity: 999_999, packageQty: 1_000 },
      { preview: true, pickupCountItems: [{ lineItemId: "oli_pack", itemName: "Stickers", expectedQuantity: 999_999_000 }] },
    );
    expect(huge.slice(0, 2)).toEqual([
      { label: "Quantity", value: "999,999 packs of 1,000" },
      { label: "Total pieces", value: "999,999,000 pieces" },
    ]);
  });

  it("shows confirmed physical pieces for multi-piece and custom Ask whole_job items without whole job unit", () => {
    const shirts: ProductionItem = {
      id: "oli_shirts",
      itemName: "Shirts",
      quantity: 1,
      pricingUnit: "whole_job",
      packageQty: null,
      measurement: null,
      structuredSpec: {},
      options: [{ groupName: "Size", label: "2XL" }],
      artworkFileId: null,
      mockupFileId: null,
      confirmedProduct: true,
    };
    const shirtRows = productionSpecRows(shirts, {
      preview: true,
      pickupCountItems: [{ lineItemId: "oli_shirts", itemName: "Shirts", expectedQuantity: 25 }],
    });
    expect(shirtRows).toEqual([
      { label: "Quantity", value: "25 pieces" },
      { label: "Size", value: "2XL" },
    ]);

    const askItem: ProductionItem = {
      id: "oli_ask",
      itemName: "Custom item",
      quantity: 45,
      pricingUnit: "whole_job",
      packageQty: null,
      measurement: null,
      structuredSpec: { size: "5 cm diameter" },
      options: [],
      artworkFileId: null,
      mockupFileId: null,
      confirmedProduct: true,
    };
    const askRows = productionSpecRows(askItem, {
      preview: true,
      pickupCountItems: [{ lineItemId: "oli_ask", itemName: "Custom item", expectedQuantity: 45 }],
    });
    expect(askRows).toEqual([
      { label: "Quantity", value: "45 pieces" },
      { label: "Size", value: "5 cm diameter" },
    ]);
  });

  it("never infers packs from prose in item name or notes", () => {
    const proseItem: ProductionItem = {
      id: "oli_prose",
      itemName: "Stickers (packs of 50)",
      quantity: 3,
      pricingUnit: "whole_job",
      packageQty: null,
      measurement: null,
      structuredSpec: { notes: "3 packs of 50" },
      options: [],
      artworkFileId: null,
      mockupFileId: null,
      confirmedProduct: true,
    };
    const rows = productionSpecRows(proseItem, {
      preview: true,
      pickupCountItems: [{ lineItemId: "oli_prose", itemName: "Stickers (packs of 50)", expectedQuantity: 150 }],
    });
    expect(rows[0]).toEqual({ label: "Quantity", value: "150 pieces" });
    expect(rows.find((row) => row.label === "Total pieces")).toBeUndefined();
  });

  it("matches by lineItemId regardless of pickupCountItems order", () => {
    const second: ProductionItem = { ...packItem, id: "oli_2", packageQty: null, quantity: 1 };
    const counts: PickupCountItem[] = [
      { lineItemId: "oli_2", itemName: "Flyers", expectedQuantity: 25 },
      { lineItemId: "oli_pack", itemName: "Stickers", expectedQuantity: 150 },
    ];
    expect(productionSpecRows(second, { preview: true, pickupCountItems: counts })[0]).toEqual({
      label: "Quantity",
      value: "25 pieces",
    });
    expect(productionSpecRows(packItem, { preview: true, pickupCountItems: counts })[0]).toEqual({
      label: "Quantity",
      value: "3 packs of 50",
    });
  });

  it.each([
    ["explicit null pickupCountItems", packItem, null],
    ["absent pickupCountItems", packItem, undefined],
    ["empty pickupCountItems", packItem, []],
    ["missing lineItemId", packItem, [{ lineItemId: "oli_other", itemName: "Other", expectedQuantity: 150 }]],
    [
      "duplicate lineItemId",
      packItem,
      [
        { lineItemId: "oli_pack", itemName: "Stickers", expectedQuantity: 150 },
        { lineItemId: "oli_pack", itemName: "Stickers", expectedQuantity: 150 },
      ],
    ],
    ["zero expectedQuantity", packItem, [{ lineItemId: "oli_pack", itemName: "Stickers", expectedQuantity: 0 }]],
    ["negative expectedQuantity", packItem, [{ lineItemId: "oli_pack", itemName: "Stickers", expectedQuantity: -5 }]],
    ["non-integer expectedQuantity", packItem, [{ lineItemId: "oli_pack", itemName: "Stickers", expectedQuantity: 1.5 }]],
    ["indivisible packQty", { ...packItem, packageQty: 40 }, [{ lineItemId: "oli_pack", itemName: "Stickers", expectedQuantity: 150 }]],
    ["packQty below 2", { ...packItem, packageQty: 1 }, [{ lineItemId: "oli_pack", itemName: "Stickers", expectedQuantity: 150 }]],
    ["zero packQty", { ...packItem, packageQty: 0 }, [{ lineItemId: "oli_pack", itemName: "Stickers", expectedQuantity: 150 }]],
  ])("fails closed to Quantity unavailable on %s", (_label, target, counts) => {
    const rows = productionSpecRows(target, { preview: true, pickupCountItems: counts as PickupCountItem[] | null | undefined });
    expect(rows[0]).toEqual({ label: "Quantity", value: QUANTITY_UNAVAILABLE });
    expect(rows.find((row) => row.label === "Unit")).toBeUndefined();
    expect(rows.find((row) => row.label === "Pack size")).toBeUndefined();
    expect(rows.find((row) => row.label === "Total pieces")).toBeUndefined();
  });

  const wholeJob: ProductionItem = { ...packItem, id: "line", quantity: 1, packageQty: null, options: [], structuredSpec: {}, confirmedProduct: false };
  const { confirmedProduct: _marker, ...unmarkedPack } = packItem;

  describe.each<[string, ProductionItem, number, { label: string; value: string }[]]>([
    ["scan and copy", { ...wholeJob, itemName: "Scan & copy (12 sheets × 2)" }, 1,
      [{ label: "Quantity", value: "1" }, { label: "Unit", value: "whole job" }]],
    ["a regular whole_job listing", { ...wholeJob, itemName: "Shop sign", structuredSpec: { size: "A4" } }, 1,
      [{ label: "Quantity", value: "1" }, { label: "Unit", value: "whole job" }, { label: "Size", value: "A4" }]],
    ["an older quote without a product", { ...wholeJob, itemName: "Custom quote", quantity: 25 }, 25,
      [{ label: "Quantity", value: "25" }, { label: "Unit", value: "whole job" }]],
    ["an older server without the marker", { ...unmarkedPack, id: "line", options: [], structuredSpec: {} }, 150,
      [{ label: "Quantity", value: "3" }, { label: "Unit", value: "whole job" }, { label: "Pack size", value: "50" }]],
    ["a marker that is not exactly true", { ...wholeJob, confirmedProduct: "true" as unknown as boolean }, 1,
      [{ label: "Quantity", value: "1" }, { label: "Unit", value: "whole job" }]],
    ["a measured line", { ...wholeJob, quantity: 2, pricingUnit: "per_sqft" }, 2,
      [{ label: "Quantity", value: "2" }, { label: "Unit", value: "per sqft" }]],
    ["a regular pack", { ...wholeJob, quantity: 3, pricingUnit: "per_package", packageQty: 100 }, 300,
      [{ label: "Quantity", value: "3" }, { label: "Unit", value: "per package" }, { label: "Pack size", value: "100" }]],
  ])("%s", (_name, line, expectedQuantity, released) => {
    it.each<[string, PickupCountItem[] | null | undefined]>([
      ["a count", [{ lineItemId: "line", itemName: line.itemName, expectedQuantity }]],
      ["a null count", null],
      ["no matching count", []],
      ["no count from the server", undefined],
    ])("keeps the released rows for a tester with %s", (_count, pickupCountItems) => {
      expect(productionSpecRows(line, { preview: true, pickupCountItems })).toEqual(released);
      expect(productionSpecRows(line)).toEqual(released);
    });
  });

  it("keeps the released rows for the summary line of an order without items", () => {
    const [line] = orderProductionItems({ id: "old", title: "Legacy print", quantity: 5, size: "A4", material: "paper" });
    expect(productionSpecRows(line, { preview: true, pickupCountItems: null })).toEqual(productionSpecRows(line));
  });
});
