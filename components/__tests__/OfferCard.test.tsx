import { act, fireEvent, render, screen } from "@testing-library/react-native";

import { OfferCard } from "@/components/OfferCard";
import { resetCommissionFreeForTests } from "@/hooks/useCommissionFree";
import { DesignPreview } from "@/hooks/useDesignPreview";
import type { Order } from "@/lib/api";
import { useSession } from "@/store/session";

jest.mock("@/lib/api", () => ({
  ...jest.requireActual("@/lib/api"),
  getRiderCommissionFree: jest.fn(),
}));

jest.mock("@/components/TripMap", () => ({
  TripMap: () => null,
}));

jest.mock("@/hooks/useRoute", () => ({
  useRoute: () => ({ route: null, loading: false }),
}));

const offer = {
  id: "ord_1",
  clientId: "user_client",
  supplierId: "user_supplier",
  riderId: null,
  state: "ready_for_dispatch",
  productId: "prod_flyer",
  title: "Storefront tarpaulin",
  quantity: 1,
  size: "A5",
  material: "matte",
  deadline: null,
  address: "Matina Crossing, Davao City",
  zone: "davao_south",
  subtotalMinor: 77000,
  deliveryFeeMinor: 5000,
  deliveryDistanceMeters: null,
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
} as Order;

