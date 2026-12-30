import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { Linking } from "react-native";

import AlertsScreen from "@/app/alerts";
import type { Notification, Order } from "@/lib/api";
import { invalidate } from "@/lib/live";
import { askConfirm } from "@/store/sheets";
import { useCashNoShow } from "@/store/cashNoShow";
import { useNotifications } from "@/store/notifications";

jest.mock("expo-router", () => ({
  router: { replace: jest.fn(), push: jest.fn() },
  useRouter: () => jest.requireMock("expo-router").router,
  useFocusEffect: (callback: () => void) => {
    const { useEffect } = jest.requireActual<typeof import("react")>("react");
    useEffect(callback, [callback]);
  },
}));

jest.mock("@/store/sheets", () => ({
  askConfirm: jest.fn(async () => false),
}));

jest.mock("@/lib/api", () => ({
  ...jest.requireActual("@/lib/api"),
  listNotifications: jest.fn(),
  listOrders: jest.fn(),
  deleteNotification: jest.fn(),
  markNotificationsRead: jest.fn(async () => undefined),
}));

// The captain's iPhone: a TestFlight install.
jest.mock("@/lib/buildDistribution", () => ({
  ...jest.requireActual("@/lib/buildDistribution"),
  installChannel: () => "ios",
}));

const api = jest.requireMock("@/lib/api") as {
  listNotifications: jest.Mock;
  listOrders: jest.Mock;
  deleteNotification: jest.Mock;
};

const dispatch: Notification = {
  id: "ntf_1",
  userId: "user_rider",
  title: "Out for delivery",
  body: "Your order is on the way.",
  read: false,
  at: "2026-09-01T03:57:00.000Z",
  orderId: "ord_1",
};

