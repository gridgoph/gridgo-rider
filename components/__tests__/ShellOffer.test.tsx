import AsyncStorage from "@react-native-async-storage/async-storage";
import { AppState } from "react-native";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";

import { isCompactOfferRoute, OFFER_LEFT_LINES, ShellOffer } from "@/components/ShellOffer";
import type { Order } from "@/lib/api";
import { invalidate } from "@/lib/live";
import { DECLINED_LINE, resetOfferAnswersForTests } from "@/lib/offerActions";
import { forgetOfferRead } from "@/lib/offerRead";
import { useActiveTrip } from "@/store/activeTrip";
import { COVERED_OFFER_COPY, resetLiveOfferForTests, setMapFocused, useLiveOffer } from "@/store/liveOffer";
import { OFFER_WINDOW_MAX_MS } from "@/lib/missedOffers";
import { useNotifications } from "@/store/notifications";
import { resetRiderOnlineForTests, setRiderOnline } from "@/store/riderOnline";
import { useSession } from "@/store/session";

/**
 * gridgo-rider#248, beyond the update sheet: an offer used to appear only on
 * the Map tab, so a rider on Jobs, Wallet, Account or any pushed screen could
 * watch it run out without ever seeing it. The app shell now draws it wherever
 * the rider is, with the map's own Accept and Decline — and never a second
 * card while the map is in front.
 */

let mockSegments: string[] = ["(tabs)", "jobs"];
jest.mock("expo-router", () => ({
  router: { navigate: jest.fn(), dismissTo: jest.fn(), push: jest.fn(), back: jest.fn() },
  useSegments: () => mockSegments,
}));
jest.mock("react-native-safe-area-context", () => ({
  ...jest.requireActual("react-native-safe-area-context"),
  useSafeAreaInsets: () => ({ top: 47, right: 0, bottom: 34, left: 0 }),
}));
jest.mock("@/hooks/useRoute", () => ({ useRoute: () => ({ route: null }) }));
jest.mock("@/lib/api", () => ({
  ...jest.requireActual("@/lib/api"),
  listDispatchOffers: jest.fn(),
  acceptOffer: jest.fn(),
  declineOffer: jest.fn(),
  recordShopMilestone: jest.fn(),
}));

const api = jest.requireMock("@/lib/api") as Record<string, jest.Mock>;
const router = (jest.requireMock("expo-router") as { router: Record<string, jest.Mock> }).router;
const rider = { id: "user_rider", email: "rider@example.test", name: "Carlo", role: "rider" as const, verificationStatus: "approved" as const };

function offer(expiresInMs = 20_000): Order {
  const now = Date.now();
  return {
    id: "ord_offer",
    state: "ready_for_dispatch",
    clientId: "user_client",
    supplierId: "user_shop",
    riderId: null,
    title: "Storefront tarpaulin",
    quantity: 1,
    address: "Matina Crossing, Davao City",
    deliveryFeeMinor: 12000,
    riderPayoutMinor: 9600,
    deliveryDistanceMeters: 2400,
    fulfillmentMode: "delivery",
    createdAt: new Date(now).toISOString(),
    updatedAt: new Date(now).toISOString(),
    timeline: [],
    dispatchOffer: {
      id: "dof_1",
      status: "offered",
      riderId: rider.id,
      offeredAt: new Date(now).toISOString(),
      timeoutSeconds: 30,
      expiresAt: new Date(now + expiresInMs).toISOString(),
    },
  } as unknown as Order;
}

function offers(list: Order[]) {
  api.listDispatchOffers.mockResolvedValue({ offers: list, serverTime: new Date().toISOString() });
}

const mockedAppState = AppState.currentState;
afterEach(() => {
  Object.defineProperty(AppState, "currentState", { value: mockedAppState, configurable: true });
});

beforeEach(async () => {
  jest.clearAllMocks();
  // React Native's Jest mock stands a function in for the state; this phone is in front.
  Object.defineProperty(AppState, "currentState", { value: "active", configurable: true });
  await AsyncStorage.clear();
  forgetOfferRead();
  resetLiveOfferForTests();
  resetOfferAnswersForTests();
  useNotifications.setState({ ownerId: null, items: null } as never);
  resetRiderOnlineForTests();
  mockSegments = ["(tabs)", "jobs"];
  useSession.setState({ user: rider, loading: false, error: null } as never);
  useActiveTrip.setState({ order: null } as never);
  setRiderOnline(rider.id, true);
  offers([offer()]);
});

