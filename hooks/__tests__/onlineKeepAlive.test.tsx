import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, renderHook } from "@testing-library/react-native";
import { AppState } from "react-native";

import type * as api from "@/lib/api";
import { ONLINE_NOTICE } from "@/lib/onlineKeepAlive";
import { useOnlineKeepAlive as useKeepAliveService } from "@/hooks/useOnlineKeepAlive";
import { useActiveTrip } from "@/store/activeTrip";
import { KEEP_ALIVE_TOLD_KEY, resetOnlineKeepAliveForTests, useOnlineKeepAlive } from "@/store/onlineKeepAlive";
import { resetRiderOnlineForTests, setRiderOnline } from "@/store/riderOnline";
import { useSession } from "@/store/session";

const mockNative = {
  start: jest.fn((_title: string, _body: string, _channel: string) => true),
  stop: jest.fn(),
  isRunning: jest.fn(() => true),
};

// A getter: the hook's import runs before this file's constants exist.
jest.mock("@/modules/online-keepalive", () => ({
  get OnlineKeepAliveModule() {
    return mockNative;
  },
}));

const rider = { id: "r1", role: "rider" as const, name: "R", email: "r@test", verificationStatus: "approved" as const };
const trip = (state: string) => ({ id: "o1", riderId: "r1", state }) as api.Order;

let appStateChange: (state: string) => void = () => {};
function setAppState(value: string) {
  Object.defineProperty(AppState, "currentState", { value, configurable: true });
}

beforeEach(async () => {
  jest.clearAllMocks();
  mockNative.start.mockReturnValue(true);
  mockNative.isRunning.mockReturnValue(true);
  setAppState("active");
  jest.spyOn(AppState, "addEventListener").mockImplementation((_event, fn) => {
    appStateChange = fn as (state: string) => void;
    return { remove: jest.fn() };
  });
  await AsyncStorage.clear();
  resetRiderOnlineForTests();
  resetOnlineKeepAliveForTests();
  useSession.setState({ user: rider });
  useActiveTrip.setState({ order: null });
});

afterEach(() => {
  jest.restoreAllMocks();
});

async function mount() {
  const hook = await renderHook(() => useKeepAliveService());
  await act(async () => {});
  return hook;
}

it("does nothing while the rider is offline", async () => {
  await mount();
  expect(mockNative.start).not.toHaveBeenCalled();
});

it("starts when the rider goes online, with the online notice", async () => {
  await mount();
  await act(async () => setRiderOnline("r1", true));
  expect(mockNative.start).toHaveBeenCalledTimes(1);
  expect(mockNative.start).toHaveBeenCalledWith(ONLINE_NOTICE.title, ONLINE_NOTICE.body, ONLINE_NOTICE.channel);
});

it("starts at launch for a rider who was left online", async () => {
  await AsyncStorage.setItem("gridgo.riderOnline.v1", JSON.stringify({ r1: true }));
  await mount();
  expect(mockNative.start).toHaveBeenCalledTimes(1);
});

it("stops when the rider goes offline", async () => {
  await mount();
  await act(async () => setRiderOnline("r1", true));
  await act(async () => setRiderOnline("r1", false));
  expect(mockNative.stop).toHaveBeenCalledTimes(1);
});

it("stops when the rider signs out", async () => {
  await mount();
  await act(async () => setRiderOnline("r1", true));
  await act(async () => useSession.setState({ user: null }));
  expect(mockNative.stop).toHaveBeenCalledTimes(1);
});

it("stops when GRIDGO holds the account or it can no longer work", async () => {
  await mount();
  await act(async () => setRiderOnline("r1", true));
  await act(async () => useSession.setState({ user: { ...rider, accountStatus: "suspended" } as typeof rider }));
  expect(mockNative.stop).toHaveBeenCalledTimes(1);

  await act(async () => useSession.setState({ user: rider }));
  expect(mockNative.start).toHaveBeenCalledTimes(2);
  await act(async () => useSession.setState({ user: { ...rider, verificationStatus: "rejected" as "approved" } }));
  expect(mockNative.stop).toHaveBeenCalledTimes(2);
});