describe("AlertsScreen", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useNotifications.setState({ items: null, loadError: null, unread: 0, readIds: [], hydrated: true });
    api.listNotifications.mockResolvedValue([dispatch]);
    api.listOrders.mockResolvedValue([]);
    api.deleteNotification.mockResolvedValue({
      id: dispatch.id,
      deletedAt: "2026-09-01T04:00:00.000Z",
    });
    (askConfirm as jest.Mock).mockResolvedValue(false);
  });

  it.each([
    [{ state: "rider_assigned", activeTrip: { kind: "redelivery" } }, "Go to GRIDGO Office for joint pickup checks"],
    [{ state: "rider_assigned", activeTrip: { kind: "redelivery" }, pickupChecklist: { status: "failed_escalated" } }, "Held at GRIDGO Office after a failed check"],
    [{ state: "awaiting_collection", cash: { method: "cash", status: "online_repayment_required" } }, "Returned to GRIDGO Office. Fare pending."],
    [{ state: "awaiting_collection", cash: { method: "cash", status: "no_show_repaid" } }, "Returned to GRIDGO Office. Fare credited."],
    [{ state: "out_for_delivery", cash: { method: "cash", status: "due" } }, "Check the map for your next stop."],
    [{ state: "out_for_delivery", fulfillmentMode: "pickup" }, "On the way to GRIDGO Office"],
    [{ state: "out_for_delivery", activeTrip: { kind: "redelivery" } }, "On the way to the client"],
  ] as const)("shows and announces the current stop for %j", async (order, summary) => {
    api.listOrders.mockResolvedValue([{ id: dispatch.orderId, ...order }]);
    await render(<AlertsScreen />);
    expect(await screen.findByText(summary)).toBeTruthy();
    expect(screen.getByRole("button", { name: new RegExp(summary) })).toBeTruthy();
  });

  it.each([undefined, 5])("never speaks office directions for an unreconciled report at version %s", async version => {
    useCashNoShow.setState({
      byOrder: { ord_1: { startedAtMs: 1, reportedAtMs: 2, contactMethod: "call" } },
      serverVersion: version == null ? {} : { ord_1: version },
      hydrated: true,
    });
    api.listOrders.mockResolvedValue([{ id: "ord_1", state: "out_for_delivery", cash: { method: "cash", status: "due", version: 6 } }]);
    await render(<AlertsScreen />);
    expect(await screen.findByRole("button", { name: /Check the map for your next stop/ })).toBeTruthy();
    expect(screen.queryByText(/GRIDGO Office/)).toBeNull();
  });

  it("reads a reported return aloud and drops the instruction on rejection", async () => {
    api.listOrders.mockResolvedValue([{ id: "ord_1", state: "out_for_delivery", cash: { method: "cash", status: "due" } }]);
    useCashNoShow.getState().replace("ord_1", { startedAtMs: 1, reportedAtMs: 2, contactMethod: "message" }, 6);
    await render(<AlertsScreen />);
    expect(await screen.findByRole("button", { name: /Return the package to GRIDGO Office/ })).toBeTruthy();
    expect(screen.queryByText(/On the way to the client/)).toBeNull();
    await act(async () => useCashNoShow.getState().replace("ord_1", null, 7));
    expect(screen.queryByText(/Return the package/)).toBeNull();
  });

  it("offers Clear notifications when the list has alerts", async () => {
    await render(<AlertsScreen />);

    expect(await screen.findByText("Clear notifications")).toBeTruthy();
    expect(screen.getByText(dispatch.title)).toBeTruthy();
  });

  it("hides Clear notifications when the list is already empty", async () => {
    api.listNotifications.mockResolvedValue([]);
    await render(<AlertsScreen />);

    expect(await screen.findByText("Nothing from dispatch")).toBeTruthy();
    expect(screen.queryByText("Clear notifications")).toBeNull();
  });

  it("asks before deleting and leaves the list when the rider keeps them", async () => {
    await render(<AlertsScreen />);
    await fireEvent.press(await screen.findByText("Clear notifications"));

    expect(askConfirm).toHaveBeenCalledWith(
      expect.objectContaining({
        question: "Clear these notifications?",
        confirmLabel: "Clear notifications",
        cancelLabel: "Keep them",
        destructive: true,
      }),
    );
    expect(api.deleteNotification).not.toHaveBeenCalled();
    expect(screen.getByText(dispatch.title)).toBeTruthy();
  });

  it("empties the list after the rider confirms", async () => {
    (askConfirm as jest.Mock).mockResolvedValue(true);
    await render(<AlertsScreen />);
    await fireEvent.press(await screen.findByText("Clear notifications"));

    await waitFor(() => expect(api.deleteNotification).toHaveBeenCalledWith("ntf_1"));
    expect(await screen.findByText("Nothing from dispatch")).toBeTruthy();
    expect(screen.queryByText(dispatch.title)).toBeNull();
    expect(screen.queryByText("Clear notifications")).toBeNull();
  });

  it("shows an iPhone only its TestFlight release notices, and counts only those", async () => {
    const release = (id: string, title: string, releaseChannel: string, storeTarget: string): Notification => ({
      ...dispatch, id, title, body: "Update now.", type: "announcement", orderId: undefined, releaseChannel, storeTarget,
    });
    api.listNotifications.mockResolvedValue([
      release("apk185", "GRIDGO Rider 1.0.185 is ready", "apk", "apk_download"),
      release("ios5", "GRIDGO Rider 1.0.5 is in TestFlight", "ios", "testflight"),
      { ...dispatch, id: "apk182", title: "GRIDGO Rider 1.0.182 is ready", type: "announcement", orderId: undefined },
      release("ios4", "GRIDGO Rider 1.0.4 is in TestFlight", "ios", "testflight"),
    ]);
    const open = jest.spyOn(Linking, "openURL").mockResolvedValue(true);
    await render(<AlertsScreen />);

    expect(await screen.findByText("Mark all 2 read")).toBeTruthy();
    expect(screen.getByText("GRIDGO Rider 1.0.5 is in TestFlight")).toBeTruthy();
    expect(screen.getByText("GRIDGO Rider 1.0.4 is in TestFlight")).toBeTruthy();
    expect(screen.queryByText("GRIDGO Rider 1.0.185 is ready")).toBeNull();
    expect(screen.queryByText("GRIDGO Rider 1.0.182 is ready")).toBeNull();
    expect(useNotifications.getState().unread).toBe(2);

    await fireEvent.press(screen.getByText("GRIDGO Rider 1.0.5 is in TestFlight"));
    expect(open).toHaveBeenCalledWith("itms-beta://");
    open.mockRestore();
  });
});