describe("an offer on every tab and screen", () => {
  it.each([
    ["Jobs", ["(tabs)", "jobs"]],
    ["Wallet", ["(tabs)", "wallet"]],
    ["Account", ["(tabs)", "account"]],
    ["a pushed screen (Settings)", ["settings"]],
    ["a pushed screen (Trip details)", ["trip", "details"]],
  ])("shows the full offer card over %s", async (_name, segments) => {
    mockSegments = segments;
    await render(<ShellOffer />);
    expect(await screen.findByTestId("shell-offer")).toBeTruthy();
    expect(screen.getByTestId("offer-sheet")).toBeTruthy();
    expect(screen.getByText("Accept")).toBeTruthy();
    expect(screen.getByText("Decline")).toBeTruthy();
    // Sheets hold for it, as they do for the map's card.
    expect(useLiveOffer.getState().shellShownId).toBe("ord_offer");
  });

  it("draws nothing while the map is in front: the map's own card is the one", async () => {
    setMapFocused(true);
    await render(<ShellOffer />);
    await act(async () => {
      await Promise.resolve();
    });
    expect(api.listDispatchOffers).not.toHaveBeenCalled();
    expect(screen.queryByTestId("shell-offer")).toBeNull();
  });

  it("takes its card down when the rider goes to the map", async () => {
    await render(<ShellOffer />);
    await screen.findByTestId("shell-offer");
    await act(async () => setMapFocused(true));
    expect(screen.queryByTestId("shell-offer")).toBeNull();
    expect(useLiveOffer.getState().shellShownId).toBeNull();
  });

  it("appears when an offer arrives while the rider is already on another tab", async () => {
    offers([]);
    await render(<ShellOffer />);
    await waitFor(() => expect(api.listDispatchOffers).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId("shell-offer")).toBeNull();
    offers([offer()]);
    await act(async () => invalidate("dispatch"));
    expect(await screen.findByTestId("shell-offer")).toBeTruthy();
  });

  it("reads nothing for a rider who is offline, unapproved or on a job", async () => {
    resetRiderOnlineForTests();
    const view = await render(<ShellOffer />);
    await act(async () => {
      await Promise.resolve();
    });
    expect(api.listDispatchOffers).not.toHaveBeenCalled();
    await view.unmount();

    setRiderOnline(rider.id, true);
    useActiveTrip.setState({ order: { id: "ord_trip", riderId: rider.id, state: "out_for_delivery" } } as never);
    await render(<ShellOffer />);
    await act(async () => {
      await Promise.resolve();
    });
    expect(api.listDispatchOffers).not.toHaveBeenCalled();
  });
});

describe("the same Accept and Decline as the map", () => {
  it("accepts with the offer id and takes the rider to the map, where the trip goes on", async () => {
    api.acceptOffer.mockResolvedValue({ ...offer(), riderId: rider.id, state: "assigned" });
    api.recordShopMilestone.mockResolvedValue({ ...offer(), riderId: rider.id, state: "assigned" });
    await render(<ShellOffer />);
    await screen.findByTestId("shell-offer");
    await act(async () => fireEvent.press(screen.getByText("Accept")));
    expect(api.acceptOffer).toHaveBeenCalledWith("ord_offer", "dof_1");
    expect(useActiveTrip.getState().order?.id).toBe("ord_offer");
    expect(router.navigate).toHaveBeenCalledWith("/(tabs)/map");
    expect(screen.queryByTestId("shell-offer")).toBeNull();
    // Answered: never "no longer available".
    expect(screen.queryByText(OFFER_LEFT_LINES.gone)).toBeNull();
  });

  it("dismisses pushed screens back to the map after an accept from one", async () => {
    mockSegments = ["settings"];
    api.acceptOffer.mockResolvedValue({ ...offer(), riderId: rider.id, state: "assigned" });
    api.recordShopMilestone.mockResolvedValue({ ...offer(), riderId: rider.id, state: "assigned" });
    await render(<ShellOffer />);
    await screen.findByTestId("shell-offer");
    await act(async () => fireEvent.press(screen.getByText("Accept")));
    expect(router.dismissTo).toHaveBeenCalledWith("/(tabs)/map");
  });

  it("declines with the offer id and says where the job goes", async () => {
    api.declineOffer.mockResolvedValue(undefined);
    await render(<ShellOffer />);
    await screen.findByTestId("shell-offer");
    offers([]);
    await act(async () => fireEvent.press(screen.getByText("Decline")));
    expect(api.declineOffer).toHaveBeenCalledWith("ord_offer", "dof_1");
    expect(screen.queryByTestId("shell-offer")).toBeNull();
    expect(screen.getByText(DECLINED_LINE)).toBeTruthy();
  });

  it("keeps the card up with the reason when an accept is refused", async () => {
    api.acceptOffer.mockRejectedValue(new TypeError("Network request failed"));
    await render(<ShellOffer />);
    await screen.findByTestId("shell-offer");
    await act(async () => fireEvent.press(screen.getByText("Accept")));
    expect(screen.getByTestId("shell-offer")).toBeTruthy();
    expect(screen.getByText("Check this phone's connection, then try again.")).toBeTruthy();
    expect(router.navigate).not.toHaveBeenCalled();
  });

  it("says so when an offer runs out without an answer, rather than vanishing", async () => {
    offers([offer(300)]);
    await render(<ShellOffer />);
    await screen.findByTestId("shell-offer");
    offers([]);
    expect(await screen.findByText(OFFER_LEFT_LINES.timedOut)).toBeTruthy();
    await act(async () => fireEvent.press(screen.getByText("Close")));
    expect(screen.queryByText(OFFER_LEFT_LINES.timedOut)).toBeNull();
  });

  it("says plainly that an offer ran out under a sheet when the rider is not on the map", async () => {
    offers([]);
    useLiveOffer.setState({
      covered: { orderId: "ord_offer", expiresAt: new Date(Date.now() - 1000).toISOString(), readSentAt: 0, holdMs: 0, lapsed: true },
    });
    await render(<ShellOffer />);
    expect(await screen.findByText(COVERED_OFFER_COPY.timedOut)).toBeTruthy();
    await waitFor(() => expect(useLiveOffer.getState().covered).toBeNull());
  });
});

