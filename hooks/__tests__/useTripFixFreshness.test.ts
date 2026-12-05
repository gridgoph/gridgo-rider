import { act, renderHook } from "@testing-library/react-native";

import {
  FRESHNESS_TICK_MS,
  fixNeedsAttention,
  locationNeedsAttention,
  useTripFixFreshness,
} from "@/hooks/useTripFixFreshness";
import { classifyLocation } from "@/lib/locationFreshness";
import type { Order } from "@/lib/api";
import { emptyTripLocation, useTripLocation } from "@/store/tripLocation";

const NOW = new Date("2026-11-18T03:00:00.000Z").getTime();
const toShop = { id: "ord_1", state: "rider_assigned" } as Order;

beforeEach(() => {
  jest.useFakeTimers({ now: NOW });
  useTripLocation.setState({ ...emptyTripLocation, sharing: false, sharingError: null });
});
afterEach(() => jest.useRealTimers());

it("is silent with no job sharing location", async () => {
  const { result } = await renderHook(() => useTripFixFreshness(null));
  expect(result.current).toBeNull();
  const delivered = await renderHook(() => useTripFixFreshness({ ...toShop, state: "delivered" }));
  expect(delivered.result.current).toBeNull();
});

it("ages a fix while nothing new arrives, and names who is watching", async () => {
  useTripLocation.setState({ coords: { lat: 7, lng: 125 }, fixAtMs: NOW - 40_000, permission: "granted" });
  const { result } = await renderHook(() => useTripFixFreshness(toShop));
  expect(result.current?.level).toBe("live");
  await act(async () => jest.advanceTimersByTime(FRESHNESS_TICK_MS));
  expect(result.current?.level).toBe("stale");
  expect(result.current?.label).toMatch(/last fix 45s ago/);
  expect(fixNeedsAttention(result.current)).toBe(true);
});

it("treats location switched off as trouble, and a missing first fix as not yet", async () => {
  useTripLocation.setState({ permission: "denied" });
  const off = await renderHook(() => useTripFixFreshness(toShop));
  expect(off.result.current?.level).toBe("off");
  expect(off.result.current?.detail).toMatch(/The shop cannot see you/);
  expect(fixNeedsAttention(off.result.current)).toBe(true);

  await act(async () => useTripLocation.setState({ permission: "granted" }));
  const waiting = await renderHook(() => useTripFixFreshness(toShop));
  expect(waiting.result.current?.level).toBe("waiting");
  expect(fixNeedsAttention(waiting.result.current)).toBe(false);
});

describe("the map's location chip (gridgo-rider#249)", () => {
  const live = classifyLocation({ fixAtMs: NOW - 2_000, nowMs: NOW, permission: "granted", accuracyMetres: 17 });
  const stale = classifyLocation({ fixAtMs: NOW - 60_000, nowMs: NOW, permission: "granted" });
  const waiting = classifyLocation({ fixAtMs: null, nowMs: NOW, permission: "granted" });

  it("stays quiet over a fresh, accurate fix, even with a phone setting flagged", () => {
    expect(locationNeedsAttention({ freshness: live, accuracyMetres: 17, settingIssues: 0 })).toBe(false);
    expect(locationNeedsAttention({ freshness: live, accuracyMetres: 17, settingIssues: 2 })).toBe(false);
    expect(locationNeedsAttention({ freshness: live, accuracyMetres: 80, settingIssues: 1 })).toBe(false);
    // No accuracy reported is not evidence of a poor one.
    expect(locationNeedsAttention({ freshness: live, accuracyMetres: null, settingIssues: 1 })).toBe(false);
  });

  it("warns when the position really is poor: stale, off, or less accurate than the arrival limit", () => {
    expect(locationNeedsAttention({ freshness: stale, accuracyMetres: 17, settingIssues: 0 })).toBe(true);
    const off = classifyLocation({ fixAtMs: null, nowMs: NOW, permission: "denied" });
    expect(locationNeedsAttention({ freshness: off, accuracyMetres: null, settingIssues: 0 })).toBe(true);
    expect(locationNeedsAttention({ freshness: live, accuracyMetres: 81, settingIssues: 0 })).toBe(true);
  });

  it("counts phone settings while there is no fix yet, since they may be why", () => {
    expect(locationNeedsAttention({ freshness: waiting, accuracyMetres: null, settingIssues: 1 })).toBe(true);
    expect(locationNeedsAttention({ freshness: waiting, accuracyMetres: null, settingIssues: 0 })).toBe(false);
    expect(locationNeedsAttention({ freshness: null, accuracyMetres: null, settingIssues: 0 })).toBe(false);
  });
});
