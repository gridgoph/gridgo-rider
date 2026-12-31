import { Dimensions } from "react-native";
import { render, screen } from "@testing-library/react-native";

import { PickupCountField } from "@/components/PickupCountField";
import { ProductionSpecifications } from "@/components/ProductionSpecifications";
import { DesignPreview } from "@/hooks/useDesignPreview";
import type { Order } from "@/lib/api";

const baseOrder = {
  id: "ord_spec",
  clientId: "user_client",
  supplierId: "user_shop",
  riderId: "user_rider",
  state: "rider_assigned",
  productId: "prod_stickers",
  title: "Stickers",
  quantity: 3,
  size: "",
  material: "",
  deadline: null,
  address: "Matina, Davao City",
  zone: "davao_south",
  deliveryFeeMinor: 5000,
  timeline: [],
} as unknown as Order;

function renderSpecs(order: Order, preview: boolean) {
  const element = <ProductionSpecifications order={order} />;
  return render(preview ? <DesignPreview.Provider value={true}>{element}</DesignPreview.Provider> : element);
}

describe("ProductionSpecifications post-offer quantity display", () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("shows 3 packs of 50 and 150 pieces in preview without whole job, while ordinary accounts stay unchanged", async () => {
    const order = {
      ...baseOrder,
      productionItems: [
        {
          id: "oli_1",
          itemName: "Stickers",
          quantity: 3,
          pricingUnit: "whole_job",
          packageQty: 50,
          measurement: null,
          structuredSpec: {},
          options: [{ groupName: "Cut", label: "Round" }],
          artworkFileId: "file_1",
          mockupFileId: null,
          confirmedProduct: true,
        },
      ],
      pickupCountItems: [{ lineItemId: "oli_1", itemName: "Stickers", expectedQuantity: 150 }],
    } as unknown as Order;

    const view = await renderSpecs(order, false);
    expect(screen.getByText("3")).toBeTruthy();
    expect(screen.getByText("whole job")).toBeTruthy();
    expect(screen.getByText("50")).toBeTruthy();
    expect(screen.queryByText("3 packs of 50")).toBeNull();

    await view.rerender(
      <DesignPreview.Provider value={true}>
        <ProductionSpecifications order={order} />
      </DesignPreview.Provider>,
    );
    expect(screen.getByText("3 packs of 50")).toBeTruthy();
    expect(screen.getByText("Total pieces")).toBeTruthy();
    expect(screen.getByText("150 pieces")).toBeTruthy();
    expect(screen.getByText("Round")).toBeTruthy();
    expect(screen.queryByText("whole job")).toBeNull();
    expect(screen.queryByText("Pack size")).toBeNull();
  });

  it("shows 45 pieces for a custom Ask whole_job order in preview without whole job unit", async () => {
    const order = {
      ...baseOrder,
      title: "Custom item",
      quantity: 45,
      productionItems: [
        {
          id: "oli_ask",
          itemName: "Custom item",
          quantity: 45,
          pricingUnit: "whole_job",
          packageQty: null,
          measurement: null,
          structuredSpec: { size: "5 cm diameter" },
          options: [],
          artworkFileId: "file_1",
          mockupFileId: null,
          confirmedProduct: true,
        },
      ],
      pickupCountItems: [{ lineItemId: "oli_ask", itemName: "Custom item", expectedQuantity: 45 }],
    } as unknown as Order;

    await renderSpecs(order, true);
    expect(screen.getByText("45 pieces")).toBeTruthy();
    expect(screen.getByText("5 cm diameter")).toBeTruthy();
    expect(screen.queryByText("whole job")).toBeNull();
  });

  it("shows Quantity unavailable when pickupCountItems is null in preview", async () => {
    const order = {
      ...baseOrder,
      quantity: 1,
      productionItems: [
        {
          id: "oli_bad",
          itemName: "Shirts",
          quantity: 1,
          pricingUnit: "whole_job",
          packageQty: null,
          measurement: null,
          structuredSpec: {},
          options: [],
          artworkFileId: null,
          mockupFileId: null,
          confirmedProduct: true,
        },
      ],
      pickupCountItems: null,
    } as unknown as Order;

    await renderSpecs(order, true);
    expect(screen.getByText("Quantity unavailable")).toBeTruthy();
    expect(screen.queryByText("1")).toBeNull();
    expect(screen.queryByText("whole job")).toBeNull();
  });

  const shirts = { id: "oli_shirts", itemName: "Shirts", quantity: 1, pricingUnit: "whole_job", packageQty: null, measurement: null,
    structuredSpec: {}, options: [], artworkFileId: null, mockupFileId: null, confirmedProduct: true };
  const flyers = { ...shirts, id: "oli_flyers", itemName: "Flyers", quantity: 4, pricingUnit: "per_package", packageQty: 100, confirmedProduct: false };

  it("changes only the marked line of a mixed order, and keeps regular facts when no count is safe", async () => {
    const order = {
      ...baseOrder,
      productionItems: [shirts, flyers],
      pickupCountItems: [
        { lineItemId: "oli_shirts", itemName: "Shirts", expectedQuantity: 25 },
        { lineItemId: "oli_flyers", itemName: "Flyers", expectedQuantity: 400 },
      ],
    } as unknown as Order;
    const view = await renderSpecs(order, true);
    expect(screen.getByText("25 pieces")).toBeTruthy();
    for (const value of ["4", "per package", "100"]) expect(screen.getByText(value)).toBeTruthy();

    await view.rerender(
      <DesignPreview.Provider value={true}>
        <ProductionSpecifications order={{ ...order, pickupCountItems: null }} />
      </DesignPreview.Provider>,
    );
    expect(screen.getAllByText("Quantity unavailable")).toHaveLength(1);
    for (const value of ["4", "per package", "100"]) expect(screen.getByText(value)).toBeTruthy();
  });

  it("keeps the released row layout on regular lines at 2x text", async () => {
    jest.spyOn(Dimensions, "get").mockReturnValue({ width: 360, height: 800, scale: 2, fontScale: 2 });
    await renderSpecs({ ...baseOrder, productionItems: [flyers], pickupCountItems: null } as unknown as Order, true);
    const row = screen.getByText("per package").parent as unknown as { props: { className?: string } };
    expect(String(row.props.className ?? "")).toContain("flex-row");
  });

  it("stacks spec rows vertically at 2x text on 360px in preview so large pack counts do not squeeze", async () => {
    jest.spyOn(Dimensions, "get").mockReturnValue({ width: 360, height: 800, scale: 2, fontScale: 2 });
    const order = {
      ...baseOrder,
      productionItems: [
        {
          id: "oli_big",
          itemName: "Stickers",
          quantity: 999_999,
          pricingUnit: "whole_job",
          packageQty: 1_000,
          measurement: null,
          structuredSpec: {},
          options: [],
          artworkFileId: null,
          mockupFileId: null,
          confirmedProduct: true,
        },
      ],
      pickupCountItems: [{ lineItemId: "oli_big", itemName: "Stickers", expectedQuantity: 999_999_000 }],
    } as unknown as Order;

    await renderSpecs(order, true);
    const valueNode = screen.getByText("999,999 packs of 1,000");
    const row = valueNode.parent as unknown as { props: { className?: string } };
    expect(String(row.props.className ?? "")).not.toContain("flex-row");
    expect(screen.getByText("999,999,000 pieces")).toBeTruthy();
  });

  it("preserves counter count checks: rejects 3 as 147 short for 150-piece packs and 46 as 1 over for 45 pieces", async () => {
    const packCount = { lineItemId: "oli_1", itemName: "Stickers", expectedQuantity: 150 };
    const view = await render(<PickupCountField item={packCount} counted={3} onChange={jest.fn()} />);
    expect(screen.getByText("Expected 150")).toBeTruthy();
    expect(screen.getByText("147 short")).toBeTruthy();

    await view.rerender(<PickupCountField item={packCount} counted={150} onChange={jest.fn()} />);
    expect(screen.getByText("Matches")).toBeTruthy();

    const askCount = { lineItemId: "oli_ask", itemName: "Custom item", expectedQuantity: 45 };
    await view.rerender(<PickupCountField item={askCount} counted={46} onChange={jest.fn()} />);
    expect(screen.getByText("Expected 45")).toBeTruthy();
    expect(screen.getByText("1 over")).toBeTruthy();

    await view.rerender(<PickupCountField item={askCount} counted={45} onChange={jest.fn()} />);
    expect(screen.getByText("Matches")).toBeTruthy();
  });
});