describe("where breaking off is unsafe: a compact banner", () => {
  it.each([
    ["the delivery proof step", ["trip", "delivery"]],
    ["the supplier's signature", ["trip", "handoff"]],
  ])("on %s, a banner that opens the full card", async (_name, segments) => {
    mockSegments = segments;
    await render(<ShellOffer />);
    expect(await screen.findByTestId("shell-offer-banner")).toBeTruthy();
    expect(screen.queryByTestId("offer-sheet")).toBeNull();
    expect(screen.getByText("New job offer")).toBeTruthy();
    // Still visible, so sheets still hold for it.
    expect(useLiveOffer.getState().shellShownId).toBe("ord_offer");

    await act(async () => fireEvent.press(screen.getByTestId("shell-offer-banner")));
    expect(screen.getByTestId("offer-sheet")).toBeTruthy();
    expect(screen.getByText("Accept")).toBeTruthy();
  });

  it("names exactly those two routes", () => {
    expect(isCompactOfferRoute(["trip", "delivery"])).toBe(true);
    expect(isCompactOfferRoute(["trip", "handoff"])).toBe(true);
    expect(isCompactOfferRoute(["trip", "pickup"])).toBe(false);
    expect(isCompactOfferRoute(["(tabs)", "jobs"])).toBe(false);
  });
});

describe("offers that ended where no screen could show them (review of gridgo-rider#250)", () => {
  it("says so from the inbox when an offer ran out while GRIDGO was in the background", async () => {
    offers([]);
    await render(<ShellOffer />);
    await act(async () => {
      useNotifications.setState({
        ownerId: rider.id,
        items: [
          {
            id: "n_offer",
            userId: rider.id,
            title: "New job offer",
            body: "A job near you",
            read: false,
            at: new Date(Date.now() - OFFER_WINDOW_MAX_MS - 5_000).toISOString(),
            type: "rider_job_offered",
            orderId: "ord_missed",
          },
        ],
      } as never);
    });
    expect(
      await screen.findByText("A job offer came in while GRIDGO was not in front, and it is no longer available."),
    ).toBeTruthy();
    // Said once.
    await waitFor(() => expect(useLiveOffer.getState().missedNote).toBeNull());
  });

  it("does not report an offer the rider saw on screen", async () => {
    offers([offer(300)]);
    await render(<ShellOffer />);
    await screen.findByTestId("shell-offer");
    offers([]);
    await screen.findByText(OFFER_LEFT_LINES.timedOut);
    await act(async () => {
      useNotifications.setState({
        ownerId: rider.id,
        items: [
          {
            id: "n_offer",
            userId: rider.id,
            title: "New job offer",
            body: "",
            read: false,
            at: new Date(Date.now() - OFFER_WINDOW_MAX_MS - 5_000).toISOString(),
            type: "rider_job_offered",
            orderId: "ord_offer",
          },
        ],
      } as never);
    });
    expect(useLiveOffer.getState().missedNote).toBeNull();
  });
});

describe("launch and resume: no automatic sheet before the first offer read answers", () => {
  it("holds the sheets until a read answers, then lets them go", async () => {
    let answer!: (value: unknown) => void;
    api.listDispatchOffers.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    await render(<ShellOffer />);
    expect(useLiveOffer.getState().checking).toBe(true);
    await act(async () => answer({ offers: [], serverTime: new Date().toISOString() }));
    await waitFor(() => expect(useLiveOffer.getState().checking).toBe(false));
  });

  it("checks again on every return to the front, and a live offer is on screen at once", async () => {
    offers([]);
    const listeners: ((state: string) => void)[] = [];
    jest.spyOn(AppState, "addEventListener").mockImplementation((_event, listener) => {
      listeners.push(listener as (state: string) => void);
      return { remove: jest.fn() } as never;
    });
    await render(<ShellOffer />);
    await waitFor(() => expect(useLiveOffer.getState().checking).toBe(false));

    // Back from the background: the alert stream asks for everything again.
    offers([offer()]);
    await act(async () => {
      for (const listener of listeners) listener("active");
    });
    expect(useLiveOffer.getState().checking).toBe(true);
    await act(async () => invalidate("*"));
    expect(await screen.findByTestId("shell-offer")).toBeTruthy();
    expect(useLiveOffer.getState().checking).toBe(false);
  });
});
