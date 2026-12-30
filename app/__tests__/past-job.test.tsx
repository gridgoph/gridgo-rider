import { act, fireEvent, render, renderHook, screen } from "@testing-library/react-native";

import { redelivery } from "@/test/redelivery";
import type { Order } from "@/lib/api";
import { useSession } from "@/store/session";

import { useTripOrder } from "@/hooks/useTripOrder";
import { invalidate } from "@/lib/live";
import PastJobScreen from "@/app/past-job";

const mockDismissTo = jest.fn();
jest.mock("expo-router", () => ({
  useFocusEffect: (callback: () => void) => { jest.requireActual<typeof import("react")>("react").useEffect(callback, [callback]); },
  useLocalSearchParams: () => ({ orderId: "ord_done" }),
  useRouter: () => ({ push: jest.fn(), dismissTo: mockDismissTo }),
}));

jest.mock("@/lib/api", () => ({
  ...jest.requireActual("@/lib/api"),
  getOrder: jest.fn(),
}));

const api = jest.requireMock("@/lib/api") as { getOrder: jest.Mock };

const rider = {
  id: "user_rider",
  email: "carlo@gridgo.ph",
  name: "Carlo Rider",
  role: "rider" as const,
};

const completed: Order = {
  id: "ord_done",
  clientId: "user_client",
  supplierId: "user_supplier",
  riderId: "user_rider",
  state: "completed",
  productId: "prod",
  title: "Flyers x500",
  quantity: 5,
  size: "A5",
  material: "matte",
  deadline: null,
  address: "Matina Crossing, Davao City",
  zone: "davao_south",
  subtotalMinor: 50_000,
  totalMinor: 60_000,
  downpaymentMinor: 45_000,
  balanceMinor: 15_000,
  deliveryFeeMinor: 10_000,
  paymentMethod: "qr_manual",
  paymentStatus: "paid",
  promisedDate: null,
  artworkName: null,
  createdAt: "2026-08-31T15:00:00.000Z",
  updatedAt: "2026-09-01T01:00:00.000Z",
  pickup: { lat: 7.06, lng: 125.6, label: "PrintRight Davao" },
  dropoff: { lat: 7.07, lng: 125.61, label: "Matina Crossing" },
  timeline: [
    {
      at: "2026-08-31T15:24:00.000Z",
      state: "submitted",
      by: "user_client",
      note: "Placed; payment sent for confirmation",
    },
    {
      at: "2026-08-31T16:05:00.000Z",
      state: "rider_assigned",
      by: "user_rider",
      note: "Rider accepted",
    },
    {
      at: "2026-09-01T00:40:00.000Z",
      state: "delivered",
      by: "user_rider",
      note: "",
    },
  ],
};

