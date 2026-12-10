import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, renderHook } from "@testing-library/react-native";
import * as Location from "expo-location";
import { AppState } from "react-native";

import * as api from "@/lib/api";
import { handleServiceFixes, setTripLocationTarget } from "@/lib/tripLocationTask";
import { TRIP_LOCATION_TASK } from "@/lib/backgroundLocation";
import { ONLINE_NOTICE } from "@/lib/onlineKeepAlive";
import { useOnlineKeepAlive as useKeepAliveService } from "@/hooks/useOnlineKeepAlive";
import { useActiveTrip } from "@/store/activeTrip";
import { KEEP_ALIVE_TOLD_KEY, resetOnlineKeepAliveForTests, useOnlineKeepAlive } from "@/store/onlineKeepAlive";
import { resetRiderOnlineForTests, setRiderOnline } from "@/store/riderOnline";
import { useSession } from "@/store/session";

const mockNative = {
  start: jest.fn(async (_title: string, _body: string, _channel: string, _adopt: string, _seq: number) => true),
  stop: jest.fn((_seq: number) => {}),
  isRunning: jest.fn(() => true),
};

jest.mock("@/lib/api", () => ({ ...jest.requireActual("@/lib/api"), postLocation: jest.fn(async () => ({})) }));

// A getter: the hook's import runs before this file's constants exist.
jest.mock("@/modules/online-keepalive", () => ({
  get OnlineKeepAliveModule() {
    return mockNative;
  },
}));

const rider = { id: "r1", role: "rider" as const, name: "R", email: "r@test", verificationStatus: "approved" as const };
const trip = (state: string) => ({ id: "o1", riderId: "r1", state }) as api.Order;

let appStateChange: (state: string) => void = () => {};
/** A start whose foreground promotion the test answers. */
function deferredStart() {
  let answer: (ok: boolean) => void = () => {};
  mockNative.start.mockImplementationOnce(() => new Promise<boolean>((resolve) => (answer = resolve)));
  return (ok: boolean) => act(async () => answer(ok));
}

function setAppState(value: string) {
  Object.defineProperty(AppState, "currentState", { value, configurable: true });
}

