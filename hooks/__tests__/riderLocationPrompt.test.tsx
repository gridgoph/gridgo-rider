import { act, renderHook } from "@testing-library/react-native";
import * as Location from "expo-location";

import { useRiderLocation } from "@/hooks/useRiderLocation";
import { beginOfferCheck, endOfferCheck, resetLiveOfferForTests, setShellShownOffer } from "@/store/liveOffer";

/**
 * Review of gridgo-rider#250: the OS location dialog is a native surface
 * the offer card cannot be drawn over. While an offer is on screen, on its
 * way, or not yet known after a launch, the dialog waits; it is asked for
 * once the offer has been answered or has ended.
 */

jest.mock("expo-location", () => ({
  PermissionStatus: { GRANTED: "granted", DENIED: "denied", UNDETERMINED: "undetermined" },
  Accuracy: { Balanced: 3 },
  getForegroundPermissionsAsync: jest.fn(),
  requestForegroundPermissionsAsync: jest.fn(),
  getLastKnownPositionAsync: jest.fn(async () => null),
  watchPositionAsync: jest.fn(async () => ({ remove: jest.fn() })),
}));

const location = Location as jest.Mocked<typeof Location>;

beforeEach(() => {
  jest.clearAllMocks();
  resetLiveOfferForTests();
  location.getForegroundPermissionsAsync.mockResolvedValue({ status: "undetermined" } as never);
  location.requestForegroundPermissionsAsync.mockResolvedValue({ status: "granted" } as never);
});

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

it("does not raise the location dialog over a job offer, and asks once the offer has gone", async () => {
  setShellShownOffer("ord_offer");
  const { result } = await renderHook(() => useRiderLocation());
  await settle();
  expect(location.requestForegroundPermissionsAsync).not.toHaveBeenCalled();

  await act(async () => setShellShownOffer(null));
  await settle();
  expect(location.requestForegroundPermissionsAsync).toHaveBeenCalledTimes(1);
  expect(result.current.permission).toBe("granted");
});

it("waits at launch until the first offer read has answered", async () => {
  beginOfferCheck("user_rider");
  await renderHook(() => useRiderLocation());
  await settle();
  expect(location.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
  await act(async () => endOfferCheck());
  await settle();
  expect(location.requestForegroundPermissionsAsync).toHaveBeenCalledTimes(1);
});

it("leaves a phone that already allows location alone, offer or not", async () => {
  location.getForegroundPermissionsAsync.mockResolvedValue({ status: "granted" } as never);
  setShellShownOffer("ord_offer");
  const { result } = await renderHook(() => useRiderLocation());
  await settle();
  expect(location.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
  expect(result.current.permission).toBe("granted");
  expect(location.watchPositionAsync).toHaveBeenCalledTimes(1);
  expect(location.watchPositionAsync.mock.calls[0][0]).not.toHaveProperty("mayShowUserSettingsDialog");
});

it("keeps passive GPS watches from reopening Android accuracy settings on every resume", async () => {
  location.getForegroundPermissionsAsync.mockResolvedValue({ status: "granted" } as never);
  const { rerender } = await renderHook<ReturnType<typeof useRiderLocation>, { enabled: boolean }>(
    ({ enabled }) => useRiderLocation({ enabled, avoidSettingsPrompt: true }),
    { initialProps: { enabled: true } },
  );
  await settle();
  await rerender({ enabled: false });
  await rerender({ enabled: true });
  await settle();
  expect(location.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
  expect(location.watchPositionAsync).toHaveBeenCalledTimes(2);
  for (const [options] of location.watchPositionAsync.mock.calls) {
    expect(options).toMatchObject({ accuracy: Location.Accuracy.Balanced, mayShowUserSettingsDialog: false });
  }
});

it("does not open a legacy watch if enrollment changes during a cached fix read", async () => {
  location.getForegroundPermissionsAsync.mockResolvedValue({ status: "granted" } as never);
  let finish!: () => void;
  location.getLastKnownPositionAsync.mockReturnValueOnce(new Promise(resolve => { finish = () => resolve(null); }));
  const { rerender } = await renderHook<ReturnType<typeof useRiderLocation>, { preview: boolean }>(
    ({ preview }) => useRiderLocation({ avoidSettingsPrompt: preview }), { initialProps: { preview: false } },
  );
  await settle();
  expect(location.getLastKnownPositionAsync).toHaveBeenCalledTimes(1);
  await rerender({ preview: true });
  await settle();
  finish();
  await settle();
  expect(location.watchPositionAsync).toHaveBeenCalledTimes(1);
  expect(location.watchPositionAsync.mock.calls[0][0].mayShowUserSettingsDialog).toBe(false);
});

it("does not open a late permission request after leaving the map", async () => {
  let finish!: () => void;
  location.getForegroundPermissionsAsync.mockReturnValueOnce(new Promise(resolve => {
    finish = () => resolve({ status: "undetermined" } as never);
  }));
  const { unmount } = await renderHook(() => useRiderLocation({ avoidSettingsPrompt: true }));
  await settle();
  await unmount();
  finish();
  await settle();
  expect(location.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
  expect(location.watchPositionAsync).not.toHaveBeenCalled();
});
