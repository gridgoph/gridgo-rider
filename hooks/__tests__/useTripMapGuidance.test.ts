import { act, renderHook } from "@testing-library/react-native";
import { useRoute } from "@/hooks/useRoute";
import { useTripMapGuidance } from "@/hooks/useTripMapGuidance";
import type { Order } from "@/lib/api";
import { STALE_FIX_MS } from "@/lib/locationFreshness";
import { emptyTripLocation, useTripLocation } from "@/store/tripLocation";

jest.mock("@/hooks/useRoute", () => ({ useRoute: jest.fn() }));

const trip = { state: "rider_assigned" } as Order;
const coords = { lat: 7.07, lng: 125.61 };
const stop = { lat: 7.08, lng: 125.62 };

describe("Trip details and full-screen guidance", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    useTripLocation.setState({
      ...emptyTripLocation, coords, heading: 45, accuracy: 12, permission: "granted", fixAtMs: Date.now(),
    });
    // Deliberately return a cached answer even on the render that disables routing.
    jest.mocked(useRoute).mockReturnValue({
      loading: false,
      route: {
        coordinates: [[125.61, 7.07], [125.62, 7.08]],
        distanceMetres: 1500, durationSeconds: 300, routed: true, statusLabel: null,
      },
    });
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.clearAllMocks();
  });

  it("retires the live marker, route and ETA on the clock and resumes from the next fix", async () => {
    const { result } = await renderHook(() => useTripMapGuidance(trip, stop));
    expect(result.current.map.navSummary).toMatch(/5 min/);
    expect(result.current.map.riderHeading).toBe(45);
    await act(async () => { jest.advanceTimersByTime(STALE_FIX_MS); });
    expect(useRoute).toHaveBeenLastCalledWith({ from: null, to: stop, enabled: false });
    expect(result.current.map).toMatchObject({
      rider: coords, riderStale: true, riderHeading: null, riderAccuracy: null,
      routeCoordinates: [], routeUnavailable: false, navSummary: "GPS stale · Route paused",
    });
    const next = { lat: 7.076, lng: 125.615 };
    jest.mocked(useRoute).mockClear();
    await act(async () => { useTripLocation.setState({ coords: next, fixAtMs: Date.now() }); });
    expect(useRoute).toHaveBeenNthCalledWith(1, { from: next, to: stop, enabled: true });
    expect(result.current.map.riderStale).toBe(false);
    expect(result.current.map.routeCoordinates).toHaveLength(2);
  });

  it("does not restart from an expired fix on returning from the expanded map", async () => {
    const { result, rerender } = await renderHook(
      (focused: boolean) => useTripMapGuidance(trip, stop, focused),
      { initialProps: true },
    );
    await rerender(false);
    await act(async () => { jest.advanceTimersByTime(STALE_FIX_MS); });
    jest.mocked(useRoute).mockClear();
    await rerender(true);
    expect(useRoute).not.toHaveBeenCalledWith(expect.objectContaining({ enabled: true }));
    expect(result.current.map.riderStale).toBe(true);
  });

  it.each(["off", "waiting", "stale"])("never revives an old route when opened %s", async (level) => {
    useTripLocation.setState({
      permission: level === "off" ? "denied" : "granted",
      fixAtMs: level === "waiting" ? null : Date.now() - 120000,
    });
    const { result } = await renderHook(() => useTripMapGuidance(trip, stop));
    expect(result.current.freshness?.level).toBe(level);
    expect(result.current.map).toMatchObject({ riderStale: true, riderHeading: null, routeCoordinates: [] });
    expect(result.current.map.navSummary).not.toMatch(/km|min/);
    expect(useRoute).toHaveBeenLastCalledWith({ from: null, to: stop, enabled: false });
  });
});
