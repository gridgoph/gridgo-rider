import { Dimensions } from "react-native";
import { render, screen, within } from "@testing-library/react-native";

import { OfferSheet } from "@/components/OfferSheet";
import { DesignPreview } from "@/hooks/useDesignPreview";
import type { Order } from "@/lib/api";

jest.mock("@/lib/api", () => ({
  ...jest.requireActual("@/lib/api"),
  getRiderCommissionFree: jest.fn(),
}));

jest.mock("@/hooks/useRoute", () => ({
  useRoute: () => ({ route: null, loading: false }),
}));

const baseOffer = {
  id: "ord_cargo",
  clientId: "user_client",
  supplierId: "user_shop",
  riderId: null,
  state: "ready_for_dispatch",
  productId: "prod_cards",
  title: "Calling Cards",
  quantity: 39,
  size: "A5",
  material: "matte",
  deadline: null,
  address: "Matina Crossing, Davao City",
  zone: "davao_south",
  subtotalMinor: 77000,
  deliveryFeeMinor: 5000,
  deliveryDistanceMeters: 2400,
  totalMinor: 82000,
  downpaymentMinor: 61500,
  balanceMinor: 20500,
  paymentMethod: "qr_manual",
  paymentStatus: "authorized",
  promisedDate: null,
  artworkName: null,
  createdAt: "2026-08-01T00:00:00.000Z",
  updatedAt: "2026-08-01T00:00:00.000Z",
  timeline: [],
} as unknown as Order;

function renderSheet(offer: Order, preview: boolean) {
  const element = (
    <OfferSheet
      offer={offer}
      secondsLeft={25}
      fractionLeft={25 / 30}
      busy={null}
      error={null}
      onAccept={jest.fn()}
      onDecline={jest.fn()}
    />
  );
  return render(preview ? <DesignPreview.Provider value={true}>{element}</DesignPreview.Provider> : element);
}

describe("OfferSheet cargo display", () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("keeps ordinary accounts on the released cargo labels and hides empty cargo", async () => {
    const offer = {
      ...baseOffer,
      productionItems: [],
      cargoSummary: {
        lines: [
          { lineItemId: "li_1", description: "Calling Cards (packs of 100)", quantity: 10, packageQty: 100 },
          { lineItemId: "li_2", description: "Flyers", quantity: 25 },
        ],
        totalQuantity: 35,
        itemCount: 2,
      },
    } as unknown as Order;

    const view = await renderSheet(offer, false);
    expect(screen.getByText("Cargo, 35 pieces")).toBeTruthy();
    expect(screen.getByText("Calling Cards (packs of 100)")).toBeTruthy();
    expect(screen.getByText("× 10")).toBeTruthy();
    expect(screen.getByText("× 25")).toBeTruthy();
    expect(screen.queryByText(/10 packs/)).toBeNull();

    await view.rerender(
      <OfferSheet
        offer={{ ...baseOffer, quantity: 0, productionItems: [], cargoSummary: { lines: [], totalQuantity: 0, itemCount: 0 } } as unknown as Order}
        secondsLeft={25}
        fractionLeft={25 / 30}
        busy={null}
        error={null}
        onAccept={jest.fn()}
        onDecline={jest.fn()}
      />,
    );
    expect(screen.queryByText(/Cargo/)).toBeNull();
    expect(screen.queryByText(/Quantity unavailable/)).toBeNull();
  });

  it("shows separate pack and piece subtotals without repeating (packs of N) in preview", async () => {
    const offer = {
      ...baseOffer,
      productionItems: [],
      cargoSummary: {
        lines: [
          { lineItemId: "li_1", description: "Calling Cards (packs of 100)", quantity: 10, packageQty: 100 },
          { lineItemId: "li_2", description: "Stickers (packs of 250)", quantity: 4, packageQty: 250 },
          { lineItemId: "li_3", description: "Flyers", quantity: 25 },
        ],
        totalQuantity: 39,
        itemCount: 3,
      },
    } as unknown as Order;

    await renderSheet(offer, true);
    expect(screen.getByText("Cargo, 14 packs + 25 pieces")).toBeTruthy();
    expect(screen.getByText("Calling Cards")).toBeTruthy();
    expect(screen.getByText("10 packs of 100")).toBeTruthy();
    expect(screen.getByText("Stickers")).toBeTruthy();
    expect(screen.getByText("4 packs of 250")).toBeTruthy();
    expect(screen.getByText("Flyers")).toBeTruthy();
    expect(screen.getByText("× 25")).toBeTruthy();
    expect(screen.queryByText("Calling Cards (packs of 100)")).toBeNull();
  });

  it("keeps the cargo box visible with Quantity unavailable for empty or zero-quantity cargo in preview", async () => {
    const emptyOffer = {
      ...baseOffer,
      quantity: 0,
      productionItems: [],
      cargoSummary: { lines: [], totalQuantity: 0, itemCount: 0 },
    } as unknown as Order;

    const view = await renderSheet(emptyOffer, true);
    expect(screen.getByText("Cargo, Quantity unavailable")).toBeTruthy();
    expect(screen.queryByText(/× null/)).toBeNull();

    const zeroLineOffer = {
      ...baseOffer,
      quantity: 0,
      productionItems: [],
      cargoSummary: {
        lines: [{ lineItemId: "li_1", description: "Calling Cards", quantity: 0, packageQty: 100 }],
        totalQuantity: 0,
        itemCount: 1,
      },
    } as unknown as Order;

    await view.rerender(
      <DesignPreview.Provider value={true}>
        <OfferSheet
          offer={zeroLineOffer}
          secondsLeft={25}
          fractionLeft={25 / 30}
          busy={null}
          error={null}
          onAccept={jest.fn()}
          onDecline={jest.fn()}
        />
      </DesignPreview.Provider>,
    );
    expect(screen.getByText("Cargo, Quantity unavailable")).toBeTruthy();
    expect(screen.getByText("Calling Cards")).toBeTruthy();
    expect(screen.getByText("Quantity unavailable")).toBeTruthy();
    expect(screen.queryByText(/× null/)).toBeNull();
  });

  it("wraps cargo lines without single-line truncation at 2x text on 360px in preview", async () => {
    jest.spyOn(Dimensions, "get").mockReturnValue({ width: 360, height: 800, scale: 2, fontScale: 2 });
    const offer = {
      ...baseOffer,
      productionItems: [],
      cargoSummary: {
        lines: [
          {
            lineItemId: "li_1",
            description: "Matte Laminated Business Cards Double-Sided Full Color (packs of 100)",
            quantity: 10,
            packageQty: 100,
          },
        ],
        totalQuantity: 10,
        itemCount: 1,
      },
    } as unknown as Order;

    await renderSheet(offer, true);
    const description = screen.getByText("Matte Laminated Business Cards Double-Sided Full Color");
    expect(description.props.numberOfLines).toBeUndefined();
    expect(screen.getByText("Cargo, 10 packs of 100")).toBeTruthy();
    expect(screen.getByText("10 packs of 100")).toBeTruthy();
  });
});