describe("a past job", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useSession.setState({ user: rider });
    api.getOrder.mockResolvedValue(completed);
  });

  it.each(["online_repayment_required", "no_show_repaid"] as const)("shows the office and actual fare status for %s", async status => {
    const job = {
      state: "awaiting_collection", cash: { method: "cash" as const, version: 8, status, noShowWaitSeconds: 60 },
      cashAmounts: { shopMinor: 1000, collectMinor: 13000, gridgoMinor: 2400, riderMinor: 9600 },
    };
    api.getOrder.mockResolvedValue({ ...completed, ...job, timeline: [] });
    await render(<PastJobScreen />);
    expect(await screen.findByText(/GRIDGO Office/)).toBeTruthy();
    expect(screen.queryByText(/Matina Crossing|You earned|₱100.00/)).toBeNull();
    if (status === "no_show_repaid") {
      expect(screen.getByText("Fare credited")).toBeTruthy();
      expect(screen.getByText("₱96.00")).toBeTruthy();
    } else {
      expect(screen.getByText("Fare pending")).toBeTruthy();
      expect(screen.queryByText("₱96.00")).toBeNull();
    }
  });

  it.each([
    ["ready_for_dispatch", null],
    ["rider_assigned", rider.id],
    ["delivered", "another_rider"],
  ])("withdraws the trail when the refreshed delivery is %s for %s", async (state, riderId) => {
    jest.useFakeTimers();
    try {
      api.getOrder.mockResolvedValueOnce({ ...completed, cash: redelivery.cash, state: "awaiting_collection", cashAmounts: redelivery.cashAmounts });
      await render(<PastJobScreen />);
      expect(screen.getByText("Fare credited")).toBeTruthy();
      api.getOrder.mockResolvedValue({ ...completed, ...redelivery, riderId, state });
      await act(async () => { invalidate("orders"); await jest.advanceTimersByTimeAsync(100); });
      expect(screen.queryAllByText(/You earned|₱71.20|Fare credited|HISTORY/)).toHaveLength(0);
      await fireEvent.press(screen.getByText("Back to past jobs"));
      expect(mockDismissTo).toHaveBeenCalledWith("/past-jobs");
    } finally { jest.useRealTimers(); }
  });

  it("shows the completed job and puts the latest HISTORY row first", async () => {
    await render(<PastJobScreen />);

    expect(await screen.findByText("Flyers x500")).toBeTruthy();
    expect(screen.getByText("DONE")).toBeTruthy();
    expect(screen.getByText("Delivery complete")).toBeTruthy();
    expect(screen.getByText("HISTORY")).toBeTruthy();

    expect(screen.getByLabelText("Delivered, current status")).toBeTruthy();
    expect(screen.getByText("Head to pickup")).toBeTruthy();
    expect(screen.getByText("Rider accepted")).toBeTruthy();
    expect(screen.getByText("PrintRight Davao")).toBeTruthy();
    expect(screen.getByText("Matina Crossing")).toBeTruthy();
  });

  it("says nothing extra on a single delivery", async () => {
    await render(<PastJobScreen />);
    expect(await screen.findByText("Flyers x500")).toBeTruthy();
    expect(screen.queryByText("Delivery 1 of 2")).toBeNull();
  });

  it("shows Delivery 1 of 2 on a split delivery", async () => {
    api.getOrder.mockResolvedValue({ ...completed, deliveryNumber: 1, shopDeliveryCount: 2 });
    await render(<PastJobScreen />);
    expect(await screen.findByText("Delivery 1 of 2")).toBeTruthy();
  });

  it("offers no messages once the API has removed them", async () => {
    await render(<PastJobScreen />);
    expect(await screen.findByText("Flyers x500")).toBeTruthy();
    expect(screen.queryByText("Messages with the client")).toBeNull();
  });

  it("keeps a delivered conversation readable for its day, saying when it goes", async () => {
    api.getOrder.mockResolvedValue({
      ...completed,
      deliveryChat: { status: "read_only", closesAt: "2026-09-02T00:40:00.000Z", retentionHours: 24 },
    });
    await render(<PastJobScreen />);
    expect(await screen.findByText("Messages with the client")).toBeTruthy();
    expect(screen.getByText(/^Delivered\. Readable until .+, then removed\.$/)).toBeTruthy();
  });

  // C2BE8E7A: the shop's thread is its own row, never folded into the client's.
  it("keeps the shop's and the client's conversations as two separate rows", async () => {
    api.getOrder.mockResolvedValue({
      ...completed,
      deliveryChat: { status: "read_only", closesAt: "2026-09-02T00:40:00.000Z", retentionHours: 24 },
      pickupChat: { status: "read_only", closesAt: "2026-09-02T00:40:00.000Z", retentionHours: 24, unread: 1 },
    });
    await render(<PastJobScreen />);
    expect(await screen.findByText("Messages with the client")).toBeTruthy();
    expect(screen.getByText("Messages with the shop")).toBeTruthy();
    expect(screen.getByLabelText("1 new message from the shop. Read your messages with the shop")).toBeTruthy();
    expect(screen.getByLabelText("Read your messages with the client")).toBeTruthy();
  });
  it.each(["orders", "*"] as const)("keeps the job visible while %s refreshes it", async (resource) => {
    jest.useFakeTimers();
    let finish!: (order: Order) => void;
    try {
      await render(<PastJobScreen />);
      expect(screen.getByText("Flyers x500")).toBeTruthy();
      api.getOrder.mockReturnValueOnce(new Promise<Order>((resolve) => { finish = resolve; }));
      await act(async () => { invalidate(resource); await jest.advanceTimersByTimeAsync(100); });
      expect(api.getOrder).toHaveBeenCalledTimes(2);
      expect(screen.getByText("Flyers x500")).toBeTruthy();
      expect(screen.getByText("HISTORY")).toBeTruthy();
      await act(async () => { finish({ ...completed, title: "Updated flyers" }); });
      expect(screen.getByText("Updated flyers")).toBeTruthy();
    } finally { jest.useRealTimers(); }
  });

  it("keeps initial loading until a superseding refresh supplies the job", async () => {
    jest.useFakeTimers();
    let finishInitial!: (order: Order) => void;
    let finishRefresh!: (order: Order) => void;
    api.getOrder
      .mockReturnValueOnce(new Promise<Order>((resolve) => { finishInitial = resolve; }))
      .mockReturnValueOnce(new Promise<Order>((resolve) => { finishRefresh = resolve; }));
    try {
      const view = await renderHook(() => useTripOrder("ord_done"));
      expect(view.result.current.loading).toBe(true);
      expect(view.result.current.order).toBeNull();
      await act(async () => { invalidate("orders"); await jest.advanceTimersByTimeAsync(100); });
      await act(async () => { finishInitial(completed); });
      expect(view.result.current.loading).toBe(true);
      expect(view.result.current.order).toBeNull();
      await act(async () => { finishRefresh({ ...completed, title: "Latest job" }); });
      expect(view.result.current.loading).toBe(false);
      expect(view.result.current.order?.title).toBe("Latest job");
    } finally { jest.useRealTimers(); }
  });

});
