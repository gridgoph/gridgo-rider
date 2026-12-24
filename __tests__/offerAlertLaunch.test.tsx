import { act, render, screen } from "@testing-library/react-native";
import * as Notifications from "expo-notifications";

import RootLayout from "@/app/_layout";
import { startupMarks } from "@/lib/startupTrace";
import { useOfferOpening } from "@/store/offerOpening";
import { useSession } from "@/store/session";

/**
 * A job-offer alert launches the app with a 30-second offer already running.
 * The brand intro is 3.74 seconds of that budget, so it does not play: never
 * started when the launch response is there on the first render, and ended
 * the moment the tap is classified if it arrives a beat later. Every other
 * launch keeps its intro.
 */

jest.mock("expo-splash-screen", () => ({
  preventAutoHideAsync: jest.fn(async () => true),
  hideAsync: jest.fn(async () => true),
}));
jest.mock("expo-system-ui", () => ({ setBackgroundColorAsync: jest.fn(async () => undefined) }));
jest.mock("react-native-safe-area-context", () => ({
  ...jest.requireActual("react-native-safe-area-context"),
  SafeAreaProvider: ({ children }: { children?: React.ReactNode }) => children,
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
jest.mock("@/components/BrandIntro", () => ({
  BrandIntro: () => {
    const { Text: MockText } = jest.requireActual<typeof import("react-native")>("react-native");
    return <MockText testID="brand-intro">GRIDGO</MockText>;
  },
}));
jest.mock("@/hooks/useAppUpdateCheck", () => ({ useAppUpdateCheck: jest.fn() }));
jest.mock("expo-router", () => {
  const Stack = () => null;
  Stack.Screen = function MockStackScreen() {
    return null;
  };
  Stack.Protected = function MockStackProtected() {
    return null;
  };
  return {
    Stack,
    useRouter: () => ({ replace: jest.fn(), push: jest.fn() }),
    useSegments: () => [],
    useRootNavigationState: () => ({ key: "stack-1" }),
  };
});
jest.mock("expo-font", () => ({ useFonts: () => [true, null] }));

const offerResponse = {
  notification: {
    request: { identifier: "offer-tap", content: { title: "New delivery job", data: { type: "dispatch_available", orderId: "ord_live" } } },
  },
};

beforeEach(() => {
  jest.useFakeTimers();
  useSession.setState({ user: null, hydrated: false, loading: false, error: null });
  useOfferOpening.getState().clear();
  jest.spyOn(console, "warn").mockImplementation(() => {});
  jest.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  (Notifications.getLastNotificationResponse as jest.Mock).mockReturnValue(null);
  (Notifications.getLastNotificationResponseAsync as jest.Mock).mockResolvedValue(null);
});

it("plays the intro on an ordinary launch", async () => {
  await render(<RootLayout />);
  expect(screen.getByTestId("brand-intro")).toBeTruthy();
});

it("never starts the intro when an offer alert launched the app", async () => {
  (Notifications.getLastNotificationResponse as jest.Mock).mockReturnValue(offerResponse);
  await render(<RootLayout />);
  expect(screen.queryByTestId("brand-intro")).toBeNull();
  expect(startupMarks().some((mark) => mark.phase === "intro_skipped")).toBe(true);
});

it("ends the intro as soon as an offer alert's tap is classified", async () => {
  (Notifications.getLastNotificationResponseAsync as jest.Mock).mockResolvedValue(offerResponse);
  await render(<RootLayout />);
  await act(async () => {
    await jest.advanceTimersByTimeAsync(10);
  });
  expect(useOfferOpening.getState().status).toBe("opening");
  expect(screen.queryByTestId("brand-intro")).toBeNull();
});

it("keeps the intro for any other alert", async () => {
  (Notifications.getLastNotificationResponse as jest.Mock).mockReturnValue({
    notification: { request: { identifier: "a", content: { title: "Approved", data: { type: "rider_approved" } } } },
  });
  await render(<RootLayout />);
  expect(screen.getByTestId("brand-intro")).toBeTruthy();
});