it("hands over to the trip service when a job starts, and takes back when it ends", async () => {
  await mount();
  await act(async () => setRiderOnline("r1", true));
  expect(mockNative.start).toHaveBeenCalledTimes(1);

  await act(async () => useActiveTrip.setState({ order: trip("rider_assigned") }));
  expect(mockNative.stop).toHaveBeenCalledTimes(1);
  await act(async () => useActiveTrip.setState({ order: trip("out_for_delivery") }));
  expect(mockNative.start).toHaveBeenCalledTimes(1);

  // Back even with GRIDGO in the background: the trip's own foreground
  // service is still up then, which is what lets Android allow the start.
  setAppState("background");
  await act(async () => useActiveTrip.setState({ order: null }));
  expect(mockNative.start).toHaveBeenCalledTimes(2);
});

it("never starts during a job the rider went online for", async () => {
  useActiveTrip.setState({ order: trip("picked_up") });
  await mount();
  await act(async () => setRiderOnline("r1", true));
  expect(mockNative.start).not.toHaveBeenCalled();
});

it("starts once, not on every unrelated store change", async () => {
  await mount();
  await act(async () => setRiderOnline("r1", true));
  await act(async () => useActiveTrip.setState({ loading: true }));
  await act(async () => setRiderOnline("someone-else", true));
  expect(mockNative.start).toHaveBeenCalledTimes(1);
});

describe("when the phone refuses the service", () => {
  it("says so once on screen, and the app carries on", async () => {
    mockNative.start.mockReturnValue(false);
    await mount();
    await act(async () => setRiderOnline("r1", true));
    expect(useOnlineKeepAlive.getState().notice).toBe(true);
    expect(await AsyncStorage.getItem(KEEP_ALIVE_TOLD_KEY)).toBe("1");
  });

  it("does not say it again on a later launch", async () => {
    await AsyncStorage.setItem(KEEP_ALIVE_TOLD_KEY, "1");
    mockNative.start.mockReturnValue(false);
    await mount();
    await act(async () => setRiderOnline("r1", true));
    expect(useOnlineKeepAlive.getState().notice).toBe(false);
  });

  it("says nothing about a background refusal and retries on return", async () => {
    mockNative.start.mockReturnValue(false);
    setAppState("background");
    await mount();
    await act(async () => setRiderOnline("r1", true));
    expect(useOnlineKeepAlive.getState().notice).toBe(false);

    mockNative.start.mockReturnValue(true);
    setAppState("active");
    await act(async () => appStateChange("active"));
    expect(mockNative.start).toHaveBeenCalledTimes(2);
    expect(useOnlineKeepAlive.getState().notice).toBe(false);
  });

  it("notices a service the phone stopped, starts it again, and drops the line once it runs", async () => {
    await mount();
    await act(async () => setRiderOnline("r1", true));
    mockNative.isRunning.mockReturnValue(false);
    mockNative.start.mockReturnValue(false);
    await act(async () => appStateChange("active"));
    expect(mockNative.start).toHaveBeenCalledTimes(2);
    expect(useOnlineKeepAlive.getState().notice).toBe(true);

    mockNative.start.mockReturnValue(true);
    mockNative.isRunning.mockReturnValue(false);
    await act(async () => appStateChange("active"));
    expect(useOnlineKeepAlive.getState().notice).toBe(false);
  });

  it("survives a native module that throws", async () => {
    mockNative.start.mockImplementation(() => {
      throw new Error("ForegroundServiceStartNotAllowedException");
    });
    await mount();
    await act(async () => setRiderOnline("r1", true));
    expect(useOnlineKeepAlive.getState().notice).toBe(true);
  });
});