describe("OfferCard accept control", () => {
  it("prints the order id under the title", async () => {
    await render(<OfferCard offer={offer} onAccept={jest.fn()} />);

    expect(screen.getByText("Storefront tarpaulin")).toBeTruthy();
    expect(screen.getByText("1")).toBeTruthy();
  });

  it("marks the fee as earnings without making it a second button", async () => {
    await render(<OfferCard offer={offer} onAccept={jest.fn()} />);

    expect(screen.getByText("₱50.00")).toBeTruthy();
    expect(screen.getByTestId("earning-mark", { includeHiddenElements: true })).toBeTruthy();
    expect(screen.getAllByRole("button")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Accept this job" })).toBeTruthy();
  });

  it("says Accepting only while this card's accept is in flight", async () => {
    await render(<OfferCard offer={offer} accepting onAccept={jest.fn()} />);

    expect(screen.getByRole("button", { name: "Accepting…" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Accept this job" })).toBeNull();
  });

  it("turns Accept into a confirmation once the job is accepted", async () => {
    await render(<OfferCard offer={offer} accepted onAccept={jest.fn()} />);

    expect(screen.getByText("Job accepted. Opening your trip…")).toBeTruthy();
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });

  it("says why the last accept did not go through, above Accept", async () => {
    await render(
      <OfferCard
        offer={offer}
        acceptError="Check this phone’s connection, then try again."
        onAccept={jest.fn()}
      />,
    );

    expect(screen.getByText("Check this phone’s connection, then try again.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Accept this job" })).toBeTruthy();
  });

  it("keeps Accept this job when the rider already has a trip", async () => {
    await render(<OfferCard offer={offer} disabled onAccept={jest.fn()} />);

    const button = screen.getByRole("button", { name: "Accept this job" });
    expect(button.props.accessibilityState?.disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "Accepting…" })).toBeNull();
  });
});

describe("OfferCard decision copy", () => {
  it("states the six checks and pre-accept location sharing once, before Accept", async () => {
    await render(<OfferCard offer={offer} onAccept={jest.fn()} />);

    const statement = screen.getByText(/run all six pickup checks with the supplier/);
    expect(statement.props.children).toMatch(/shares your position with the shop until pickup/);
    expect(screen.queryByText(/Once you accept/)).toBeNull();
    expect(screen.getAllByText("Matina Crossing, Davao City").length).toBeGreaterThan(0);
  });

  it("names both watchers to a trial rider before Accept", async () => {
    await render(<DesignPreview.Provider value><OfferCard offer={offer} onAccept={jest.fn()} /></DesignPreview.Provider>);

    expect(screen.getByText(/The shop can see your position until pickup, then the client until delivery\. GRIDGO can see it throughout\. Run all six pickup checks/)).toBeTruthy();
    expect(screen.queryByText(/Accepting shares/)).toBeNull();
  });

  it("tells a trial rider GRIDGO can see them before pickup too on an office drop-off", async () => {
    const office = { ...offer, fulfillmentMode: "pickup" } as typeof offer;
    const view = await render(<DesignPreview.Provider value><OfferCard offer={office} onAccept={jest.fn()} /></DesignPreview.Provider>);
    expect(screen.getByText(/The shop and GRIDGO can see your position until pickup, then only GRIDGO until drop-off\. Run all six pickup checks/)).toBeTruthy();
    await view.unmount();
    await render(<OfferCard offer={office} onAccept={jest.fn()} />);
    expect(screen.queryByText(/The shop and GRIDGO can see/)).toBeNull();
    expect(screen.getByText(/Accepting shares your position with the shop until pickup/)).toBeTruthy();
  });

  it("names the whole group to a trial rider on a group door delivery", async () => {
    const group = { ...offer, fulfillmentMode: "delivery", groupOrder: { id: "grp_1", memberCount: 5, hostName: "Host" } } as typeof offer;
    const view = await render(<DesignPreview.Provider value><OfferCard offer={group} onAccept={jest.fn()} /></DesignPreview.Provider>);
    expect(screen.getByText(/then the whole group until delivery\./)).toBeTruthy();
    await view.unmount();
    await render(<OfferCard offer={group} onAccept={jest.fn()} />);
    expect(screen.queryByText(/whole group/)).toBeNull();
    expect(screen.getByText(/Accepting shares your position with the shop until pickup/)).toBeTruthy();
  });

  it("shortens the older-order pin note to one line", async () => {
    await render(<OfferCard offer={offer} onAccept={jest.fn()} />);

    expect(screen.getByText("An older order. Deliver to the address as shown.")).toBeTruthy();
  });
});

describe("OfferCard earnings", () => {
  afterEach(() => {
    useSession.setState({ user: null } as never);
    resetCommissionFreeForTests();
  });

  const api = jest.requireMock("@/lib/api") as { getRiderCommissionFree: jest.Mock };
  const weekOffer = { ...offer, deliveryFeeMinor: 8900, riderCommissionBps: 8000, riderPayoutMinor: 7120 };
  const activeWeek = {
    enabled: true,
    state: "active",
    commissionFreeStartDate: "2026-11-27",
    commissionFreeEndDate: "2026-12-04T15:59:59.999Z",
    totalDays: 7,
    day: 7,
    riderCommissionBps: 10000,
  };
  const signIn = () => useSession.setState({ user: { id: "user_rider", role: "rider" } } as never);
  const advance = async (ms: number) => {
    await act(async () => {
      jest.advanceTimersByTime(ms);
    });
    // The status read answers on later turns of the promise queue.
    for (let turn = 0; turn < 10; turn += 1) {
      await act(async () => {
        await Promise.resolve();
      });
    }
  };

  describe("and the commission-free week (review of gridgo-rider#254)", () => {
    beforeEach(() => {
      jest.useFakeTimers();
      // 11:59:54 PM in Manila on the week's last day.
      jest.setSystemTime(new Date("2026-12-04T15:59:54.000Z"));
      api.getRiderCommissionFree.mockReset();
      signIn();
    });
    afterEach(() => {
      jest.useRealTimers();
    });

    it("gives an ineligible rider's review offer the normal line, never a commission-free promise", async () => {
      api.getRiderCommissionFree.mockResolvedValue({ ...activeWeek, state: "before_first_delivery", commissionFreeStartDate: null, commissionFreeEndDate: null, day: 0 });
      await render(<OfferCard offer={{ ...weekOffer, reviewData: true }} onAccept={jest.fn()} />);
      await advance(10);

      expect(screen.getByText("YOU EARN")).toBeTruthy();
      expect(screen.getByText("80% of the ₱89.00 delivery fee")).toBeTruthy();
      expect(screen.queryByText(/commission-free|at least/i)).toBeNull();
    });

    it("drops the floor wording at midnight, for a second offer on the same card", async () => {
      api.getRiderCommissionFree.mockResolvedValue(activeWeek);
      const view = await render(<OfferCard offer={weekOffer} onAccept={jest.fn()} />);
      await advance(10);
      expect(screen.getByText("YOU EARN AT LEAST")).toBeTruthy();
      expect(screen.getByText("Of the ₱89.00 delivery fee")).toBeTruthy();
      expect(screen.queryByText(/commission-free|Dec 4|80%/i)).toBeNull();

      await view.rerender(<OfferCard offer={{ ...weekOffer, id: "ord_2" }} onAccept={jest.fn()} />);
      await advance(10_000);
      expect(screen.getByText("YOU EARN")).toBeTruthy();
      expect(screen.getByText("80% of the ₱89.00 delivery fee")).toBeTruthy();
    });

    it("judges midnight by the clock at render, between timer ticks", async () => {
      api.getRiderCommissionFree.mockResolvedValue(activeWeek);
      const view = await render(<OfferCard offer={weekOffer} onAccept={jest.fn()} />);
      await advance(10);
      expect(screen.getByText("YOU EARN AT LEAST")).toBeTruthy();

      // 12:00:00.060 AM Manila: past the last tick at 11:59:59, before the next.
      await act(async () => {
        jest.advanceTimersByTime(6_050);
      });
      await view.rerender(<OfferCard offer={{ ...weekOffer, id: "ord_2" }} onAccept={jest.fn()} />);
      expect(screen.getByText("YOU EARN")).toBeTruthy();
      expect(screen.getByText("80% of the ₱89.00 delivery fee")).toBeTruthy();
    });

    it("stops trusting an 'off' answer the moment it is over a minute old", async () => {
      jest.setSystemTime(new Date("2026-12-03T04:00:00.000Z"));
      api.getRiderCommissionFree.mockResolvedValueOnce({ ...activeWeek, enabled: false }).mockReturnValue(new Promise(() => {}));
      const view = await render(<OfferCard offer={weekOffer} onAccept={jest.fn()} />);
      await advance(10);
      expect(screen.getByText("80% of the ₱89.00 delivery fee")).toBeTruthy();

      // 61 seconds after the answer, with the read that would replace it still out.
      await act(async () => {
        jest.advanceTimersByTime(60_990);
      });
      await view.rerender(<OfferCard offer={{ ...weekOffer, id: "ord_2" }} onAccept={jest.fn()} />);
      expect(screen.getByText("YOU EARN AT LEAST")).toBeTruthy();
      expect(screen.getByText("Of the ₱89.00 delivery fee")).toBeTruthy();
      expect(screen.queryByText(/80%/)).toBeNull();
    });

    it("reads again on a card reopened after the week is switched off, and only then states the share", async () => {
      jest.setSystemTime(new Date("2026-12-03T04:00:00.000Z"));
      api.getRiderCommissionFree.mockResolvedValueOnce(activeWeek).mockResolvedValue({ ...activeWeek, enabled: false });
      const first = await render(<OfferCard offer={weekOffer} onAccept={jest.fn()} />);
      await advance(10);
      expect(screen.getByText("YOU EARN AT LEAST")).toBeTruthy();
      await first.unmount();

      await advance(38_000);
      await render(<OfferCard offer={weekOffer} onAccept={jest.fn()} />);
      await advance(10);
      // 38 seconds old and still "on": no promise is made from it either way.
      expect(screen.getByText("YOU EARN AT LEAST")).toBeTruthy();
      expect(screen.queryByText(/commission-free/i)).toBeNull();

      await advance(5_000);
      expect(api.getRiderCommissionFree).toHaveBeenCalledTimes(2);
      expect(screen.getByText("YOU EARN")).toBeTruthy();
      expect(screen.getByText("80% of the ₱89.00 delivery fee")).toBeTruthy();
    });
  });

  it("leads with the rider's share and names the gross fee under it", async () => {
    // A fresh read that says the week is off: the share is stated.
    api.getRiderCommissionFree.mockResolvedValue({ ...activeWeek, enabled: false });
    signIn();
    await render(
      <OfferCard
        offer={{ ...offer, deliveryFeeMinor: 2500, riderCommissionBps: 8500, riderPayoutMinor: 2125 }}
        onAccept={jest.fn()}
      />,
    );

    expect(await screen.findByText("YOU EARN")).toBeTruthy();
    expect(screen.getByText("₱21.25")).toBeTruthy();
    expect(screen.getByText("85% of the ₱25.00 delivery fee")).toBeTruthy();
    expect(screen.getAllByTestId("earning-mark", { includeHiddenElements: true })).toHaveLength(1);
  });

  it("shows the whole fee, with no split line, against an API without the split", async () => {
    await render(<OfferCard offer={offer} onAccept={jest.fn()} />);

    expect(screen.getByText("₱50.00")).toBeTruthy();
    expect(screen.queryByText(/delivery fee/)).toBeNull();
  });
});

describe("OfferCard delivery pin", () => {
  const point = { lat: 7.0907, lng: 125.6146, label: "Lanang, blue gate" };

  it("shows the confirmed pin, the receiver by name and the client's note", async () => {
    await render(
      <OfferCard
        offer={{
          ...offer,
          dropoff: point,
          deliveryPin: {
            version: 3, status: "confirmed", requestedAt: "2026-10-15T05:00:00Z",
            confirmedAt: "2026-10-15T06:14:00Z", point, notes: "Blue gate beside the pharmacy",
            receiverName: "Alex", changeUsed: true,
          },
        }}
        onAccept={jest.fn()}
      />,
    );

    expect(screen.getAllByText("Lanang, blue gate").length).toBeGreaterThan(0);
    expect(screen.getByText("Client confirmed this pin")).toBeTruthy();
    expect(screen.getByText("Alex")).toBeTruthy();
    expect(screen.getByText("Blue gate beside the pharmacy")).toBeTruthy();
    expect(screen.getByText(/moved this pin before dispatch/)).toBeTruthy();
    expect(screen.getAllByRole("button")).toHaveLength(1);
  });

  it("says an older order was never asked", async () => {
    await render(<OfferCard offer={offer} onAccept={jest.fn()} />);

    expect(screen.getByText("No pin confirmation on this order")).toBeTruthy();
    expect(screen.queryByText("Hand it to")).toBeNull();
  });
});

describe("OfferCard unanswered pin", () => {
  it("does not claim who receives it before the client answers", async () => {
    const point = { lat: 7.06, lng: 125.6, label: "Matina Pangi Road" };
    await render(
      <OfferCard
        offer={{
          ...offer,
          dropoff: point,
          deliveryPin: {
            version: 1, status: "pending", canConfirm: true, requestedAt: "2026-10-15T05:00:00Z", confirmedAt: null,
            point, notes: "", receiverName: "", changeUsed: false,
          },
        }}
        onAccept={jest.fn()}
      />,
    );

    expect(screen.getByText("Client has not confirmed this pin yet")).toBeTruthy();
    expect(screen.queryByText("Hand it to")).toBeNull();
  });
});

describe("OfferCard pickup time", () => {
  it("shows the shop's ready time as a pickup time", async () => {
    await render(<OfferCard offer={{ ...offer, readyBy: "2099-01-15T06:30:00.000Z" }} onAccept={jest.fn()} />);

    expect(screen.getByText("Ready for pickup by Thu, Jan 15, 2:30 PM")).toBeTruthy();
  });

  it("says ready now when the ready time has passed", async () => {
    await render(<OfferCard offer={{ ...offer, readyBy: "2020-01-15T06:30:00.000Z" }} onAccept={jest.fn()} />);

    expect(screen.getByText("Ready for pickup now")).toBeTruthy();
  });

  it("never falls back to the client's promise date or the deadline", async () => {
    await render(
      <OfferCard
        offer={{
          ...offer,
          readyBy: null,
          promisedDate: "2099-01-20T06:30:00.000Z",
          deadline: "2099-01-21T06:30:00.000Z",
        }}
        onAccept={jest.fn()}
      />,
    );

    expect(screen.queryByText(/Ready for pickup/)).toBeNull();
    expect(screen.queryByText(/Jan 20|Jan 21/)).toBeNull();
  });
});

describe("OfferCard split delivery", () => {
  it("says which of the shop's deliveries this job is", async () => {
    await render(
      <OfferCard offer={{ ...offer, deliveryNumber: 1, shopDeliveryCount: 2 }} onAccept={jest.fn()} />,
    );

    expect(screen.getByText("Delivery 1 of 2")).toBeTruthy();
  });

  it("says nothing extra on a single delivery", async () => {
    await render(<OfferCard offer={offer} onAccept={jest.fn()} />);

    expect(screen.queryByText(/^Delivery \d+ of \d+$/)).toBeNull();
  });
});

describe("a cash offer (gridgo-api#360)", () => {
  const cashOffer = {
    ...offer,
    paymentMethod: "cash",
    cash: { method: "cash", version: 1, status: "reserved", noShowWaitSeconds: 600 },
    cashAmounts: { shopMinor: 40_000, collectMinor: 66_900, gridgoMinor: 19_780, riderMinor: 7_120 },
  } as unknown as Order;

  it("shows the server's four figures and keeps Accept shut until the rider has the shop's cash", async () => {
    const onAccept = jest.fn();
    await render(<OfferCard offer={cashOffer} onAccept={onAccept} />);

    for (const figure of ["−₱400.00", "+₱669.00", "−₱197.80", "₱71.20"]) {
      expect(screen.getByText(figure)).toBeTruthy();
    }
    const accept = screen.getByRole("button", { name: "Accept this job" });
    expect(accept.props.accessibilityState?.disabled ?? accept.props["aria-disabled"]).toBe(true);
    await fireEvent.press(accept);
    expect(onAccept).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByText("I have ₱400.00 in cash to pay the shop"));
    await fireEvent.press(screen.getByRole("button", { name: "Accept this job" }));
    expect(onAccept).toHaveBeenCalledTimes(1);
  });

  it("will not accept a cash job whose amounts did not arrive", async () => {
    await render(<OfferCard offer={{ ...cashOffer, cashAmounts: null } as Order} onAccept={jest.fn()} />);
    expect(screen.getByText(/amounts did not load/)).toBeTruthy();
    const accept = screen.getByRole("button", { name: "Accept this job" });
    expect(accept.props.accessibilityState?.disabled ?? accept.props["aria-disabled"]).toBe(true);
  });
});

