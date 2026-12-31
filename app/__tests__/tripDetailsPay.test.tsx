import { act, render, screen } from "@testing-library/react-native";
import { StyleSheet, type TextStyle } from "react-native";

import TripDetailsScreen from "@/app/trip/details";
import { resetCommissionFreeForTests } from "@/hooks/useCommissionFree";
import { DesignPreview } from "@/hooks/useDesignPreview";
import { useActiveTrip } from "@/store/activeTrip";
import { useSession } from "@/store/session";

const mockAction = { phase: "delivery_proof", heading: null, destination: null, cash: "none", returnReview: false };

jest.mock("@/lib/api", () => ({
  ...jest.requireActual("@/lib/api"),
  getRiderCommissionFree: jest.fn(),
  getSettings: jest.fn(async () => ({ issueWindowHours: 48 })),
}));
let mockBlur: (() => void) | undefined;
jest.mock("expo-router", () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn() }),
  useFocusEffect: (effect: () => () => void) => {
    const { useEffect } = jest.requireActual("react");
    useEffect(() => {
      mockBlur = effect();
    }, [effect]);
  },
}));
jest.mock("@/hooks/useRiderAction", () => ({ useRiderAction: () => mockAction }));
jest.mock("@/hooks/useApproval", () => ({ useApproval: () => ({ canWork: true }) }));
jest.mock("@/hooks/useOrderCalls", () => ({ useOrderCalls: () => [] }));
jest.mock("@/store/call", () => ({ useCall: () => ({}) }));
jest.mock("@/hooks/useLocationHealth", () => ({ useLocationHealth: () => ({ issues: [], fix: jest.fn() }) }));
jest.mock("@/hooks/useTripMapGuidance", () => ({
  useTripMapGuidance: () => ({ map: {}, freshness: null, sharing: false, statusLabel: null }),
}));
jest.mock("@/components/TripMap", () => ({ TripMap: () => null }));
jest.mock("@/components/TripContacts", () => ({ TripContacts: () => null }));
jest.mock("@/components/JobHeader", () => ({ JobHeader: () => null }));
jest.mock("@/components/CashReturnNotice", () => ({ CashReturnNotice: () => null }));
jest.mock("@/components/ArtworkPanel", () => ({ ArtworkPanel: () => null }));
jest.mock("@/components/TripTimeline", () => ({ TripTimeline: () => null }));
jest.mock("@/components/LocationSharingBanner", () => ({ LocationSharingBanner: () => null }));
jest.mock("@/components/ProductionSpecifications", () => ({ ProductionSpecifications: () => null }));

const { getRiderCommissionFree } = jest.requireMock("@/lib/api") as { getRiderCommissionFree: jest.Mock };
const NOW = "2026-12-04T15:59:54.000Z"; // 11:59:54 PM in Manila, the week's last day.
const week = {
  enabled: true,
  state: "active",
  commissionFreeStartDate: "2026-11-27",
  commissionFreeEndDate: "2026-12-04T15:59:59.999Z",
  totalDays: 7,
  day: 7,
  riderCommissionBps: 10000,
};
const trip = {
  id: "ord_1",
  riderId: "user_rider",
  title: "Poster",
  state: "out_for_delivery",
  fulfillmentMode: "delivery",
  deliveryFeeMinor: 8900,
  riderCommissionBps: 8000,
  riderPayoutMinor: 7120,
  timeline: [],
};

async function open({ order = {}, preview = true }: { order?: object; preview?: boolean } = {}) {
  useActiveTrip.setState({ order: { ...trip, ...order }, loaded: true, error: null, refresh: jest.fn() } as never);
  await render(
    <DesignPreview.Provider value={preview}>
      <TripDetailsScreen />
    </DesignPreview.Provider>,
  );
  await advance(10);
}
async function advance(ms: number) {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
}
function expectFloor() {
  expect(screen.getByText("You earn at least")).toBeTruthy();
  expect(screen.getByText("₱71.20")).toBeTruthy();
  expect(screen.getByText("₱89.00")).toBeTruthy();
  expect(screen.queryByText(/80%/)).toBeNull();
}
function expectNormal() {
  expect(screen.getByText("You earn (80%)")).toBeTruthy();
  expect(screen.getByText("₱71.20")).toBeTruthy();
  expect(screen.queryByText(/at least/)).toBeNull();
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date(NOW));
  resetCommissionFreeForTests();
  getRiderCommissionFree.mockReset().mockResolvedValue(week);
  Object.assign(mockAction, { phase: "delivery_proof", cash: "none", returnReview: false });
  useSession.setState({ user: { id: "user_rider", role: "rider" } } as never);
});
afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

