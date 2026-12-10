import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { createElement, type ReactNode } from "react";
import { AppState, Platform } from "react-native";

import RootLayout from "@/app/_layout";
import type { Order, User } from "@/lib/api";
import { APP_UPDATE_STORAGE_KEY } from "@/lib/appUpdate";
import { invalidate } from "@/lib/live";
import { forgetOfferRead } from "@/lib/offerRead";
import { resetAppUpdateForTests, useAppUpdate } from "@/store/appUpdate";
import { resetLiveOfferForTests, setShownOffer, useLiveOffer } from "@/store/liveOffer";
import { resetRiderOnlineForTests, RIDER_ONLINE_STORAGE_KEY, setRiderOnline } from "@/store/riderOnline";
import { useSession } from "@/store/session";

/**
 * gridgo-rider#248, as it happened on 6 December 2026: the rider app had just
 * updated, its "Update completed" sheet was up over the map, and a job offer
 * arrived under it. The map reads offers only while it has focus, so nothing
 * read it, the offer timed out unseen, and Operations had to assign by hand.
 *
 * The real root layout, from launch to the sheet; the navigator is a stand-in
 * that draws the update sheet when it is pushed and takes it down on back.
 */

jest.mock("@/hooks/useAppFonts", () => ({ useAppFonts: () => true }));
jest.mock("@/hooks/useClerkSessionBridge", () => ({ useClerkSessionBridge: () => true }));
jest.mock("@/hooks/usePushNotifications", () => ({ usePushNotifications: jest.fn(), offerAlertAtLaunch: () => null }));
jest.mock("@/hooks/usePushPrompt", () => ({ usePushPrompt: jest.fn() }));
jest.mock("@/hooks/useAlertStream", () => ({ useAlertStream: jest.fn() }));
jest.mock("@/hooks/useSupportChatUnread", () => ({ useSupportChatUnread: jest.fn() }));
jest.mock("@/hooks/useTripTracking", () => ({ useTripTracking: jest.fn() }));
jest.mock("@/hooks/useArrivalAlert", () => ({ useArrivalAlert: jest.fn() }));

jest.mock("@/lib/api", () => ({
  ...jest.requireActual("@/lib/api"),
  listDispatchOffers: jest.fn(),
}));

jest.mock("@/components/BrandIntro", () => {
  const { useEffect } = jest.requireActual("react");
  return {
    BrandIntro: ({ onDone }: { onDone: () => void }) => {
      useEffect(() => {
        const timer = setTimeout(onDone, 50);
        return () => clearTimeout(timer);
      }, [onDone]);
      return null;
    },
  };
});

