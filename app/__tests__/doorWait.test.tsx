import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { AppState, type AppStateStatus } from "react-native";

import DoorWaitScreen from "@/app/trip/door-wait";
import { DesignPreview } from "@/hooks/useDesignPreview";
import * as api from "@/lib/api";
import type { Order, User } from "@/lib/api";
import { doorAssignment } from "@/lib/doorWait";
import { invalidate } from "@/lib/live";
import { useActiveTrip } from "@/store/activeTrip";
import { useSession } from "@/store/session";
import { redelivery } from "@/test/redelivery";

const mockRouter = { back: jest.fn(), push: jest.fn(), canGoBack: () => true };
const mockParams = { orderId: "job", assignment: "" };
jest.mock("expo-router", () => ({
  useFocusEffect(callback: () => void) {
    jest.requireActual<typeof import("react")>("react").useEffect(callback, [callback]);
  },
  useLocalSearchParams: () => mockParams,
  useRouter: () => mockRouter,
}));

const rider: User = {
  id: "rider", role: "rider", name: "Rider", email: "", verificationStatus: "approved", designPreview: { enabled: true },
};
const arrived = "2026-12-12T08:00:00Z";
const job = {
  id: "job", state: "out_for_delivery", fulfillmentMode: "delivery", riderId: rider.id,
  riderAssignedAt: "2026-12-12T07:00:00Z",
  deliveryMilestones: [{ code: "arrived", status: "completed", at: arrived, label: "Arrived" }],
  deliveryChat: { status: "open", closesAt: null, retentionHours: 24 },
} as Order;

const draft = { thread: {
  id: "480ceeff-dd31-4c37-9f49-402b9ae96d02", partyUserId: rider.id, partyRole: "rider", unreadCount: 0, createdAt: arrived, updatedAt: arrived,
} } satisfies Awaited<ReturnType<typeof api.openSupportChatThread>>;
const composer = { pathname: "/chat/[thread]", params: { thread: draft.thread.id } };
const originalState = AppState.currentState;
const originalFetch = global.fetch;
const fetchMock = jest.fn();
let change: (state: AppStateStatus) => void;

function response(order: Order, seconds: number | null = 0) {
  const date = seconds === null ? null : new Date(Date.parse(arrived) + seconds * 1000).toUTCString();
  return {
    ok: true, status: 200, text: async () => JSON.stringify({ order }),
    headers: { get: (name: string) => name === "Date" ? date : null },
  };
}

beforeEach(() => {
  jest.useFakeTimers();
  Object.defineProperty(AppState, "currentState", { value: "active", configurable: true });
  jest.clearAllMocks();
  useSession.setState({ user: rider });
  useActiveTrip.getState().clear();
  mockParams.assignment = doorAssignment(job, rider.id)!;
  jest.spyOn(api, "openSupportChatThread").mockResolvedValue(draft);
  global.fetch = fetchMock;
  fetchMock.mockReset().mockResolvedValue(response(job));
  jest.spyOn(AppState, "addEventListener").mockImplementation((_type, callback) => {
    change = callback as typeof change;
    return { remove: () => undefined } as ReturnType<typeof AppState.addEventListener>;
  });
});

afterEach(() => {
  Object.defineProperty(AppState, "currentState", { value: originalState, configurable: true });
  jest.restoreAllMocks();
  jest.useRealTimers();
  global.fetch = originalFetch;
});

const view = (preview = true) => <DesignPreview.Provider value={preview}><DoorWaitScreen /></DesignPreview.Provider>;
const press = (name: string) => fireEvent.press(screen.getByRole("button", { name }));