describe("what a live trip says the rider earns, for trial riders", () => {
  it.each([
    ["is running", week],
    ["has not started", { ...week, state: "before_first_delivery", commissionFreeStartDate: null, commissionFreeEndDate: null, day: 0 }],
  ])("is a minimum while the commission-free week %s", async (_name, perk) => {
    getRiderCommissionFree.mockResolvedValue(perk);
    await open();
    expectFloor();
  });

  it("is a minimum while the status is unknown", async () => {
    getRiderCommissionFree.mockRejectedValue(new Error("offline"));
    await open();
    expectFloor();
  });

  it.each([
    ["is switched off", { ...week, enabled: false }],
    ["is over", { ...week, state: "ended" }],
    ["is not on this server", null],
  ])("is the normal share when the week %s", async (_name, perk) => {
    getRiderCommissionFree.mockResolvedValue(perk);
    await open();
    expectNormal();
  });

  it("goes back to the normal share when the week ends with the screen open", async () => {
    await open();
    expectFloor();
    await advance(10_000);
    expectNormal();
  });

  it("covers a cash job and a paid redelivery, which can also be raised at delivery", async () => {
    await open({ order: { cash: { method: "cash" } } });
    expectFloor();
    await screen.unmount();
    await open({ order: { riderPayoutMinor: 1, activeTrip: { kind: "redelivery", deliveryFeeMinor: 8900, riderPayoutMinor: 7120, riderCommissionBps: 8000 } } });
    expectFloor();
  });

  it("keeps a review order's normal share without asking", async () => {
    await open({ order: { reviewData: true } });
    expectNormal();
    expect(getRiderCommissionFree).not.toHaveBeenCalled();
  });

  it("states the whole fee plainly once the rider already keeps it", async () => {
    await open({ order: { riderPayoutMinor: 8900, riderCommissionBps: 10000 } });
    expect(screen.getByText("You earn")).toBeTruthy();
    expect(screen.getByText("₱89.00")).toBeTruthy();
    expect(screen.queryByText(/at least/)).toBeNull();
    expect(getRiderCommissionFree).not.toHaveBeenCalled();
  });

  it("is final on a completed trip", async () => {
    mockAction.phase = "complete";
    await open({ order: { state: "delivered" } });
    expectNormal();
    expect(getRiderCommissionFree).not.toHaveBeenCalled();
  });

  it("stays hidden on a return", async () => {
    mockAction.returnReview = true;
    await open();
    expect(screen.queryByText(/You earn/)).toBeNull();
    expect(getRiderCommissionFree).not.toHaveBeenCalled();
  });

  it("reuses a fresh answer and stops asking behind another screen", async () => {
    getRiderCommissionFree.mockResolvedValue({ ...week, enabled: false });
    await open();
    await screen.unmount();
    await open();
    expect(getRiderCommissionFree).toHaveBeenCalledTimes(1);
    await act(async () => mockBlur?.());
    await advance(180_000);
    expect(getRiderCommissionFree).toHaveBeenCalledTimes(1);
  });

  describe("on a long stay", () => {
    const off = { ...week, enabled: false };
    const slowly = (value: unknown, ms = 400) =>
      new Promise((resolve) => setTimeout(() => resolve(value), ms));
    /** The label at every second, as runs: ["80%", "at least"] is one change. */
    async function watch(seconds: number) {
      const seen: string[] = [];
      for (let i = 0; i < seconds; i++) {
        await advance(1_000);
        const now = screen.queryByText("You earn (80%)") ? "80%" : screen.queryByText("You earn at least") ? "at least" : "none";
        if (seen.at(-1) !== now) seen.push(now);
      }
      return seen;
    }
    beforeEach(() => jest.setSystemTime(new Date("2026-12-03T04:00:00.000Z")));

    it.each([
      ["off", off, "80%"],
      ["over", { ...week, state: "ended" }, "80%"],
      ["running", week, "at least"],
    ])("keeps one label for five minutes while the week is %s, at under two reads a minute", async (_name, perk, label) => {
      getRiderCommissionFree.mockImplementation(() => slowly(perk));
      await open();
      await advance(1_000);
      expect(await watch(300)).toEqual([label]);
      const reads = getRiderCommissionFree.mock.calls.length;
      expect(reads).toBeGreaterThanOrEqual(5);
      expect(reads).toBeLessThanOrEqual(8);
    });

    it("rides out one failed read and a ten-second answer", async () => {
      getRiderCommissionFree
        .mockImplementationOnce(() => slowly(off))
        .mockRejectedValueOnce(new Error("offline"))
        .mockImplementationOnce(() => slowly(off))
        .mockImplementationOnce(() => slowly(off, 10_000))
        .mockImplementation(() => slowly(off));
      await open();
      await advance(1_000);
      expect(await watch(240)).toEqual(["80%"]);
    });

    it("falls back to the minimum a minute after the last answer when offline, and recovers", async () => {
      getRiderCommissionFree.mockResolvedValueOnce(off).mockRejectedValue(new Error("offline"));
      await open();
      await advance(59_000);
      expectNormal();
      await advance(1_500);
      expectFloor();
      const reads = getRiderCommissionFree.mock.calls.length;
      expect(await watch(300)).toEqual(["at least"]);
      // Offline, no more than about one try a minute.
      expect(getRiderCommissionFree.mock.calls.length - reads).toBeLessThanOrEqual(6);
      getRiderCommissionFree.mockResolvedValue(off);
      await advance(66_000);
      expectNormal();
    });

    it("falls back to the minimum when an answer never comes", async () => {
      getRiderCommissionFree.mockResolvedValueOnce(off).mockReturnValue(new Promise(() => {}));
      await open();
      await advance(59_000);
      expectNormal();
      await advance(1_500);
      expectFloor();
      expect(getRiderCommissionFree).toHaveBeenCalledTimes(2);
    });

    it("stops stating the share as soon as a read says the week is on", async () => {
      getRiderCommissionFree.mockResolvedValueOnce(off).mockResolvedValue(week);
      await open();
      expect(await watch(50)).toEqual(["80%", "at least"]);
    });

    it("ignores a late answer for a rider who signed out", async () => {
      let answer!: (perk: unknown) => void;
      getRiderCommissionFree.mockReturnValueOnce(new Promise((resolve) => (answer = resolve))).mockResolvedValue(week);
      await open();
      await act(async () => useSession.setState({ user: { id: "user_other", role: "rider" } } as never));
      // Changing riders clears the job in hand; this rider has their own.
      await act(async () => useActiveTrip.setState({ order: { ...trip, riderId: "user_other" }, loaded: true } as never));
      await advance(10);
      expectFloor();
      await act(async () => answer(off));
      expect(await watch(30)).toEqual(["at least"]);
      expect(getRiderCommissionFree).toHaveBeenCalledTimes(2);
    });

    it.each([
      ["a completed trip", { order: { state: "delivered" } }, "complete"],
      ["a rider outside the trial", { preview: false }, "delivery_proof"],
    ])("never asks for %s", async (_name, options, phase) => {
      mockAction.phase = phase;
      await open(options);
      expect(await watch(150)).toEqual(["80%"]);
      expect(getRiderCommissionFree).not.toHaveBeenCalled();
    });
  });

  it.each([
    { width: 390, fontScale: 1, stacked: false },
    { width: 320, fontScale: 1, stacked: false },
    { width: 390, fontScale: 2, stacked: true },
    { width: 320, fontScale: 2, stacked: true },
  ])("fits $width dp at $fontScale× text without cutting words", async ({ width, fontScale, stacked }) => {
    jest.spyOn(jest.requireActual("react-native"), "useWindowDimensions").mockReturnValue({ width, height: 800, scale: 2, fontScale });
    await open();
    for (const text of ["Delivery fee", "You earn at least"]) {
      const label = screen.getByText(text);
      expect(label.props.numberOfLines).toBeUndefined();
      const row = label.parent!;
      const direction = (StyleSheet.flatten(row.props.style) as TextStyle | undefined)?.flexDirection;
      expect(direction === "row" || /\bflex-row\b/.test(row.props.className ?? "")).toBe(!stacked);
    }
  });
});

it("leaves everyone outside the trial as before, with no request", async () => {
  await open({ preview: false });
  expectNormal();
  expect(getRiderCommissionFree).not.toHaveBeenCalled();
});
