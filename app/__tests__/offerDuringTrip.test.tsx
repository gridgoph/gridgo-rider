import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { AppState } from "react-native";

import type { Order } from "@/lib/api";

/**
 * Review of gridgo-rider#250, finding 1: the API can reserve a second order
 * for a rider who already holds one. That offer must be visible on the real
 * delivery proof screen — and nothing about it may replace the trip, leave
 * the screen, or lose the handover code the rider is typing. The app holds
 * one job at a time, so the offer can be seen and declined, never accepted
 * over the drop in progress.
 */

const mockRouter = { back: jest.fn(), replace: jest.fn(), push: jest.fn(), navigate: jest.fn(), dismissTo: jest.fn() };

jest.mock("expo-router", () => ({
  router: mockRouter,
  useFocusEffect: (callback: () => void) => {
    jest.requireActual<typeof import("react")>("react").useEffect(callback, [callback]);
  },
  useLocalSearchParams: () => ({ orderId: "ord_1" }),
  useRouter: () => mockRouter,
  useSegments: () => ["trip", "delivery"],
}));
jest.mock("react-native-safe-area-context", () => ({
  ...jest.requireActual("react-native-safe-area-context"),
  useSafeAreaInsets: () => ({ top: 47, right: 0, bottom: 34, left: 0 }),
}));
jest.mock("@/hooks/useRoute", () => ({ useRoute: () => ({ route: null }) }));

jest.mock("@/lib/api", () => ({
  ...jest.requireActual("@/lib/api"),
  getOrder: jest.fn(),
  health: jest.fn(),
  storageStatus: () => "available",
  recordDelivery: jest.fn(),
  getHandover: jest.fn(),
  escalateHandover: jest.fn(),
  listDispatchOffers: jest.fn(),
  acceptOffer: jest.fn(),
  declineOffer: jest.fn(),
}));

jest.mock("@/hooks/useProofEvidence", () => ({
  useProofEvidence: () => ({
    evidence: {
      kind: "photo",
      uri: "file:///cache/door.jpg",
      fileName: "door.jpg",
      mimeType: "image/jpeg",
      capturedAt: "2026-10-06T09:00:00.000Z",
      sizeBytes: 2048,
    },
    upload: { phase: "stored", fileId: "fil_door" },
    stored: { delivery_photo: "fil_door" },
    captureError: null,
    cameraBlocked: false,
    takePhoto: jest.fn(),
    retry: jest.fn(),
    clear: jest.fn(),
    attachSignature: jest.fn(),
  }),
}));
jest.mock("@/components/EvidenceCapture", () => ({
  EvidenceCapture: () => null,
}));
jest.mock("@/components/HandoffReminderCard", () => ({
  HandoffReminderCard: ({ onReminded }: { onReminded: (value: boolean) => void }) => {
    jest.requireActual<typeof import("react")>("react").useEffect(() => onReminded(true), [onReminded]);
    return null;
  },
}));

// eslint-disable-next-line import/first
import DeliveryProofScreen from "@/app/trip/delivery";
// eslint-disable-next-line import/first
import { OFFER_DURING_TRIP_LINE, ShellOffer } from "@/components/ShellOffer";
// eslint-disable-next-line import/first
import { DECLINED_LINE, resetOfferAnswersForTests } from "@/lib/offerActions";
// eslint-disable-next-line import/first
import { forgetOfferRead } from "@/lib/offerRead";
// eslint-disable-next-line import/first
import { useActiveTrip } from "@/store/activeTrip";
// eslint-disable-next-line import/first
import { resetLiveOfferForTests, useLiveOffer } from "@/store/liveOffer";
// eslint-disable-next-line import/first
import { resetRiderOnlineForTests } from "@/store/riderOnline";
// eslint-disable-next-line import/first
import { useSession } from "@/store/session";

const api = jest.requireMock("@/lib/api") as Record<string, jest.Mock>;
const rider = { id: "user_rider", email: "rider@example.test", name: "Carlo", role: "rider" as const, verificationStatus: "approved" as const };

const atDoor = {
  id: "ord_1",
  clientId: "user_client",
  supplierId: "user_supplier",
  riderId: rider.id,
  state: "out_for_delivery",
  fulfillmentMode: "delivery",
  title: "Tarpaulin 3×6 ft",
  quantity: 12,
  address: "Bajada, Davao City",
  zone: "davao_central",
  deliveryFeeMinor: 6_000,
  payments: { final_online: { status: "confirmed", amountMinor: 15_000 } },
  pickup: { lat: 7.06, lng: 125.6, label: "Matina" },
  dropoff: { lat: 7.07, lng: 125.61, label: "Bajada" },
  pickupChecklist: null,
  timeline: [],
} as unknown as Order;