it("uses the server clock, keeps urgent help and client contact open, and only reads this job", async () => {
  await render(view());
  expect(screen.getByText("5:00")).toBeTruthy();
  expect(screen.getByRole("timer", { name: "300 seconds left to wait at the door" })).toBeTruthy();
  await press("Contact GRIDGO");
  expect(mockRouter.push).toHaveBeenLastCalledWith(composer);
  await press("Message the client");
  expect(mockRouter.push).toHaveBeenLastCalledWith({ pathname: "/trip/messages", params: { orderId: "job" } });
  jest.setSystemTime(new Date("2031-01-01"));
  await act(async () => { jest.advanceTimersByTime(299_000); });
  expect(screen.getByText("0:01")).toBeTruthy();
  await act(async () => { jest.advanceTimersByTime(1_000); });
  expect(screen.getByText("Time is up")).toBeTruthy();
  expect(mockRouter.push).toHaveBeenCalledTimes(2);
  await press("Contact GRIDGO");
  expect(mockRouter.push).toHaveBeenLastCalledWith(composer);
  await press("The client came");
  expect(mockRouter.back).toHaveBeenCalledTimes(1);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toMatch(/\/orders\/job$/);
  expect(init.method ?? "GET").toBe("GET");
  expect(init.body).toBeUndefined();
});

it("rechecks on resume and cannot resurrect a replaced assignment from a late read", async () => {
  fetchMock.mockResolvedValueOnce(response(job, 100));
  await render(view());
  expect(screen.getByText("3:20")).toBeTruthy();
  await act(async () => change("background"));
  expect(screen.queryByText("Message the client")).toBeNull();
  let resolve!: (answer: ReturnType<typeof response>) => void;
  fetchMock.mockReturnValueOnce(new Promise((done) => { resolve = done; }));
  await act(async () => change("active"));
  expect(screen.queryByRole("timer")).toBeNull();
  fetchMock.mockResolvedValue(response({ ...job, riderAssignedAt: "2026-12-12T08:03:00Z" }));
  await act(async () => { invalidate("orders"); jest.advanceTimersByTime(100); });
  await act(async () => resolve(response(job)));
  expect(screen.getByText("This wait is no longer available")).toBeTruthy();
  expect(screen.queryByText("Message the client")).toBeNull();
});

it("recovers a lost arrival via a fresh read and shows an already elapsed wait on resume", async () => {
  fetchMock.mockResolvedValueOnce(response({ ...job, deliveryMilestones: [
    { code: "arrived", label: "Arrived", status: "pending", at: null },
  ] }));
  await render(view());
  expect(screen.queryByRole("timer")).toBeNull();
  await press("Check again");
  expect(screen.getByText("5:00")).toBeTruthy();
  await act(async () => change("background"));
  fetchMock.mockResolvedValue(response(job, 1800));
  await act(async () => change("active"));
  expect(screen.getByText("Time is up")).toBeTruthy();
  await press("Message the client");
  await press("The client came");
  expect(mockRouter.back).toHaveBeenCalledTimes(1);
});

it("never substitutes phone time or opens a closed chat, even when retrying a failed read", async () => {
  fetchMock.mockRejectedValueOnce(new Error("offline")).mockResolvedValue(response({ ...job, deliveryChat: null }, null));
  await render(view());
  await press("Contact GRIDGO");
  await press("Check again");
  expect(screen.getByText("Could not confirm the wait time")).toBeTruthy();
  expect(screen.queryByRole("timer")).toBeNull();
  expect(screen.queryByText("Message the client")).toBeNull();
  await press("Contact GRIDGO");
  expect(mockRouter.push).toHaveBeenLastCalledWith(composer);
});

it("keeps a direct link closed without enrollment or dispatch approval", async () => {
  const tree = await render(view(false));
  await act(async () => useSession.setState({ user: { ...rider, verificationStatus: "suspended" } }));
  await tree.rerender(view());
  expect(fetchMock).not.toHaveBeenCalled();
  expect(screen.queryByRole("timer")).toBeNull();
});

it.each([
  { id: "another" }, { riderId: null }, { riderId: "another" }, { fulfillmentMode: "pickup" },
  { state: "picked_up" }, { state: "issue_window_open" }, { cash: redelivery.cash }, redelivery,
])("rejects a changed order, rider, state, destination, cash job or leg %#", async (change) => {
  fetchMock.mockResolvedValue(response({ ...job, ...change } as Order));
  await render(view());
  expect(screen.getByText("This wait is no longer available")).toBeTruthy();
  expect(screen.queryByRole("timer")).toBeNull();
  expect(screen.queryByText("Message the client")).toBeNull();
});

