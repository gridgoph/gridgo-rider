import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { useState } from "react";
import { AppState } from "react-native";

import { ShellOffer } from "@/components/ShellOffer";
import { TripActionNotice } from "@/components/TripActionNotice";
import { DesignPreview } from "@/hooks/useDesignPreview";
import type { Order } from "@/lib/api";
import { invalidate } from "@/lib/live";
import { resetOfferAnswersForTests } from "@/lib/offerActions";
import { forgetOfferRead } from "@/lib/offerRead";
import { useActiveTrip } from "@/store/activeTrip";
import { resetLiveOfferForTests, setShellShownOffer } from "@/store/liveOffer";
import { resetRiderOnlineForTests } from "@/store/riderOnline";
import { useSession } from "@/store/session";
import { emptyTripLocation, useTripLocation } from "@/store/tripLocation";
import { resetTripActionsForTests, useTripActions } from "@/store/tripActions";

/*
  Set off and Already packed are native sheets: an offer's banner was under
  them while its clock ran (review of gridgo-rider#250 and #254). A sheet now
  steps aside for any offer on screen or on its way, at once, even with its
  request on the way; the request belongs to the job, so it is sent once and
  its failure reaches the trip screen.
*/

/** The navigator below the sheet: a targeted pop removes only the sheet. */
const mockNavigation = {
  getState: jest.fn(() => ({ key: "stack", routes: [{ key: "trip" }, { key: "sheet" }] })),
  dispatch: jest.fn(),
};
jest.mock("expo-router", () => ({
  router: { navigate: jest.fn(), dismissTo: jest.fn(), push: jest.fn(), back: jest.fn() },
  useSegments: () => ["trip", "start"],
  useLocalSearchParams: () => ({ orderId: "ord_trip" }),
  useNavigation: () => mockNavigation,
  useRoute: () => ({ key: "sheet" }),
}));
jest.mock("react-native-safe-area-context", () => ({
  ...jest.requireActual("react-native-safe-area-context"),
  useSafeAreaInsets: () => ({ top: 47, right: 0, bottom: 34, left: 0 }),
}));
jest.mock("@/hooks/useRoute", () => ({ useRoute: () => ({ route: null }) }));

const mockTrip: { order: Order | null } = { order: null };
jest.mock("@/hooks/useTripOrder", () => ({
  useTripOrder: () => ({ order: mockTrip.order, loading: false, error: null }),
}));

jest.mock("@/lib/api", () => ({
  ...jest.requireActual("@/lib/api"),
  transitionOrder: jest.fn(),
  markArrivedPacked: jest.fn(),
  listDispatchOffers: jest.fn(),
  declineOffer: jest.fn(),
  acceptOffer: jest.fn(),
}));

// eslint-disable-next-line import/first
import ArrivedPackedSheet from "@/app/trip/arrived-packed";
// eslint-disable-next-line import/first
import StartDeliverySheet from "@/app/trip/start";

const api = jest.requireMock("@/lib/api") as Record<string, jest.Mock>;
const rider = { id: "user_rider", email: "rider@example.test", name: "Carlo", role: "rider" as const, verificationStatus: "approved" as const };

const atShop = {
  id: "ord_trip",
  riderId: rider.id,
  state: "picked_up",
  supplierContact: { shopName: "PrintRight Davao" },
  dropoff: { lat: 7.07, lng: 125.61, label: "Bajada" },
  address: "Bajada, Davao City",
} as unknown as Order;

const POP = { type: "POP", payload: { count: 1 }, source: "sheet", target: "stack" };

