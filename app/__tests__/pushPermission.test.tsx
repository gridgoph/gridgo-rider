import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import * as Notifications from "expo-notifications";
import { Linking, Platform } from "react-native";

import PushPermissionSheet from "@/app/push-permission";
import * as api from "@/lib/api";
import { PUSH_CHANNEL_ID } from "@/lib/push";
import { cancelDeviceRegistrations, usePush } from "@/store/push";
import { resetLiveOfferForTests, useLiveOffer } from "@/store/liveOffer";
import { openPushPrompt, resetPushPromptForTests, usePushPromptStore } from "@/store/pushPrompt";
import { useSession } from "@/store/session";

/**
 * The explainer sheet: what its two buttons actually do.
 *
 * "Turn on notifications" must create the channel before the dialog (Android
 * 13 shows no dialog until one exists), raise the dialog only from the tap,
 * and register the token the moment it is granted. A phone that can no longer
 * be asked goes to its settings instead. "Not now" only closes.
 */

const mockBack = jest.fn();
// A targeted pop of the sheet's own route stands in for the old back.
const mockNavigation = {
  getState: () => ({ key: "root-stack", routes: [{ key: "tabs" }, { key: "sheet-route" }] }),
  dispatch: jest.fn(() => mockBack()),
};
jest.mock("expo-router", () => ({
  router: { back: jest.fn(), push: jest.fn() },
  useNavigation: () => mockNavigation,
  useRoute: () => ({ key: "sheet-route" }),
}));

const mocked = Notifications as jest.Mocked<typeof Notifications>;
const granted = { status: "granted", granted: true, canAskAgain: true };

beforeAll(() => {
  Object.defineProperty(Platform, "OS", { value: "android", configurable: true });
});

beforeEach(() => {
  jest.clearAllMocks();
  resetPushPromptForTests();
  api.setToken("session-token");
  useSession.setState({
    user: { id: "u1", email: "rider@example.ph", name: "Rider", role: "rider" },
  });
  usePush.setState({
    supported: true,
    permission: "undetermined",
    token: null,
    claimed: false,
    busy: false,
    error: null,
  });
  resetLiveOfferForTests();
  openPushPrompt(Date.UTC(2026, 8, 25));
});

afterEach(async () => {
  api.setToken(null);
  /*
    A registration still waiting on its token holds a 20-second deadline
    timer. Left running, it fires after this file has finished and its
    environment is gone, throwing into whichever test the worker runs next
    (seen as `Cannot read properties of undefined (reading 'OS')` at
    store/push.ts in applyAboutYou and sessionPersistence).
  */
  await act(async () => {
    cancelDeviceRegistrations();
    await Promise.resolve();
  });
});

it("says what will arrive before anything is asked", async () => {
  await render(<PushPermissionSheet />);

  expect(screen.getByText("Get job offers with GRIDGO closed")).toBeTruthy();
  expect(screen.getByText("A job is offered to you")).toBeTruthy();
  expect(screen.getByText("Operations answers a failed pickup check")).toBeTruthy();
  // An approved rider (no status on record) is not promised an approval alert.
  expect(screen.queryByText("Your account is approved")).toBeNull();
  expect(mocked.requestPermissionsAsync).not.toHaveBeenCalled();
});

it("promises the approval alert to a rider still in review", async () => {
  useSession.setState({
    user: {
      id: "u1",
      email: "rider@example.ph",
      name: "Rider",
      role: "rider",
      verificationStatus: "pending",
    },
  });
  await render(<PushPermissionSheet />);
  expect(screen.getByText("Your account is approved")).toBeTruthy();
});

it("'Not now' closes the sheet and asks nothing", async () => {
  const view = await render(<PushPermissionSheet />);
  await act(async () => {
    fireEvent.press(screen.getByText("Not now"));
  });

  expect(mockBack).toHaveBeenCalled();
  expect(mocked.requestPermissionsAsync).not.toHaveBeenCalled();

  await act(async () => {
    await view.unmount();
  });
  // Closed as an answer: the offer stays on record for the week.
  expect(usePushPromptStore.getState().open).toBe(false);
  expect(usePushPromptStore.getState().memory.offeredAtMs).toBe(Date.UTC(2026, 8, 25));
});

it("sends a phone that can no longer be asked to its settings", async () => {
  usePush.setState({ permission: "blocked" });
  const openSettings = jest.spyOn(Linking, "openSettings").mockResolvedValue(undefined);
  await render(<PushPermissionSheet />);

  expect(screen.getByText("Notifications are off for GRIDGO")).toBeTruthy();
  await act(async () => {
    fireEvent.press(screen.getByText("Open phone settings"));
  });

  expect(openSettings).toHaveBeenCalled();
  expect(mocked.requestPermissionsAsync).not.toHaveBeenCalled();
  expect(mockBack).toHaveBeenCalled();
  openSettings.mockRestore();
});