it("addresses only the host on a group delivery", async () => {
  const next = { ...job, groupOrder: { id: "group", memberCount: 3, hostName: "Host" } };
  mockParams.assignment = doorAssignment(next, rider.id)!;
  fetchMock.mockResolvedValue(response(next, 301));
  await render(view());
  expect(screen.getByText("Time is up")).toBeTruthy();
  await press("Message the host");
  expect(mockRouter.push).toHaveBeenCalledWith({ pathname: "/trip/messages", params: { orderId: "job" } });
  expect(screen.getByText("The host came")).toBeTruthy();
});

it("a jobs notification cannot restore client contact after an idle list", async () => {
  let resolve!: (answer: ReturnType<typeof response>) => void;
  fetchMock.mockReturnValueOnce(new Promise((done) => { resolve = done; }));
  const list = jest.spyOn(api, "listOrders").mockResolvedValue([]);
  await render(view());
  await act(async () => useActiveTrip.getState().refresh(rider.id));
  await act(async () => resolve(response(job)));
  expect(screen.queryByText("Message the client")).toBeNull();
  await act(async () => {
    useActiveTrip.getState().invalidateReconciliation();
    invalidate("orders");
  });
  expect(screen.queryByText("Message the client")).toBeNull();
  expect(screen.queryByRole("timer")).toBeNull();
  list.mockResolvedValue([job]);
  await act(async () => jest.advanceTimersByTime(100));
  expect(screen.getByText("Message the client")).toBeTruthy();
});