function liveOffer(expiresInMs: number): Order {
  const now = Date.now();
  return {
    id: "ord_offer",
    state: "ready_for_dispatch",
    riderId: null,
    title: "Storefront tarpaulin",
    deliveryFeeMinor: 12000,
    riderPayoutMinor: 9600,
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

/** A request the test answers when it chooses. */
function held<T>() {
  let resolve: (value: T) => void = () => undefined;
  let reject: (error: unknown) => void = () => undefined;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

const setOff = () => screen.getByText("Yes, I am leaving now");

beforeEach(async () => {
  jest.clearAllMocks();
  Object.defineProperty(AppState, "currentState", { value: "active", configurable: true });
  await AsyncStorage.clear();
  forgetOfferRead();
  resetLiveOfferForTests();
  resetOfferAnswersForTests();
  resetRiderOnlineForTests();
  resetTripActionsForTests();
  mockTrip.order = atShop;
  useSession.setState({ user: rider, loading: false, error: null } as never);
  useActiveTrip.setState({
    order: atShop,
    loaded: true,
    loading: false,
    reconciling: false,
    acceptingOffer: false,
    error: null,
    reconciledRiderId: rider.id,
  } as never);
  api.listDispatchOffers.mockResolvedValue({ offers: [], serverTime: new Date().toISOString() });
});

it("confirms departure for the counter without promising client tracking on a hub trip", async () => {
  mockTrip.order = { ...atShop, fulfillmentMode: "pickup" };
  await render(<StartDeliverySheet />);
  expect(screen.getByText("Set off for GRIDGO Office?")).toBeTruthy();
  expect(screen.getByText(/client will collect it there/)).toBeTruthy();
  expect(screen.getByText(/GRIDGO receives your location until drop-off/)).toBeTruthy();
  expect(screen.queryByText(/sharing your position with the client|Bajada/)).toBeNull();
  expect(setOff()).toBeTruthy();
});

it.each([
  ["on", { permission: "granted" as const, coords: { lat: 7.07, lng: 125.61 }, fixAtMs: Date.now(), accuracy: 8 }],
  ["denied", { permission: "denied" as const, coords: null, fixAtMs: null }],
  ["on with no fix yet", { permission: "granted" as const, coords: null, fixAtMs: null }],
])("tells a trial rider who may see them, never that the client does, with location %s", async (_, location) => {
  useTripLocation.setState({ ...emptyTripLocation, ...location });
  await render(<DesignPreview.Provider value><StartDeliverySheet /></DesignPreview.Provider>);
  expect(screen.getByText("Set off for the client?")).toBeTruthy();
  expect(screen.getByText(/tells the client you are on the way to Bajada.*The client may already see your location/)).toBeTruthy();
  expect(screen.queryByText(/can already see|sees you/)).toBeNull();
  expect(screen.getByText(/Sharing stops the moment the delivery is closed/)).toBeTruthy();
  expect(screen.queryByText(/starts sharing/)).toBeNull();
});

it("tells a trial rider the whole group may see them, and leaves ordinary and office wording alone", async () => {
  const group = { ...atShop, groupOrder: { id: "grp_1", memberCount: 5, hostName: "Host" } };
  mockTrip.order = group;
  const view = await render(<DesignPreview.Provider value><StartDeliverySheet /></DesignPreview.Provider>);
  expect(screen.getByText("GRIDGO tells the whole group you are on the way to Bajada. They may already see your location.")).toBeTruthy();
  await view.unmount();
  const ordinary = await render(<StartDeliverySheet />);
  expect(screen.getByText(/GRIDGO starts sharing your position with the client/)).toBeTruthy();
  await ordinary.unmount();
  mockTrip.order = { ...group, fulfillmentMode: "pickup" };
  await render(<DesignPreview.Provider value><StartDeliverySheet /></DesignPreview.Provider>);
  expect(screen.queryByText(/whole group|see your/)).toBeNull();
});

it("keeps the ordinary departure wording, and the office wording in the trial", async () => {
  const view = await render(<StartDeliverySheet />);
  expect(screen.getByText(/GRIDGO starts sharing your position with the client/)).toBeTruthy();
  await view.unmount();
  mockTrip.order = { ...atShop, fulfillmentMode: "pickup" };
  await render(<DesignPreview.Provider value><StartDeliverySheet /></DesignPreview.Provider>);
  expect(screen.getByText(/client will collect it there/)).toBeTruthy();
  expect(screen.queryByText(/see your (position|location)/)).toBeNull();
});

it("steps aside at once for an offer already showing as it opens", async () => {
  setShellShownOffer("ord_offer");
  await render(<StartDeliverySheet />);
  expect(mockNavigation.dispatch).toHaveBeenCalledWith(POP);
});

it("steps aside for an offer arriving while its own request is on the way", async () => {
  const request = held<Order>();
  api.transitionOrder.mockReturnValue(request.promise);
  await render(<StartDeliverySheet />);
  await fireEvent.press(setOff());

  await act(async () => setShellShownOffer("ord_offer"));
  expect(mockNavigation.dispatch).toHaveBeenCalledTimes(1);

  // The answer still moves the trip on, and closes nothing else.
  await act(async () => request.resolve({ ...atShop, state: "out_for_delivery" } as Order));
  expect(useActiveTrip.getState().order?.state).toBe("out_for_delivery");
  expect(mockNavigation.dispatch).toHaveBeenCalledTimes(1);
});

it("sends Set off once when the sheet is dragged away and confirmed again while pending", async () => {
  const request = held<Order>();
  api.transitionOrder.mockReturnValue(request.promise);
  const first = await render(<StartDeliverySheet />);
  await fireEvent.press(setOff());
  await first.unmount();

  await render(<StartDeliverySheet />);
  // The reopened sheet knows the step is recording, and a second press sends nothing.
  expect(screen.getByText("Recording…")).toBeTruthy();
  await fireEvent.press(screen.getByText("Recording…"));
  expect(api.transitionOrder).toHaveBeenCalledTimes(1);

  // Once it goes through, the reopened sheet closes: the step is done.
  await act(async () => request.resolve({ ...atShop, state: "out_for_delivery" } as Order));
  expect(api.transitionOrder).toHaveBeenCalledTimes(1);
  expect(mockNavigation.dispatch).toHaveBeenCalledWith(POP);
});

it("shows a failure on the trip screen when the sheet had stepped aside for an offer", async () => {
  const request = held<Order>();
  api.transitionOrder.mockReturnValue(request.promise);
  const sheet = await render(<StartDeliverySheet />);
  await fireEvent.press(setOff());
  await act(async () => setShellShownOffer("ord_offer"));
  await sheet.unmount();

  await act(async () => request.reject(new Error("Network request failed")));

  const retry = jest.fn();
  await render(<TripActionNotice orderId="ord_trip" step="start" onRetry={retry} />);
  expect(screen.getByText("Trip not started")).toBeTruthy();
  expect(screen.getByText("Network request failed")).toBeTruthy();
  await fireEvent.press(screen.getByText("Try again"));
  expect(retry).toHaveBeenCalledTimes(1);
});

/** The trip screen: its notice, and the sheet its Try again opens. */
function TripScreen({ step }: { step: "start" | "arrived_packed" }) {
  const [open, setOpen] = useState(false);
  const Sheet = step === "start" ? StartDeliverySheet : ArrivedPackedSheet;
  return (
    <>
      <TripActionNotice orderId="ord_trip" step={step} onRetry={() => setOpen(true)} />
      {open ? <Sheet /> : null}
    </>
  );
}

it.each([
  ["Set off", "start", "Trip not started", "transitionOrder"],
  ["Already packed", "arrived_packed", "Already packed: not recorded", "markArrivedPacked"],
] as const)(
  "%s: a failure survives Try again while an offer banner is up, until a retry is actually sent",
  async (_name, step, title, call) => {
    api[call].mockRejectedValueOnce(new Error("Network request failed"));
    const sheet = await render(step === "start" ? <StartDeliverySheet /> : <ArrivedPackedSheet />);
    await fireEvent.press(screen.getByText(step === "start" ? "Yes, I am leaving now" : "Yes, it was packed"));
    await sheet.unmount();
    expect(api[call]).toHaveBeenCalledTimes(1);

    // An offer banner is live; the reopened sheet steps aside at once.
    setShellShownOffer("ord_offer");
    await render(<TripScreen step={step} />);
    await fireEvent.press(screen.getByText("Try again"));
    expect(mockNavigation.dispatch).toHaveBeenCalledWith(POP);
    expect(api[call]).toHaveBeenCalledTimes(1);
    // Nothing was sent again, so the failure and its Try again are still there.
    // (The mocked pop leaves the sheet mounted; Set off's sheet repeats the title.)
    expect(screen.getAllByText(title).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Try again").length).toBeGreaterThan(0);

    // With the offer gone, the retry is sent: only then does the failure go.
    await act(async () => setShellShownOffer(null));
    api[call].mockResolvedValueOnce({ ...atShop, state: "out_for_delivery" } as Order);
    await fireEvent.press(screen.getByText(step === "start" ? "Yes, I am leaving now" : "Yes, it was packed"));
    expect(api[call]).toHaveBeenCalledTimes(2);
    expect(screen.queryByText(title)).toBeNull();
    expect(useTripActions.getState().actions).toEqual({});
  },
);

it("keeps Already packed to one request across a dismissal, the same way", async () => {
  const request = held<Order>();
  api.markArrivedPacked.mockReturnValue(request.promise);
  const first = await render(<ArrivedPackedSheet />);
  await fireEvent.press(screen.getByText("Yes, it was packed"));
  await first.unmount();
  await render(<ArrivedPackedSheet />);
  await fireEvent.press(screen.getByText("Recording…"));
  expect(api.markArrivedPacked).toHaveBeenCalledTimes(1);
  await act(async () => request.resolve({ ...atShop, state: "rider_assigned" } as Order));
});

it("keeps an offer with two seconds left visible and declinable while Set off is recording", async () => {
  const request = held<Order>();
  api.transitionOrder.mockReturnValue(request.promise);
  api.declineOffer.mockResolvedValue({});
  await render(
    <>
      <StartDeliverySheet />
      <ShellOffer />
    </>,
  );
  await act(async () => {
    await Promise.resolve();
  });
  await fireEvent.press(setOff());

  api.listDispatchOffers.mockResolvedValue({ offers: [liveOffer(2_000)], serverTime: new Date().toISOString() });
  await act(async () => invalidate("dispatch"));

  // The banner and its Decline are up straight away, and the sheet has gone.
  expect(await screen.findByTestId("shell-offer-trip")).toBeTruthy();
  expect(mockNavigation.dispatch).toHaveBeenCalledWith(POP);
  await fireEvent.press(screen.getByText("Decline"));
  expect(api.declineOffer).toHaveBeenCalledTimes(1);

  await act(async () => request.resolve({ ...atShop, state: "out_for_delivery" } as Order));
});