it.each([
  ["older first", "failure"],
  ["newer first", "failure"],
  ["older first", "success"],
  ["newer first", "success"],
])("shows the latest background load outcome: %s, %s", async (order, outcome) => {
  useNotifications.setState({ items: null, loadError: null, unread: 0, readIds: [], hydrated: true });
  let failOlder!: (error: Error) => void;
  let failNewer!: (error: Error) => void;
  let finishNewer!: (items: Notification[]) => void;
  api.listNotifications.mockReset()
    .mockReturnValueOnce(new Promise<Notification[]>((_, reject) => { failOlder = reject; }))
    .mockReturnValueOnce(new Promise<Notification[]>((resolve, reject) => {
      finishNewer = resolve;
      failNewer = reject;
    }))
    .mockResolvedValue([dispatch]);
  api.listOrders.mockResolvedValue([]);
  await render(<AlertsScreen />);
  let refreshing!: Promise<void>;
  await act(async () => { refreshing = useNotifications.getState().refreshUnread(); });
  const finishLatest = async () => {
    if (outcome === "failure") failNewer(new Error("offline"));
    else finishNewer([dispatch]);
    await refreshing;
  };
  if (order === "older first") {
    await act(async () => { failOlder(new Error("offline")); });
    expect(screen.queryByText("Alerts did not load")).toBeNull();
    await act(finishLatest);
  } else {
    await act(finishLatest);
    await act(async () => { failOlder(new Error("offline")); });
  }
  if (outcome === "failure") {
    expect(screen.getByText("Alerts did not load")).toBeTruthy();
    expect(screen.getByText("Try again")).toBeTruthy();
    await fireEvent.press(screen.getByText("Try again"));
  }
  expect(await screen.findByText(dispatch.title)).toBeTruthy();
  expect(screen.queryByText("Alerts did not load")).toBeNull();
  expect(useNotifications.getState().unread).toBe(1);
});


it("updates the visible inbox from a silent notification event without navigation", async () => {
  api.listNotifications.mockResolvedValue([]);
  api.listOrders.mockResolvedValue([]);
  await render(<AlertsScreen />);
  await waitFor(() => expect(api.listNotifications).toHaveBeenCalled());
  const incoming = { id:"ntf_live", userId:"owner", title:"Live decision arrived", body:"Open your account", read:false, at:"2026-09-08T00:00:00Z" };
  api.listNotifications.mockResolvedValue([incoming]);
  await act(async () => { invalidate("notifications"); });
  expect(await screen.findByText("Live decision arrived")).toBeTruthy();
});

it("keeps an incoming notification visible when an earlier clear completes", async () => {
  jest.useFakeTimers();
  useNotifications.setState({ items: null, unread: 0, readIds: [], hydrated: true });
  api.listNotifications.mockResolvedValue([dispatch]);
  api.listOrders.mockResolvedValue([]);
  (askConfirm as jest.Mock).mockResolvedValue(true);
  let finish!: () => void;
  api.deleteNotification.mockReturnValueOnce(new Promise<void>((resolve) => { finish = resolve; }));
  try {
    await render(<AlertsScreen />);
    await fireEvent.press(screen.getByText("Clear notifications"));
    const incoming = { ...dispatch, id: "b", title: "New dispatch" };
    api.listNotifications.mockResolvedValue([dispatch, incoming]);
    await act(async () => { invalidate("notifications"); await jest.advanceTimersByTimeAsync(100); });
    expect(screen.getByText("New dispatch")).toBeTruthy();
    await act(async () => { finish(); });
    expect(screen.getByText("New dispatch")).toBeTruthy();
    expect(screen.queryByText(dispatch.title)).toBeNull();
    expect(useNotifications.getState().unread).toBe(1);
  } finally { jest.useRealTimers(); }
});

it("keeps newer order stages when an earlier enrichment fails", async () => {
  jest.useFakeTimers();
  useNotifications.setState({ items: null, unread: 0, readIds: [], hydrated: true });
  api.listNotifications.mockResolvedValue([dispatch]);
  let fail!: (error: Error) => void;
  api.listOrders.mockReturnValueOnce(new Promise<Order[]>((_, reject) => { fail = reject; }))
    .mockResolvedValue([{ id: "ord_1", state: "delivered", timeline: [] }]);
  try {
    await render(<AlertsScreen />);
    await act(async () => { invalidate("orders"); await jest.advanceTimersByTimeAsync(100); });
    expect(screen.getByRole("button", { name: /Delivered/ })).toBeTruthy();
    await act(async () => { fail(new Error("offline")); });
    expect(screen.getByRole("button", { name: /Delivered/ })).toBeTruthy();
  } finally { jest.useRealTimers(); }
});