/** A reservation for a different order, made while the rider holds ord_1. */
function secondOffer(): Order {
  const now = Date.now();
  return {
    id: "ord_2",
    state: "ready_for_dispatch",
    riderId: null,
    title: "Shop signage",
    quantity: 1,
    address: "Lanang, Davao City",
    deliveryFeeMinor: 12_000,
    riderPayoutMinor: 9_600,
    fulfillmentMode: "delivery",
    createdAt: new Date(now).toISOString(),
    updatedAt: new Date(now).toISOString(),
    timeline: [],
    dispatchOffer: {
      id: "dof_2",
      status: "offered",
      riderId: rider.id,
      offeredAt: new Date(now).toISOString(),
      timeoutSeconds: 30,
      expiresAt: new Date(now + 25_000).toISOString(),
    },
  } as unknown as Order;
}

const mockedAppState = AppState.currentState;
afterEach(() => {
  Object.defineProperty(AppState, "currentState", { value: mockedAppState, configurable: true });
});

beforeEach(async () => {
  jest.clearAllMocks();
  Object.defineProperty(AppState, "currentState", { value: "active", configurable: true });
  await AsyncStorage.clear();
  forgetOfferRead();
  resetLiveOfferForTests();
  resetOfferAnswersForTests();
  // The online switch is off: on a job, offers are read whatever it says.
  resetRiderOnlineForTests();
  useSession.setState({ user: rider, loading: false, error: null } as never);
  useActiveTrip.setState({ order: atDoor } as never);
  api.health.mockResolvedValue({});
  api.getOrder.mockResolvedValue(atDoor);
  api.getHandover.mockResolvedValue({ otpRequired: true });
  api.listDispatchOffers.mockResolvedValue({ offers: [secondOffer()], serverTime: new Date().toISOString() });
  api.declineOffer.mockResolvedValue(undefined);
});

async function openDeliveryWithShell() {
  await render(
    <>
      <DeliveryProofScreen />
      <ShellOffer />
    </>,
  );
  await screen.findByLabelText("Client's six-digit handover code");
}

it("shows a second offer on the delivery proof screen without touching the trip or the code being typed", async () => {
  await openDeliveryWithShell();
  fireEvent.changeText(screen.getByLabelText("Client's six-digit handover code"), "0123");

  expect(await screen.findByTestId("shell-offer-trip")).toBeTruthy();
  expect(screen.getByText(OFFER_DURING_TRIP_LINE)).toBeTruthy();
  // Seen and declinable; there is no way to accept it over the drop.
  expect(screen.queryByText("Accept")).toBeNull();
  expect(screen.queryByTestId("shell-offer")).toBeNull();
  // It holds the sheets like any offer on screen.
  expect(useLiveOffer.getState().shellShownId).toBe("ord_2");

  await act(async () => fireEvent.press(screen.getByText("Decline")));
  expect(api.declineOffer).toHaveBeenCalledWith("ord_2", "dof_2");
  expect(api.acceptOffer).not.toHaveBeenCalled();
  expect(await screen.findByText(DECLINED_LINE)).toBeTruthy();

  // The drop in progress is exactly as it was.
  expect(useActiveTrip.getState().order?.id).toBe("ord_1");
  expect(screen.getByLabelText("Client's six-digit handover code").props.value).toBe("0123");
  for (const move of Object.values(mockRouter)) expect(move).not.toHaveBeenCalled();
});

it("a declined offer does not come back from a later read that still lists it", async () => {
  await openDeliveryWithShell();
  await screen.findByTestId("shell-offer-trip");
  await act(async () => fireEvent.press(screen.getByText("Decline")));
  await screen.findByText(DECLINED_LINE);
  // The server is slow to drop it from the pool.
  const { invalidate } = jest.requireActual<typeof import("@/lib/live")>("@/lib/live");
  await act(async () => invalidate("dispatch"));
  expect(screen.queryByTestId("shell-offer-trip")).toBeNull();
  expect(api.declineOffer).toHaveBeenCalledTimes(1);
});

describe("before the root trip read has answered (review of gridgo-rider#250)", () => {
  it.each([
    ["cold launch onto the proof screen", { order: null, loaded: false, loading: true, reconciling: true, reconciledRiderId: null }],
    ["return to the proof screen, trip being re-read", { order: null, loaded: true, loading: false, reconciling: true, reconciledRiderId: null }],
  ])("%s: decline only, and the trip, the code and the route are untouched", async (_name, tripState) => {
    // The proof screen loads its own order; the root trip read never answers here.
    useActiveTrip.setState(tripState as never);
    await openDeliveryWithShell();
    fireEvent.changeText(screen.getByLabelText("Client's six-digit handover code"), "0123");

    expect(await screen.findByTestId("shell-offer-trip")).toBeTruthy();
    expect(screen.queryByText("Accept")).toBeNull();
    expect(screen.queryByTestId("offer-sheet")).toBeNull();

    await act(async () => fireEvent.press(screen.getByText("Decline")));
    expect(api.declineOffer).toHaveBeenCalledWith("ord_2", "dof_2");
    expect(api.acceptOffer).not.toHaveBeenCalled();
    expect(useActiveTrip.getState().order?.id ?? null).not.toBe("ord_2");
    expect(screen.getByLabelText("Client's six-digit handover code").props.value).toBe("0123");
    for (const move of Object.values(mockRouter)) expect(move).not.toHaveBeenCalled();
  });
});