it("live hints during the arrival write wait for a post-write order read", async () => {
  const waiting: Order = { ...job, deliveryMilestones: [
    { code: "arrived", label: "Arrived", status: "pending", at: null },
  ] };
  fetchMock.mockResolvedValue(response(waiting));
  let resolve!: (value: Order) => void;
  const write = jest.spyOn(api, "recordArrival").mockReturnValue(new Promise(done => { resolve = done; }));
  await render(view());
  await press("I'm at the client's door");
  await act(async () => { invalidate("orders"); jest.advanceTimersByTime(100); });
  expect(screen.queryByText("I'm at the client's door")).toBeNull();
  expect(fetchMock).toHaveBeenCalledTimes(1);
  fetchMock.mockResolvedValue(response(job, 32));
  await act(async () => resolve(job));
  expect(screen.getByText("4:28")).toBeTruthy();
  expect(write).toHaveBeenCalledTimes(1);
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it("reconciles a previous assignment of the same job before reopening the wait", async () => {
  useActiveTrip.getState().setOrder({ ...job, riderAssignedAt: "2026-12-12T06:00:00Z" });
  const list = jest.spyOn(api, "listOrders").mockResolvedValue([job]);
  await render(view());
  expect(list).toHaveBeenCalledTimes(1);
  expect(screen.getByText("5:00")).toBeTruthy();
});

it("keeps the wait closed when the latest trip read disagrees with the door", async () => {
  const changed = { ...job, riderAssignedAt: "2026-12-12T08:01:00Z" };
  useActiveTrip.getState().setOrder(changed);
  const list = jest.spyOn(api, "listOrders").mockResolvedValue([changed]);
  await render(view());
  expect(list).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("timer")).toBeNull();
  expect(screen.queryByText("Message the client")).toBeNull();
});

it("does not overwrite a trip replaced while reading the door", async () => {
  useActiveTrip.getState().setOrder({ ...job, riderAssignedAt: "2026-12-12T06:00:00Z" });
  const list = jest.spyOn(api, "listOrders");
  let resolve!: (answer: ReturnType<typeof response>) => void;
  fetchMock.mockReturnValueOnce(new Promise((done) => { resolve = done; }));
  await render(view());
  await act(async () => useActiveTrip.getState().setOrder({ ...job, id: "new-trip" }));
  await act(async () => resolve(response(job)));
  expect(list).not.toHaveBeenCalled();
  expect(screen.queryByRole("timer")).toBeNull();
});

it("uses the prepaid leg and closes when the active trip is replaced", async () => {
  const next = { ...job, ...redelivery };
  mockParams.assignment = doorAssignment(next, rider.id)!;
  fetchMock.mockResolvedValue(response(next, 30));
  await render(view());
  expect(screen.getByText("4:30")).toBeTruthy();
  await act(async () => useActiveTrip.getState().setOrder({ ...next, activeTrip: { ...next.activeTrip, id: "changed" } }));
  expect(screen.queryByRole("timer")).toBeNull();
});

it.each([
  { riderAssignedAt: null },
  { riderAssignedAt: "2026-12-12T08:02:00Z" },
  { deliveryMilestones: [] },
  { deliveryMilestones: [{ code: "arrived", status: "completed", at: "invalid" }] },
  { deliveryMilestones: [{ code: "arrived", status: "passed", at: arrived }] },
])("does not give an unverified arrival a countdown or report %#", async (change) => {
  const legacy = { ...job, ...change } as Order;
  mockParams.assignment = doorAssignment(legacy, rider.id)!;
  fetchMock.mockResolvedValue(response(legacy, 600));
  await render(view());
  expect(screen.queryByRole("timer")).toBeNull();
  expect(screen.queryByText("Time is up")).toBeNull();
  await press("Contact GRIDGO");
  expect(mockRouter.push).toHaveBeenCalledWith(composer);
});

it.each([true, false])("lets the rider retry arrival while final payment is held, lost reply %s", async (lost) => {
  const held: Order = { ...job, payments: { final_online: {
    status: "pending_confirmation", amountMinor: 100, method: "online",
    submittedAt: null, confirmedAt: null, confirmationSource: null,
  } } };
  fetchMock.mockResolvedValueOnce(response({ ...held, deliveryMilestones: [
    { code: "arrived", label: "Arrived", status: "pending", at: null },
  ] }));
  if (lost) fetchMock.mockRejectedValueOnce(new Error("lost arrival response"));
  else fetchMock.mockResolvedValueOnce(response(held));
  fetchMock.mockResolvedValue(response(held, 45));

  await render(view());
  expect(screen.getByText("Arrival not recorded")).toBeTruthy();
  expect(fetchMock).toHaveBeenCalledTimes(1);
  await press("I'm at the client's door");
  expect(screen.getByText("4:15")).toBeTruthy();
  expect(screen.queryByText("I'm at the client's door")).toBeNull();
  const writes = fetchMock.mock.calls.filter(([, init]) => init.method === "POST");
  expect(writes).toHaveLength(1);
  expect(writes[0][0]).toMatch(/\/dispatch\/job\/milestones$/);
  expect(JSON.parse(writes[0][1].body)).toEqual({ milestone: "arrived" });
  await press("The client came");
  expect(mockRouter.back).toHaveBeenCalled();
});

it("offers a retry when the draft cannot open a real conversation", async () => {
  jest.mocked(api.openSupportChatThread).mockResolvedValueOnce({ thread: { ...draft.thread, id: "draft" } });
  await render(view());
  await press("Contact GRIDGO");
  expect(mockRouter.push).not.toHaveBeenCalled();
  await press("Try contacting GRIDGO again");
  expect(mockRouter.push).toHaveBeenCalledWith(composer);
});

it("opens a draft directly on the first contact, retries a failed open and never sends a message", async () => {
  await render(view());
  jest.mocked(api.openSupportChatThread).mockRestore();
  fetchMock.mockRejectedValueOnce(new Error("offline"));
  await press("Contact GRIDGO");
  expect(mockRouter.push).not.toHaveBeenCalled();
  fetchMock.mockResolvedValueOnce({ ok: true, status: 200, text: async () => JSON.stringify(draft),
    headers: { get: () => null } });
  await press("Try contacting GRIDGO again");
  expect(mockRouter.push).toHaveBeenCalledWith(composer);
  const writes = fetchMock.mock.calls.filter(([, init]) => init.method === "POST");
  expect(writes).toHaveLength(2);
  for (const [url, init] of writes) {
    expect(url).toMatch(/\/support-chat\/me\/threads$/);
    expect(JSON.parse(init.body)).toEqual({});
  }
});

it("ignores a delayed chat once the rider leaves the wait", async () => {
  let resolve!: (value: typeof draft) => void;
  jest.mocked(api.openSupportChatThread).mockReturnValueOnce(new Promise(done => { resolve = done; }));
  const tree = await render(view());
  await press("Contact GRIDGO");
  expect(screen.getByRole("button", { name: "Opening chat…" })).toBeDisabled();
  await tree.rerender(view(false));
  await act(async () => resolve(draft));
  expect(mockRouter.push).not.toHaveBeenCalled();
});