jest.mock("expo-splash-screen", () => ({
  preventAutoHideAsync: jest.fn(async () => true),
  hideAsync: jest.fn(async () => true),
}));
jest.mock("expo-system-ui", () => ({ setBackgroundColorAsync: jest.fn(async () => undefined) }));
jest.mock("expo-status-bar", () => ({ StatusBar: () => null }));
jest.mock("react-native-safe-area-context", () => ({
  ...jest.requireActual("react-native-safe-area-context"),
  SafeAreaProvider: ({ children }: { children?: ReactNode }) => children,
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
jest.mock("expo-router/react-navigation", () => ({
  DarkTheme: { colors: {} },
  DefaultTheme: { colors: {} },
  ThemeProvider: ({ children }: { children: ReactNode }) => children,
}));

jest.mock("expo-router", () => {
  const React = jest.requireActual("react");
  let present: ((href: string | null) => void) | null = null;
  const router = {
    push: jest.fn((href: string) => present?.(href)),
    back: jest.fn(() => present?.(null)),
    replace: jest.fn(),
  };
  function Stack() {
    const [route, setRoute] = React.useState(null);
    React.useEffect(() => {
      present = setRoute;
      return () => {
        if (present === setRoute) present = null;
      };
    }, []);
    if (route !== "/app-update") return null;
    const AppUpdateSheet = jest.requireActual("@/app/app-update").default;
    return React.createElement(AppUpdateSheet);
  }
  Stack.Screen = function MockStackScreen() {
    return null;
  };
  return {
    Stack,
    router,
    useRouter: () => router,
    // The sheet leaves by a targeted pop of its own route; here that is the same as back.
    useNavigation: () => ({
      getState: () => ({ key: "root-stack", routes: [{ key: "tabs" }, { key: "sheet-route" }] }),
      dispatch: () => router.back(),
    }),
    useRoute: () => ({ key: "sheet-route" }),
    // The rider is on the map, which is home.
    useSegments: () => ["(tabs)", "map"],
    useRootNavigationState: () => ({ key: "root" }),
  };
});

jest.mock("expo-constants", () => ({
  __esModule: true,
  ExecutionEnvironment: { Bare: "bare", Standalone: "standalone", StoreClient: "storeClient" },
  default: {
    appOwnership: "expo",
    executionEnvironment: "storeClient",
    expoConfig: { version: "1.0.0", android: { versionCode: 1 }, extra: {} },
  },
}));

const mockedAppState = AppState.currentState;
const COMPLETED = "Update completed";
const rider = { id: "rider-1", role: "rider", verificationStatus: "approved" } as User;
const api = jest.requireMock("@/lib/api") as { listDispatchOffers: jest.Mock };
const router = (jest.requireMock("expo-router") as { router: { push: jest.Mock; back: jest.Mock } }).router;

function offerExpiringIn(ms: number): Order {
  const now = Date.now();
  return {
    id: "ord_offer",
    state: "ready_for_dispatch",
    riderId: null,
    updatedAt: new Date(now).toISOString(),
    dispatchOffer: {
      id: "dof_1",
      status: "offered",
      riderId: rider.id,
      offeredAt: new Date(now).toISOString(),
      timeoutSeconds: 30,
      expiresAt: new Date(now + ms).toISOString(),
    },
  } as Order;
}

/** Launch the layout, sign the rider in, and wait for "Update completed" over the map. */
async function launchWithCompletedSheet() {
  await render(createElement(RootLayout));
  await act(async () => {
    useSession.setState({ user: rider });
  });
  expect(await screen.findByText(COMPLETED, {}, { timeout: 3000 })).toBeTruthy();
}

beforeEach(async () => {
  await AsyncStorage.clear();
  // The phone was on 1.0.89 last time: this launch is the first of 1.0.90.
  await AsyncStorage.setItem(
    APP_UPDATE_STORAGE_KEY,
    JSON.stringify({ lastCheckedAt: null, dismissed: null, lastSeenVersionCode: 89 }),
  );
  resetAppUpdateForTests();
  resetLiveOfferForTests();
  resetRiderOnlineForTests();
  forgetOfferRead();
  useSession.setState({ user: null, hydrated: false, loading: false, error: null });
  jest.clearAllMocks();
  jest.spyOn(console, "info").mockImplementation(() => undefined);
  jest.spyOn(console, "log").mockImplementation(() => undefined);
  jest.spyOn(console, "warn").mockImplementation(() => undefined);
  process.env.EXPO_PUBLIC_UPDATE_CHECK_FORCE_VERSION_CODE = "90";
  jest.replaceProperty(Platform, "OS", "android");
  Object.defineProperty(AppState, "currentState", { value: "active", configurable: true });
  // GitHub's latest is the build already installed: only "Update completed" is owed.
  jest.spyOn(global, "fetch").mockImplementation(
    async () =>
      ({
        ok: true,
        status: 200,
        json: async () => ({ tag_name: "v1.0.90", draft: false, prerelease: false }),
      }) as unknown as Response,
  );
  setRiderOnline(rider.id, true);
  api.listDispatchOffers.mockResolvedValue({ offers: [], serverTime: new Date().toISOString() });
});

afterEach(() => {
  Object.defineProperty(AppState, "currentState", { value: mockedAppState, configurable: true });
  delete process.env.EXPO_PUBLIC_UPDATE_CHECK_FORCE_VERSION_CODE;
  jest.restoreAllMocks();
});

describe("a job offer that arrives under the update sheet (gridgo-rider#248)", () => {
  it("keeps reading offers while the sheet covers the map, and closes the sheet when one arrives", async () => {
    await launchWithCompletedSheet();
    // Covered and waiting: offers are still read even though the map has no focus.
    await waitFor(() => expect(api.listDispatchOffers).toHaveBeenCalled());
    expect(screen.getByText(COMPLETED)).toBeTruthy();

    api.listDispatchOffers.mockResolvedValue({
      offers: [offerExpiringIn(30_000)],
      serverTime: new Date().toISOString(),
    });
    await act(async () => {
      invalidate("dispatch");
    });

    await waitFor(() => expect(screen.queryByText(COMPLETED)).toBeNull());
    expect(router.back).toHaveBeenCalled();
    // The offer is on screen with its own Accept and Decline, wherever the rider is.
    expect(await screen.findByTestId("shell-offer")).toBeTruthy();
    expect(screen.getByText("Accept")).toBeTruthy();
    // Shown, so nothing more is owed about it.
    await waitFor(() => expect(useLiveOffer.getState().covered).toBeNull());
    // Stepped aside unanswered: "Update completed" is still owed, not marked seen.
    expect(useAppUpdate.getState().completed).not.toBeNull();
    expect(useAppUpdate.getState().memory.lastSeenVersionCode).toBe(89);
  });

  it("a Done that lands while the sheet is stepping aside still settles it, so it never comes back", async () => {
    // Production test, 10 December 2026: "Update completed" needed two taps
    // on Done. A tap that reaches the sheet after an offer made it step aside
    // used to answer nothing, so the notice was owed again and came back.
    await launchWithCompletedSheet();
    // The native sheet is still on its way out when the tap lands.
    router.back.mockImplementationOnce(() => undefined);
    api.listDispatchOffers.mockResolvedValue({ offers: [offerExpiringIn(400)], serverTime: new Date().toISOString() });
    await act(async () => {
      invalidate("dispatch");
    });
    await waitFor(() => expect(router.back).toHaveBeenCalledTimes(1));
    expect(screen.getByText(COMPLETED)).toBeTruthy();

    await act(async () => {
      fireEvent.press(screen.getByText("Done"));
    });
    expect(useAppUpdate.getState().completed).toBeNull();
    expect(useAppUpdate.getState().open).toBeNull();
    await waitFor(() => expect(useAppUpdate.getState().memory.lastSeenVersionCode).toBe(90));
  });

  it("brings the notice back once the offer's clock has run out", async () => {
    await launchWithCompletedSheet();
    api.listDispatchOffers.mockResolvedValue({
      offers: [offerExpiringIn(400)],
      serverTime: new Date().toISOString(),
    });
    await act(async () => {
      invalidate("dispatch");
    });
    await waitFor(() => expect(screen.queryByText(COMPLETED)).toBeNull());

    api.listDispatchOffers.mockResolvedValue({ offers: [], serverTime: new Date().toISOString() });
    // The offer's clock ran out: the notice has its turn again.
    expect(await screen.findByText(COMPLETED, {}, { timeout: 3000 })).toBeTruthy();
    // And once it is closed, the rider is told what happened to the offer.
    await act(async () => {
      fireEvent.press(screen.getByText("Done"));
    });
    expect(await screen.findByText("That offer timed out.")).toBeTruthy();
  });

  it("never opens the notice over an offer the map is drawing", async () => {
    setShownOffer("ord_offer");
    await render(createElement(RootLayout));
    await act(async () => {
      useSession.setState({ user: rider });
    });
    await waitFor(() =>
      expect(console.info).toHaveBeenCalledWith("[update-check] holding the sheet: a job offer is on screen"),
    );
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1000));
    });
    expect(router.push).not.toHaveBeenCalledWith("/app-update");
    expect(screen.queryByText(COMPLETED)).toBeNull();

    // The rider answered or the offer left: now the notice may have its turn.
    await act(async () => {
      setShownOffer(null);
    });
    expect(await screen.findByText(COMPLETED, {}, { timeout: 3000 })).toBeTruthy();
  });

  it("cold launch with a live offer: the offer is on screen and the notice waits", async () => {
    // Online only as remembered from the last shift: nothing in memory, and no map mounted to read it.
    resetRiderOnlineForTests();
    await AsyncStorage.setItem(RIDER_ONLINE_STORAGE_KEY, JSON.stringify({ [rider.id]: true }));
    // The offer is already there when the app opens; its read is a little slow.
    let answer!: (value: unknown) => void;
    api.listDispatchOffers.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    await render(createElement(RootLayout));
    await act(async () => {
      useSession.setState({ user: rider });
    });
    await waitFor(() => expect(useAppUpdate.getState().completed).not.toBeNull());
    // Waiting on the first offer read, not presenting.
    await waitFor(() =>
      expect(console.info).toHaveBeenCalledWith("[update-check] holding the sheet: waiting for the first job-offer read"),
    );
    expect(router.push).not.toHaveBeenCalledWith("/app-update");
    await act(async () => answer({ offers: [offerExpiringIn(30_000)], serverTime: new Date().toISOString() }));
    expect(await screen.findByTestId("shell-offer")).toBeTruthy();
    expect(screen.queryByText(COMPLETED)).toBeNull();
    expect(router.push).not.toHaveBeenCalledWith("/app-update");
  });

  it("does not read offers for a rider who is offline", async () => {
    await AsyncStorage.removeItem(RIDER_ONLINE_STORAGE_KEY);
    resetRiderOnlineForTests();
    await launchWithCompletedSheet();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 100));
    });
    expect(api.listDispatchOffers).not.toHaveBeenCalled();
    expect(screen.getByText(COMPLETED)).toBeTruthy();
  });
});