beforeEach(async () => {
  jest.clearAllMocks();
  mockNative.start.mockResolvedValue(true);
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
  expect(mockNative.start).toHaveBeenCalledWith(ONLINE_NOTICE.title, ONLINE_NOTICE.body, ONLINE_NOTICE.channel, TRIP_LOCATION_TASK, expect.any(Number));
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

it("takes back before the trip's service stops itself in the background, though the trip store still names the job", async () => {
  useActiveTrip.setState({ order: trip("picked_up") });
  await mount();
  await act(async () => setRiderOnline("r1", true));
  expect(mockNative.start).not.toHaveBeenCalled();

  // GRIDGO is off screen; the server answers the next ping that the job is over.
  setAppState("background");
  setTripLocationTarget({ orderId: "o1" });
  (Location.hasStartedLocationUpdatesAsync as jest.Mock).mockResolvedValueOnce(true);
  (api.postLocation as jest.Mock).mockRejectedValueOnce(Object.assign(new Error("gone"), { status: 404 }));
  await act(async () => handleServiceFixes([{ coords: { latitude: 7.07, longitude: 125.61, accuracy: 8 }, timestamp: Date.now() }]));

  expect(mockNative.start).toHaveBeenCalledTimes(1);
  // Started, and promoted, while the trip's foreground service was still up:
  // that is what Android allows, and the notice is handed over in place.
  expect(mockNative.start.mock.invocationCallOrder[0]).toBeLessThan(
    (Location.stopLocationUpdatesAsync as jest.Mock).mock.invocationCallOrder[0],
  );
  // Later store changes before the trip is re-read do not take it away again.
  await act(async () => useActiveTrip.setState({ loading: false }));
  expect(mockNative.stop).not.toHaveBeenCalled();

  // Back on screen with the job still in the store, the trip tracks it again
  // and owns the foreground: never two notices at once.
  await act(async () => {
    setTripLocationTarget({ orderId: "o1" });
    useActiveTrip.setState({ loading: true });
  });
  expect(mockNative.stop).toHaveBeenCalledTimes(1);
  setTripLocationTarget(null);
});

it("keeps the trip's GPS running only until the online notice has been promoted in its place", async () => {
  useActiveTrip.setState({ order: trip("out_for_delivery") });
  await mount();
  await act(async () => setRiderOnline("r1", true));
  setAppState("background");
  setTripLocationTarget({ orderId: "o1" });
  (Location.hasStartedLocationUpdatesAsync as jest.Mock).mockResolvedValueOnce(true);
  (api.postLocation as jest.Mock).mockRejectedValueOnce(Object.assign(new Error("gone"), { status: 404 }));
  const promote = deferredStart();

  let ended = false;
  await act(async () => {
    void handleServiceFixes([{ coords: { latitude: 7.07, longitude: 125.61, accuracy: 8 }, timestamp: Date.now() }]).then(() => (ended = true));
  });
  expect(mockNative.start).toHaveBeenCalledTimes(1);
  expect(Location.stopLocationUpdatesAsync).not.toHaveBeenCalled();

  await promote(true);
  await act(async () => {});
  expect(ended).toBe(true);
  expect(Location.stopLocationUpdatesAsync).toHaveBeenCalledTimes(1);
  setTripLocationTarget(null);
});

describe("foreground promotion", () => {
  it("counts the service as running only once Android has promoted it", async () => {
    useOnlineKeepAlive.setState({ notice: true });
    await mount();
    const promote = deferredStart();
    await act(async () => setRiderOnline("r1", true));
    expect(useOnlineKeepAlive.getState().notice).toBe(true);
    await promote(true);
    expect(useOnlineKeepAlive.getState().notice).toBe(false);
  });

  it("keeps the warning when Android accepts the start but refuses the promotion", async () => {
    await mount();
    const promote = deferredStart();
    await act(async () => setRiderOnline("r1", true));
    await promote(false);
    expect(useOnlineKeepAlive.getState().notice).toBe(true);
    // Not running: a return to the front tries again.
    await act(async () => appStateChange("active"));
    expect(mockNative.start).toHaveBeenCalledTimes(2);
  });

  it("does not start twice while a promotion is pending", async () => {
    await mount();
    deferredStart();
    await act(async () => setRiderOnline("r1", true));
    await act(async () => appStateChange("active"));
    await act(async () => useSession.setState({ user: { ...rider } }));
    expect(mockNative.start).toHaveBeenCalledTimes(1);
  });

  it("passes an immediate stop to the native side, which holds it until promotion, and ignores the late answer", async () => {
    await mount();
    const promote = deferredStart();
    await act(async () => setRiderOnline("r1", true));
    await act(async () => setRiderOnline("r1", false));
    expect(mockNative.stop).toHaveBeenCalledTimes(1);

    // The answer to the abandoned start changes nothing: no warning, not running.
    await promote(false);
    expect(useOnlineKeepAlive.getState().notice).toBe(false);
    await act(async () => setRiderOnline("r1", true));
    expect(mockNative.start).toHaveBeenCalledTimes(2);
  });
});

describe("start and stop order on the native side", () => {
  /**
   * The native contract: `stop` runs at once on the JS thread and records its
   * request number; `start` runs later on the modules queue and is dropped
   * when a stop numbered after it has been seen.
   */
  function nativeWithQueuedStart() {
    const queue: (() => void)[] = [];
    let stoppedThrough = 0;
    let running = false;
    mockNative.stop.mockImplementation((seq: number) => {
      stoppedThrough = Math.max(stoppedThrough, seq);
      running = false;
    });
    mockNative.start.mockImplementation(
      (_t, _b, _c, _a, seq: number) =>
        new Promise<boolean>((resolve) =>
          queue.push(() => {
            if (seq <= stoppedThrough) return resolve(false);
            running = true;
            resolve(true);
          }),
        ),
    );
    mockNative.isRunning.mockImplementation(() => running);
    return {
      running: () => running,
      drain: () => act(async () => queue.splice(0).forEach((run) => run())),
    };
  }

  it("numbers each request above the one before", async () => {
    await mount();
    await act(async () => setRiderOnline("r1", true));
    await act(async () => setRiderOnline("r1", false));
    const startSeq = mockNative.start.mock.calls[0][4];
    const stopSeq = mockNative.stop.mock.calls[0][0];
    expect(stopSeq).toBeGreaterThan(startSeq);
  });

  it("leaves nothing running when Offline comes before the queued start reaches the phone", async () => {
    const native = nativeWithQueuedStart();
    await mount();
    await act(async () => setRiderOnline("r1", true));
    await act(async () => setRiderOnline("r1", false));
    await native.drain();
    expect(native.running()).toBe(false);
    expect(useOnlineKeepAlive.getState().notice).toBe(false);
  });

  it("still starts when the rider goes online again after that", async () => {
    const native = nativeWithQueuedStart();
    await mount();
    await act(async () => setRiderOnline("r1", true));
    await act(async () => setRiderOnline("r1", false));
    await native.drain();
    await act(async () => setRiderOnline("r1", true));
    await native.drain();
    expect(native.running()).toBe(true);
  });
});

describe("when the phone refuses the service", () => {
  it("says so once on screen, and the app carries on", async () => {
    mockNative.start.mockResolvedValue(false);
    await mount();
    await act(async () => setRiderOnline("r1", true));
    expect(useOnlineKeepAlive.getState().notice).toBe(true);
    expect(await AsyncStorage.getItem(KEEP_ALIVE_TOLD_KEY)).toBe("1");
  });

  it("does not say it again on a later launch", async () => {
    await AsyncStorage.setItem(KEEP_ALIVE_TOLD_KEY, "1");
    mockNative.start.mockResolvedValue(false);
    await mount();
    await act(async () => setRiderOnline("r1", true));
    expect(useOnlineKeepAlive.getState().notice).toBe(false);
  });

  it("says nothing about a background refusal and retries on return", async () => {
    mockNative.start.mockResolvedValue(false);
    setAppState("background");
    await mount();
    await act(async () => setRiderOnline("r1", true));
    expect(useOnlineKeepAlive.getState().notice).toBe(false);

    mockNative.start.mockResolvedValue(true);
    setAppState("active");
    await act(async () => appStateChange("active"));
    expect(mockNative.start).toHaveBeenCalledTimes(2);
    expect(useOnlineKeepAlive.getState().notice).toBe(false);
  });

  it("notices a service the phone stopped, starts it again, and drops the line once it runs", async () => {
    await mount();
    await act(async () => setRiderOnline("r1", true));
    mockNative.isRunning.mockReturnValue(false);
    mockNative.start.mockResolvedValue(false);
    await act(async () => appStateChange("active"));
    expect(mockNative.start).toHaveBeenCalledTimes(2);
    expect(useOnlineKeepAlive.getState().notice).toBe(true);

    mockNative.start.mockResolvedValue(true);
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