// Last on purpose: the press settles async work in a store outside React.
it("creates the channel, raises the dialog, then registers the token", async () => {
  mocked.requestPermissionsAsync.mockResolvedValue(granted as never);
  mocked.getPermissionsAsync.mockResolvedValue(granted as never);
  const register = jest.spyOn(api, "registerDevice").mockResolvedValue({} as never);
  await render(<PushPermissionSheet />);

  await act(async () => {
    fireEvent.press(screen.getByText("Turn on notifications"));
  });

  await waitFor(() =>
    expect(register).toHaveBeenCalledWith("test-fcm-token", "android", "fcm", "apk", expect.any(AbortSignal)),
  );
  const channel = mocked.setNotificationChannelAsync.mock.invocationCallOrder[0];
  const dialog = mocked.requestPermissionsAsync.mock.invocationCallOrder[0];
  expect(mocked.setNotificationChannelAsync).toHaveBeenCalledWith(PUSH_CHANNEL_ID, expect.anything());
  expect(channel).toBeLessThan(dialog);
  expect(usePush.getState().permission).toBe("granted");
  await waitFor(() => expect(mockBack).toHaveBeenCalled());
  register.mockRestore();
});

it("steps aside, unanswered, when a job offer arrives under it (gridgo-rider#248)", async () => {
  const before = usePushPromptStore.getState().previous;
  const view = await render(<PushPermissionSheet />);
  await act(async () => {
    useLiveOffer.setState({
      covered: { orderId: "ord_offer", expiresAt: null, readSentAt: Date.now(), holdMs: 30_000 },
    });
  });
  // Its own route, once.
  expect(mockNavigation.dispatch).toHaveBeenCalledTimes(1);
  expect(mockNavigation.dispatch).toHaveBeenCalledWith({
    type: "POP",
    payload: { count: 1 },
    source: "sheet-route",
    target: "root-stack",
  });
  // Still mounted while it animates away: not marked closed under itself.
  expect(usePushPromptStore.getState().open).toBe(true);
  await view.unmount();
  // Not counted as seen: the explainer may come back once the offer has gone.
  expect(usePushPromptStore.getState().open).toBe(false);
  expect(usePushPromptStore.getState().memory).toEqual(before);
  expect(mocked.requestPermissionsAsync).not.toHaveBeenCalled();
});

it("does not step aside while the rider's own tap is with the OS dialog, then closes once", async () => {
  let grant!: (value: unknown) => void;
  mocked.requestPermissionsAsync.mockReturnValue(new Promise((resolve) => { grant = resolve; }) as never);
  mocked.getPermissionsAsync.mockResolvedValue({ status: "undetermined", granted: false, canAskAgain: true } as never);
  await render(<PushPermissionSheet />);
  await act(async () => fireEvent.press(screen.getByText("Turn on notifications")));
  await act(async () => {
    useLiveOffer.setState({
      covered: { orderId: "ord_offer", expiresAt: null, readSentAt: Date.now(), holdMs: 30_000 },
    });
  });
  expect(mockNavigation.dispatch).not.toHaveBeenCalled();
  await act(async () => grant(granted));
  await waitFor(() => expect(mockNavigation.dispatch).toHaveBeenCalledTimes(1));
});

it("closes the moment the OS dialog returns; registering the phone carries on without holding the screen (review of gridgo-rider#250)", async () => {
  mocked.requestPermissionsAsync.mockResolvedValue(granted as never);
  mocked.getPermissionsAsync.mockResolvedValue(granted as never);
  // The token never arrives: registration is still in progress.
  mocked.getDevicePushTokenAsync.mockReturnValue(new Promise(() => undefined) as never);
  const view = await render(<PushPermissionSheet />);
  await act(async () => fireEvent.press(screen.getByText("Turn on notifications")));
  expect(mockNavigation.dispatch).toHaveBeenCalledTimes(1);
  expect(usePush.getState().busy).toBe(true);
  // An offer now finds no sheet in its way.
  await view.unmount();
  expect(usePushPromptStore.getState().open).toBe(false);
});

it("a late answer after it stepped aside dismisses nothing", async () => {
  let open!: () => void;
  jest.spyOn(Linking, "openSettings").mockReturnValue(new Promise<void>((resolve) => { open = resolve; }));
  usePush.setState({ permission: "blocked" });
  const view = await render(<PushPermissionSheet />);
  await act(async () => {
    useLiveOffer.setState({
      covered: { orderId: "ord_offer", expiresAt: null, readSentAt: Date.now(), holdMs: 30_000 },
    });
  });
  expect(mockNavigation.dispatch).toHaveBeenCalledTimes(1);
  await view.unmount();
  open?.();
  expect(mockNavigation.dispatch).toHaveBeenCalledTimes(1);
});
