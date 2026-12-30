import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";

import type { Order, OrderCashDetail } from "@/lib/api";
import { useCashNoShow } from "@/store/cashNoShow";
import { useSession } from "@/store/session";

import CashNoShowScreen from "@/app/trip/no-show";

const mockRouter = { back: jest.fn(), replace: jest.fn(), push: jest.fn(), dismissTo: jest.fn() };
jest.mock("expo-router", () => ({
  useLocalSearchParams: () => ({ orderId: "ord_1" }),
  useRouter: () => mockRouter,
  useFocusEffect: (callback: () => void) => {
    const { useEffect } = jest.requireActual<typeof import("react")>("react");
    useEffect(callback, [callback]);
  },
}));

jest.mock("@/lib/api", () => ({
  ...jest.requireActual("@/lib/api"),
  getOrder: jest.fn(),
  getOrderCash: jest.fn(),
  startCashNoShow: jest.fn(),
  reportCashNoShow: jest.fn(),
}));

/** The live invalidation `useTripOrder` listens to, fired by hand. */
let mockLiveRefresh: (() => void) | null = null;
jest.mock("@/hooks/useLiveRefresh", () => ({
  useLiveRefresh: (_topics: string[], onRefresh: () => void) => {
    mockLiveRefresh = onRefresh;
  },
}));

// Native pieces this screen only needs to exist.
jest.mock("@/components/ContactBar", () => ({ ContactBar: () => null }));
const mockPick = jest.fn();
const mockUpload = jest.fn();
jest.mock("@/lib/cashEvidence", () => ({
  pickCashPhoto: (...args: unknown[]) => mockPick(...args),
  uploadCashPhoto: (...args: unknown[]) => mockUpload(...args),
}));

const api = jest.requireMock("@/lib/api") as {
  getOrder: jest.Mock;
  getOrderCash: jest.Mock;
  startCashNoShow: jest.Mock;
  reportCashNoShow: jest.Mock;
};

const order = (version: number) =>
  ({
    id: "ord_1",
    riderId: "user_rider",
    clientId: "user_client",
    supplierId: "user_supplier",
    state: "out_for_delivery",
    title: "Flyers x100",
    cash: { method: "cash", version, status: "due", noShowWaitSeconds: 60 },
    cashAmounts: { shopMinor: 1_000, collectMinor: 10_350, gridgoMinor: 2_230, riderMinor: 7_120 },
    timeline: [],
  }) as unknown as Order;

const record = (version: number, patch: Partial<OrderCashDetail> = {}): OrderCashDetail => ({
  version,
  status: "due",
  amountDueMinor: 10_350,
  shopPaidAt: "2026-11-18T00:20:00.000Z",
  collectedAt: null,
  noShowApprovedAt: null,
  repaymentConfirmedAt: null,
  ...patch,
});

const STARTED = "2026-11-18T01:01:00.000Z";
const REPORTED = "2026-11-18T01:12:00.000Z";
let server: { order: Order; cash: OrderCashDetail };

beforeEach(() => {
  jest.clearAllMocks();
  api.reportCashNoShow.mockReset();
  useSession.setState({
    user: { id: "user_rider", email: "rider@example.test", name: "Rider", role: "rider", verificationStatus: "approved" },
  } as never);
  // This phone reported the no-show; the server accepted it.
  useCashNoShow.setState({
    byOrder: { ord_1: { startedAtMs: Date.parse(STARTED), contactMethod: "call", reportedAtMs: Date.parse(REPORTED) } },
    hydrated: true,
    serverVersion: {},
    waits: {},
  });
  server = { order: order(5), cash: record(5, { noShowStartedAt: STARTED, noShowReportedAt: REPORTED }) };
  api.getOrder.mockImplementation(async () => server.order);
  api.getOrderCash.mockImplementation(async () => server.cash);
});

