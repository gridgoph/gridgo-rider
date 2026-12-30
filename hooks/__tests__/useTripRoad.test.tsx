import { act, renderHook } from "@testing-library/react-native";
import type { PropsWithChildren } from "react";

import { DesignPreview } from "@/hooks/useDesignPreview";
import { useTripRoad } from "@/hooks/useTripRoad";
import type { LatLng } from "@/lib/geo";
import { fetchRoute, type RouteResult } from "@/lib/osrm";

jest.mock("@/lib/osrm", () => ({ fetchRoute: jest.fn() }));

const request = jest.mocked(fetchRoute);
const fix = { lat: 7.07, lng: 125.61 };
const stop = { lat: 7.07, lng: 125.62 };
const north = (metres: number) => ({ ...fix, lat: fix.lat + metres / 111195 });
const road: RouteResult = {
  routed: true, distanceMetres: 1100, durationSeconds: 300, statusLabel: null,
  coordinates: [[fix.lng, fix.lat], [stop.lng, stop.lat]],
};
const preview = ({ children }: PropsWithChildren) =>
  <DesignPreview.Provider value>{children}</DesignPreview.Provider>;

function renderRoad() {
  return renderHook((here: LatLng | null) => useTripRoad(here, stop, true), {
    initialProps: fix as LatLng | null, wrapper: preview,
  });
}

beforeEach(() => {
  jest.useFakeTimers();
  request.mockReset().mockResolvedValue(road);
});
afterEach(() => jest.useRealTimers());

it("keeps the road at 34 m, refreshes at 36 m and restores the replacement route", async () => {
  const { result, rerender } = await renderRoad();
  await rerender(north(34));
  expect(request).toHaveBeenCalledTimes(1);
  expect(result.current.route).toEqual(road);

  let resolve!: (value: RouteResult) => void;
  request.mockReturnValueOnce(new Promise((done) => { resolve = done; }));
  const here = north(36);
  await rerender(here);
  expect(result.current.route).toBeNull();
  expect(request).toHaveBeenLastCalledWith(here, stop, expect.objectContaining({ steps: true }));
  const replacement: RouteResult = { ...road, coordinates: [[here.lng, here.lat], [stop.lng, stop.lat]] };
  await act(async () => resolve(replacement));
  expect(result.current.route).toBe(replacement);
  expect(request).toHaveBeenCalledTimes(2);
});

it("coalesces lateral fixes and never retries an unchanged rejected origin in a loop", async () => {
  const { result, rerender } = await renderRoad();
  await rerender(north(50));
  expect(result.current.offRoute).toBe(true);
  expect(result.current.route).toBeNull();
  await rerender(north(51));
  await act(async () => jest.advanceTimersByTime(4000));
  await rerender(north(56));
  expect(request).toHaveBeenCalledTimes(2);
  await act(async () => jest.advanceTimersByTime(1000));
  expect(request).toHaveBeenLastCalledWith(north(56), stop, expect.anything());
  await act(async () => jest.advanceTimersByTime(30000));
  expect(request).toHaveBeenCalledTimes(3);
});

it.each([null, north(10)])("cancels the delayed refresh on GPS loss or returning to the road %j", async (next) => {
  const { rerender } = await renderRoad();
  await rerender(north(50));
  await rerender(north(51));
  await rerender(next);
  await act(async () => jest.advanceTimersByTime(8000));
  expect(request).toHaveBeenCalledTimes(2);
});

it("ignores the last road reply after GPS goes stale", async () => {
  const { result, rerender } = await renderRoad();
  let resolve!: (value: RouteResult) => void;
  request.mockReturnValueOnce(new Promise((done) => { resolve = done; }));
  await rerender(north(50));
  await rerender(null);
  await act(async () => resolve(road));
  expect(result.current.route).toBeNull();
  expect(request.mock.calls[1]?.[2]?.signal?.aborted).toBe(true);
});

it("keeps the ordinary 80 m behavior and does not refresh a direct-line fallback", async () => {
  const ordinary = await renderHook((here: LatLng) => useTripRoad(here, stop), { initialProps: fix });
  await ordinary.rerender(north(50));
  expect(request).toHaveBeenCalledTimes(1);
  await ordinary.rerender(north(81));
  expect(request).toHaveBeenCalledTimes(2);
  request.mockResolvedValue({ ...road, routed: false, durationSeconds: null });
  const { result, rerender } = await renderRoad();
  await rerender(north(50));
  expect(request).toHaveBeenCalledTimes(3);
  expect(result.current.route?.routed).toBe(false);
});

it.each([false, true])("drops client directions and ETA while routing to the office (preview %s)", async (enabled) => {
  const { result, rerender } = await renderHook((to: LatLng) => useTripRoad(fix, to, true), {
    initialProps: stop, wrapper: enabled ? preview : undefined,
  });
  expect(result.current.route).toBe(road);
  const office = north(500);
  let resolve!: (value: RouteResult) => void;
  request.mockReturnValueOnce(new Promise((done) => { resolve = done; }));
  await rerender(office);
  expect(result.current.route).toBeNull();
  const replacement: RouteResult = {
    ...road, durationSeconds: 180, coordinates: [[fix.lng, fix.lat], [office.lng, office.lat]],
  };
  await act(async () => resolve(replacement));
  expect(result.current.route).toBe(replacement);
});
