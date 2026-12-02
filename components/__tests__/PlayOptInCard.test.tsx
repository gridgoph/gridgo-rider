import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { Platform } from "react-native";

import { PlayOptInCard } from "@/components/PlayOptInCard";
import { reportPlayOptInEvent, type PlayOptInState } from "@/lib/api";
import { usePlayOptIn } from "@/store/playOptIn";
import { useSession } from "@/store/session";

/**
 * The Play opt-in on Jobs: Android APK only, with telemetry for showing,
 * opening, and dismissing the card.
 */

const mockPush = jest.fn();
jest.mock("expo-router", () => ({ router: { push: (...args: unknown[]) => mockPush(...args) } }));
jest.mock("@/lib/api", () => ({
  ...jest.requireActual("@/lib/api"),
  reportPlayOptInEvent: jest.fn(() => Promise.resolve()),
}));

const report = jest.mocked(reportPlayOptInEvent);

const ask = (overrides: Partial<PlayOptInState> = {}): PlayOptInState => ({
  app: "rider",
  show: true,
  step: "confirm_gmail",
  gmailSuggestion: null,
  groupMode: "link",
  campaignEnabled: true,
  optInUrl: "https://play.google.com/apps/testing/ph.gridgo.rider",
  groupJoinUrl: "https://groups.google.com/g/example-testers",
  target: 12,
  optedIn: false,
  dismissCount: 0,
  playStoreUrl: "https://play.google.com/store/apps/details?id=ph.gridgo.rider",
  ...overrides,
});

function given(os: "android" | "ios", optIn: PlayOptInState) {
  jest.replaceProperty(Platform, "OS", os);
  useSession.setState({ user: { id: "u1", email: "", name: "Rider", role: "rider" } });
  usePlayOptIn.setState({ owner: "u1", state: optIn, closed: false, shownSent: false, tappedSent: false });
}

beforeEach(() => jest.clearAllMocks());
afterEach(() => {
  jest.restoreAllMocks();
  useSession.setState({ user: null });
  usePlayOptIn.getState().reset();
});

it("asks an Android APK rider and reports it shown once drawn", async () => {
  given("android", ask());
  await render(<PlayOptInCard />);
  expect(screen.getByRole("button", { name: "Help us launch GRIDGO on Play, become a tester." })).toBeTruthy();
  await waitFor(() => expect(report).toHaveBeenCalledWith({ platform: "android", channel: "sideload" }, "shown"));
});

it("never draws the ask on iOS", async () => {
  given("ios", ask());
  await render(<PlayOptInCard />);
  expect(screen.toJSON()).toBeNull();
  expect(report).not.toHaveBeenCalled();
});

it("reports the tap before opening the steps", async () => {
  given("android", ask());
  await render(<PlayOptInCard />);
  await fireEvent.press(screen.getByRole("button", { name: "Help us launch GRIDGO on Play, become a tester." }));
  expect(report).toHaveBeenCalledWith({ platform: "android", channel: "sideload" }, "tapped");
  expect(mockPush).toHaveBeenCalledWith("/play-optin?from=card");
});

it("a close is sent once and removes the entire card", async () => {
  given("android", ask({ dismissCount: 2 }));
  await render(<PlayOptInCard />);
  await fireEvent.press(screen.getByRole("button", { name: "Not now" }));
  expect(screen.toJSON()).toBeNull();
  const closes = report.mock.calls.filter(([, type]) => type === "dismissed");
  expect(closes).toHaveLength(1);
  expect(usePlayOptIn.getState().state?.dismissCount).toBe(3);
});

it("draws nothing after GRIDGO's third close", async () => {
  given("android", ask({ dismissCount: 3 }));
  await render(<PlayOptInCard />);
  expect(screen.toJSON()).toBeNull();
});

it("draws nothing when GRIDGO says not to ask", async () => {
  given("android", ask({ show: false }));
  await render(<PlayOptInCard />);
  expect(screen.toJSON()).toBeNull();
});