/*
  Cash review P1-2: Operations can reject a no-show report. The server then
  clears the report and the wait; the rider must be able to wait again (or
  collect), not sit on a "reported" screen the phone remembers.
*/
describe("a no-show report through rejection", () => {
  it.each(["received", "lost"])("requires a new photograph on the second wait with the first reply %s", async reply => {
    useCashNoShow.setState({ byOrder: {} });
    server.cash = record(5, { noShowStartedAt: STARTED, noShowReportedAt: null });
    mockPick.mockResolvedValueOnce({ ok: true, asset: { uri: "file:///first" } })
      .mockResolvedValueOnce({ ok: true, asset: { uri: "file:///second" } });
    mockUpload.mockImplementation(async asset => asset.uri.endsWith("first") ? "file_first" : "file_second");
    api.reportCashNoShow.mockImplementationOnce(async () => {
      server = { order: order(6), cash: record(6, { noShowStartedAt: STARTED, noShowReportedAt: REPORTED }) };
      if (reply === "lost") throw new TypeError("Offline");
      return { cash: { version: 6, status: "due" } };
    }).mockResolvedValueOnce({ cash: { version: 9, status: "due" } });
    await render(<CashNoShowScreen />);
    await fireEvent.press(await screen.findByText("Take photo"));
    await screen.findByText("Saved by GRIDGO");
    await fireEvent.changeText(screen.getByLabelText("What happened at the door"), "First wait");
    await fireEvent.press(screen.getByText("Report no-show"));
    if (reply === "lost") await act(async () => { mockLiveRefresh?.(); });
    await screen.findByText("No-show reported");
    server = { order: order(7), cash: record(7, { noShowStartedAt: null, noShowReportedAt: null }) };
    await act(async () => { mockLiveRefresh?.(); });
    api.startCashNoShow.mockImplementationOnce(async () => {
      server = { order: order(8), cash: record(8, { noShowStartedAt: new Date(Date.now() - 90000).toISOString(), noShowReportedAt: null }) };
      return { cash: { version: 8, status: "due" } };
    });
    await fireEvent.press(await screen.findByText("Start the 1 minute wait"));
    await screen.findByTestId("no-show-photo");
    expect(screen.queryByText("Send again")).toBeNull();
    expect(screen.queryByLabelText("Where you waited preview")).toBeNull();
    expect(screen.getByLabelText("What happened at the door").props.value).toBe("");
    await fireEvent.changeText(screen.getByLabelText("What happened at the door"), "Second wait");
    expect(screen.getByRole("button", { name: "Report no-show" })).toBeDisabled();
    await fireEvent.press(screen.getByText("Take photo"));
    await screen.findByText("Saved by GRIDGO");
    await fireEvent.press(screen.getByText("Report no-show"));
    expect(api.reportCashNoShow.mock.calls.map(([, body]) => body.photoFileId)).toEqual(["file_first", "file_second"]);
    expect(mockUpload).toHaveBeenCalledTimes(2);
  });

  it("ignores a late camera result after the server ends the wait", async () => {
    useCashNoShow.setState({ byOrder: {} });
    server.cash = record(5, { noShowStartedAt: STARTED, noShowReportedAt: null });
    let finish!: () => void;
    mockPick.mockReturnValueOnce(new Promise(resolve => {
      finish = () => resolve({ ok: true, asset: { uri: "file:///late" } });
    }));
    await render(<CashNoShowScreen />);
    await fireEvent.press(await screen.findByText("Take photo"));
    expect(mockPick).toHaveBeenCalledTimes(1);
    server = { order: order(6), cash: record(6, { noShowStartedAt: null, noShowReportedAt: null }) };
    await act(async () => { mockLiveRefresh?.(); });
    await screen.findByText("Start the 1 minute wait");
    await act(async () => { finish(); });
    expect(mockUpload).not.toHaveBeenCalled();
  });

  it("can resend a failed upload during the same wait", async () => {
    useCashNoShow.setState({ byOrder: {} });
    server.cash = record(5, { noShowStartedAt: STARTED, noShowReportedAt: null });
    mockPick.mockResolvedValueOnce({ ok: true, asset: { uri: "file:///current" } });
    mockUpload.mockRejectedValueOnce(new TypeError("Offline")).mockResolvedValueOnce("file_current");
    await render(<CashNoShowScreen />);
    await fireEvent.press(await screen.findByText("Take photo"));
    await fireEvent.press(await screen.findByText("Send again"));
    expect(await screen.findByText("Saved by GRIDGO")).toBeTruthy();
    expect(mockPick).toHaveBeenCalledTimes(1);
    expect(mockUpload).toHaveBeenCalledTimes(2);
  });

  it("shows the report while the server holds it", async () => {
    await render(<CashNoShowScreen />);
    expect(await screen.findByText("No-show reported")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Start the/ })).toBeNull();
  });

  it("after the rejection, offers the wait again and starts it on the server's current version", async () => {
    await render(<CashNoShowScreen />);
    await screen.findByText("No-show reported");

    server = { order: order(6), cash: record(6, { noShowStartedAt: null, noShowReportedAt: null }) };
    await act(async () => {
      mockLiveRefresh?.();
    });

    const start = await screen.findByRole("button", { name: "Start the 1 minute wait" });
    expect(screen.queryByText("No-show reported")).toBeNull();
    expect(useCashNoShow.getState().byOrder.ord_1).toBeUndefined();

    api.startCashNoShow.mockImplementationOnce(async () => {
      server = { order: order(7), cash: record(7, { noShowStartedAt: new Date().toISOString(), noShowReportedAt: null }) };
      return { cash: { version: 7, status: "due" } };
    });
    await fireEvent.press(start);
    await waitFor(() => expect(api.startCashNoShow).toHaveBeenCalledTimes(1));
    expect(api.startCashNoShow.mock.calls[0][1]).toEqual({ expectedVersion: 6, contactMethod: "call" });
    expect(await screen.findByTestId("no-show-timer")).toBeTruthy();
  });

  it("after the client paid, the phone forgets the no-show", async () => {
    server = { order: order(7), cash: record(7, { collectedAt: "2026-11-18T01:30:00.000Z" }) };
    await render(<CashNoShowScreen />);
    await waitFor(() => expect(useCashNoShow.getState().byOrder.ord_1).toBeUndefined());
    expect(screen.queryByText("No-show reported")).toBeNull();
  });
});