describe("OfferSheet location sharing", () => {
  const line = /can see your position until pickup, then/;
  afterEach(() => jest.restoreAllMocks());

  it("tells a trial rider who sees them, beside Accept and not in the scrolling details", async () => {
    await renderSheet({ ...baseOffer, fulfillmentMode: "delivery" } as Order, true);
    expect(screen.getByText("The shop can see your position until pickup, then the client until delivery. GRIDGO can see it throughout.")).toBeTruthy();
    expect(within(screen.getByTestId("offer-details")).queryByText(line)).toBeNull();
  });

  it("names the whole group on a group door delivery, once at large text", async () => {
    jest.spyOn(Dimensions, "get").mockReturnValue({ width: 390, height: 844, scale: 2, fontScale: 2 });
    await renderSheet({ ...baseOffer, fulfillmentMode: "delivery", groupOrder: { id: "grp_1", memberCount: 5, hostName: "Host" } } as Order, true);
    const shown = screen.getAllByText(line);
    expect(shown).toHaveLength(1);
    expect(shown[0]).toHaveTextContent(/then the whole group until delivery/);
    // It scrolls with the details and is never cut short.
    expect(within(screen.getByTestId("offer-details")).getByText(line).props.numberOfLines).toBeUndefined();
  });

  it("never says the client can track a trip to the office", async () => {
    await renderSheet({ ...baseOffer, fulfillmentMode: "pickup" } as Order, true);
    expect(screen.getByText("The shop and GRIDGO can see your position until pickup, then only GRIDGO until drop-off.")).toBeTruthy();
  });

  it("puts the line first in the details at large text, once", async () => {
    jest.spyOn(Dimensions, "get").mockReturnValue({ width: 390, height: 844, scale: 2, fontScale: 2 });
    await renderSheet(baseOffer, true);
    expect(screen.getAllByText(line)).toHaveLength(1);
    expect(within(screen.getByTestId("offer-details")).getByText(line)).toBeTruthy();
  });

  it("leaves the ordinary sheet as it was", async () => {
    await renderSheet(baseOffer, false);
    expect(screen.queryByText(line)).toBeNull();
  });
});