// QA on rider 71f6d09: an offer with no size or material read " ·  · 1 pcs".
describe("OfferCard spec line", () => {
  it.each([
    ["no size or material, one print", { size: "", material: "", quantity: 1 }, "1 piece"],
    ["no material", { size: "A5", material: "  ", quantity: 50 }, "A5 · 50 pieces"],
    ["no size", { size: "", material: "matte", quantity: 2 }, "matte · 2 pieces"],
    ["everything", { size: "A5", material: "matte", quantity: 1 }, "A5 · matte · 1 piece"],
  ])("with %s", async (_name, fields, line) => {
    await render(<OfferCard offer={{ ...offer, ...fields } as Order} onAccept={jest.fn()} />);
    expect(screen.getByText(line)).toBeTruthy();
    expect(screen.queryByText(/pcs|·\s*·|^\s*·/)).toBeNull();
  });

  it("keeps ordinary accounts on the released spec line and enables pack/unavailable copy only in DesignPreview", async () => {
    const mixedOffer = {
      ...offer,
      size: "A5",
      material: "matte",
      quantity: 39,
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

    const view = await render(<OfferCard offer={mixedOffer} onAccept={jest.fn()} />);
    expect(screen.getByText("A5 · matte · 39 pieces")).toBeTruthy();

    await view.rerender(
      <DesignPreview.Provider value={true}>
        <OfferCard offer={mixedOffer} onAccept={jest.fn()} />
      </DesignPreview.Provider>,
    );
    expect(screen.getByText("A5 · matte · 14 packs + 25 pieces")).toBeTruthy();

    await view.rerender(
      <DesignPreview.Provider value={true}>
        <OfferCard
          offer={{ ...offer, size: "A5", material: "", quantity: 0, cargoSummary: { lines: [], totalQuantity: 0, itemCount: 0 } } as unknown as Order}
          onAccept={jest.fn()}
        />
      </DesignPreview.Provider>,
    );
    expect(screen.getByText("A5 · Quantity unavailable")).toBeTruthy();
  });
});
