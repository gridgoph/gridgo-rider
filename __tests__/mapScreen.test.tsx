import { redelivery } from "@/test/redelivery";
import { useArrivalAlert } from "@/hooks/useArrivalAlert";
import { resetArrivalMemory } from "@/lib/arrival";
import { GRIDGO_OFFICE } from "@/lib/gridgoOffice";
import { DesignPreview, riderPreview } from "@/hooks/useDesignPreview";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react-native";
import { AppState, Platform } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import type { ReactElement } from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { MapStatusStrip } from "@/components/MapStatusStrip";
import MapScreen from "@/app/(tabs)/map";
import { useCashNoShow } from "@/store/cashNoShow";
import CashNoShowScreen from "@/app/trip/no-show";
import ApprovedScreen from "@/app/apply/approved";
import type { Order } from "@/lib/api";
import type { RiderApplication } from "@/lib/riderOnboarding";
import { useActiveTrip } from "@/store/activeTrip";
import { useRiderApply } from "@/store/riderApply";
import { resetRiderOnlineForTests, setRiderOnline } from "@/store/riderOnline";
import { useSession } from "@/store/session";
import { resetTripActionsForTests, runTripAction } from "@/store/tripActions";
import { useTripArrivals } from "@/store/tripArrivals";
import { emptyTripLocation, useTripLocation } from "@/store/tripLocation";
import { useOfferOpening } from "@/store/offerOpening";
import { forgetOfferRead, readDispatchOffers } from "@/lib/offerRead";
import { attentionSummary } from "@/lib/attention";
import { invalidate } from "@/lib/live";
import { declineDispatchOffer } from "@/lib/offerActions";
import { COVERED_OFFER_COPY, resetLiveOfferForTests, useLiveOffer } from "@/store/liveOffer";

let mockFocused = true;
let mockParams: Record<string, string | undefined> = {};
jest.mock("expo-router", () => ({
  useLocalSearchParams: () => mockParams,
  router: { push: jest.fn(), replace: jest.fn(), dismissTo: jest.fn() },
  useRouter: () => jest.requireMock("expo-router").router,
  useFocusEffect: (callback: () => void) => {
    const { useEffect } = jest.requireActual<typeof import("react")>("react");
    const focused = mockFocused;
    useEffect(() => {
      if (focused) return callback();
    }, [callback, focused]);
  },
}));

jest.mock("@/lib/api", () => ({
  ...jest.requireActual("@/lib/api"),
  me: jest.fn(),
  listDispatchOffers: jest.fn(),
  listOrders: jest.fn(),
  listRiderPickupShops: jest.fn(),
  acceptOffer: jest.fn(),
  declineOffer: jest.fn(),
  recordShopMilestone: jest.fn(),
  recordArrival: jest.fn(),
  getOperatingStatus: jest.fn(),
  getActiveOrder: jest.fn(),
  getOrderCash: jest.fn(),
  getOrder: jest.fn(),
  reportCashNoShow: jest.fn(),
  getRiderApplication: jest.fn(),
  getRiderCommissionFree: jest.fn(),
}));

jest.mock("@/components/CashPhotoField", () => ({ CashPhotoField: () => null }));
const mockClearPhoto = jest.fn();
jest.mock("@/hooks/useCashPhoto", () => ({
  useCashPhoto: () => ({ phase: "stored", fileId: "fil_wait", forget: jest.fn(), clear: mockClearPhoto }),
}));

jest.mock("@/components/BrowseMap", () => {
  const { Pressable, Text, View } = jest.requireActual<typeof import("react-native")>("react-native");
  return {
    BrowseMap: ({
      places,
      onSelectPlace,
      onGroup,
      fanInsetBottom,
      safeBottom,
      stops,
    }: {
      places: { id: string; badge?: number }[];
      stops?: { pickupId?: string | null; pickupKind: string; dropoffKind: string } | null;
      onSelectPlace?: (id: string) => void;
      onGroup?: (ids: string[]) => void;
      fanInsetBottom?: number;
      safeBottom?: number;
    }) => (
      <View>
        <Pressable testID="browse-map" accessibilityLabel="City map" onPress={() => onSelectPlace?.("user_lovis_printshop")} />
        {/* The page asks for a list when a building's fan would not fit on screen. */}
        <Pressable testID="browse-map-group" onPress={() => onGroup?.(["user_lovis_printshop", "user_same_building"])} />
        <Text testID="map-bottom">{String(safeBottom)}</Text>
        <Text testID="map-fan-foot">{String(fanInsetBottom ?? "")}</Text>
        <Text testID="offer-pins">{stops ? `${stops.pickupKind} to ${stops.dropoffKind}` : ""}</Text>
        <Text testID="map-pickup-shop">{String(stops?.pickupId ?? "")}</Text>
        <Text testID="map-pins">{places.map(place => place.id).join(",")}</Text>
        <Text testID="map-badges">
          {places
            .filter((place) => place.badge)
            .map((place) => `${place.id}:${place.badge}`)
            .join(",")}
        </Text>
      </View>
    ),
  };
});
let mockTripMapProps: Record<string, unknown> = {};
jest.mock("@/components/TripMap", () => ({
  TripMap: (props: Record<string, unknown>) => {
    mockTripMapProps = props;
    return null;
  },
}));
jest.mock("@/components/ChatButton", () => ({ ChatButton: () => null }));
jest.mock("@/components/AlertsButton", () => ({ AlertsButton: () => null }));
const mockRouteResult: { route: unknown } = { route: null };
jest.mock("@/hooks/useRoute", () => ({ useRoute: () => mockRouteResult }));
const mockHere = { coords: { lat: 7.07, lng: 125.61 }, accuracy: 12, fixAtMs: 1, heading: null, permission: "granted", error: null };
jest.mock("@/hooks/useRiderLocation", () => ({ useRiderLocation: () => mockHere }));
const mockHealth = { issues: [] };
jest.mock("@/hooks/useLocationHealth", () => ({ useLocationHealth: () => mockHealth }));
const mockUseAttention = jest.fn((locationIssues = 0) => attentionSummary({ location: locationIssues > 0 }));
jest.mock("@/hooks/useAttention", () => ({ useAttention: (n?: number) => mockUseAttention(n) }));
// Stable, like the real hook's callbacks: a fresh function each render would re-fire the focus effect forever.
const mockHours = { opensLine: null, refresh: async () => undefined, adopt: () => undefined };
jest.mock("@/hooks/useDispatchHours", () => ({ useDispatchHours: () => mockHours }));

/*
  The notification shade, as expo-notifications reports it. An FCM row drawn
  while the app was closed comes back with no data on Android, only its tag.
*/
const mockSchedule = jest.fn(async () => "arrival");
let mockPresented: unknown[] = [];
// A tray lookup the test answers itself, to act while it is out.
let mockTrayLookup: Promise<unknown[]> | null = null;
const mockDismiss = jest.fn(async (_id: string) => undefined);
jest.mock("@/lib/expoNotifications", () => ({
  loadExpoNotifications: () => ({
    scheduleNotificationAsync: mockSchedule,
    getPresentedNotificationsAsync: async () => mockTrayLookup ?? mockPresented,
    dismissNotificationAsync: (id: string) => mockDismiss(id),
  }),
}));

const mockAskConfirm = jest.fn();
jest.mock("@/store/sheets", () => ({
  ...jest.requireActual("@/store/sheets"),
  askConfirm: (...args: unknown[]) => mockAskConfirm(...args),
}));

const mockRefreshTrip = jest.fn(async () => undefined);
const api = jest.requireMock("@/lib/api") as Record<string, jest.Mock>;
const router = (jest.requireMock("expo-router") as { router: { push: jest.Mock } }).router;

const rider = { id: "user_rider", email: "rider@example.test", name: "Carlo", role: "rider" as const, verificationStatus: "approved" as const };
const SERVER_NOW = "2026-11-18T03:00:00.000Z";

const waitingStarter: RiderApplication = {
  approvalCase: { id: "case_1", status: "pending", version: 1, submittedAt: SERVER_NOW },
  onboardingIncomplete: false,
  documents: [],
  riderVerification: null,
  documentStatus: "waiting_for_review",
  starter: {
    active: true,
    startedAt: SERVER_NOW,
    jobsUsed: 0,
    jobsLimit: 5,
    jobsRemaining: 5,
    maxOrderTotalMinor: 150_000,
    missing: [],
  },
  missingDocuments: [],
  riderPayoutAccount: null,
  capabilities: { receiveDispatchOffers: true, acceptAssignments: true, startTracking: true },
};

function order(partial: Partial<Order> & Pick<Order, "id" | "state">): Order {
  return {
    clientId: "user_client",
    supplierId: "user_lovis_printshop",
    riderId: null,
    productId: "prod_flyer",
    title: "Storefront tarpaulin",
    quantity: 1,
    size: "A5",
    material: "matte",
    deadline: null,
    address: "Matina Crossing, Davao City",
    zone: "davao_south",
    subtotalMinor: 77000,
    deliveryFeeMinor: 12000,
    riderPayoutMinor: 9600,
    deliveryDistanceMeters: 2400,
    totalMinor: 89000,
    downpaymentMinor: 61500,
    balanceMinor: 27500,
    paymentMethod: "qr_manual",
    paymentStatus: "authorized",
    promisedDate: null,
    artworkName: null,
    fulfillmentMode: "delivery",
    createdAt: "2026-11-18T00:00:00.000Z",
    updatedAt: "2026-11-18T00:00:00.000Z",
    timeline: [],
    ...partial,
  } as Order;
}

const offered = order({
  id: "ord_offer",
  state: "ready_for_dispatch",
  dispatchOffer: {
    id: "dof_1",
    status: "offered",
    riderId: rider.id,
    offeredAt: "2026-11-18T02:59:50.000Z",
    timeoutSeconds: 30,
    expiresAt: "2026-11-18T03:00:20.000Z",
  },
  cargoSummary: {
    lines: [{ lineItemId: "line_1", description: "Tarpaulin 3×6 ft", quantity: 2 }],
    totalQuantity: 2,
  },
  travelEstimate: { distanceMeters: 2400, durationSeconds: null, source: "stored_delivery_distance" },
});

function renderMap(ui: ReactElement) {
  return render(ui, {
    wrapper: ({ children }) => (
      <SafeAreaProvider
        initialMetrics={{
          frame: { x: 0, y: 0, width: 390, height: 844 },
          insets: { top: 47, left: 0, right: 0, bottom: 34 },
        }}
      >
        {children}
      </SafeAreaProvider>
    ),
  });
}

beforeEach(async () => {
  jest.clearAllMocks();
  // Answered offers are remembered for the session; each test is a new one.
  resetLiveOfferForTests();
  // The online choice persists; a test that went online must not leak into the next.
  await AsyncStorage.clear();
  jest.useFakeTimers({ now: new Date(SERVER_NOW) });
  mockFocused = true;
  mockParams = {};
  // A read held for a late joiner must not carry into the next test.
  forgetOfferRead();
  useOfferOpening.getState().clear();
  mockTripMapProps = {};
  mockPresented = [];
  mockTrayLookup = null;
  mockRouteResult.route = null;
  useTripLocation.setState({ ...emptyTripLocation, sharing: false, sharingError: null });
  resetRiderOnlineForTests();
  useRiderApply.getState().reset();
  useRiderApply.setState({ awaitingApproval: {} });
  resetTripActionsForTests();
  useTripArrivals.setState({ byOrder: {} });
  useSession.setState({ user: rider, loading: false, error: null, authSource: "clerk" } as never);
  // The trip read has answered for this rider and found no job (Accept needs that).
  useActiveTrip.setState({ order: null, loaded: true, loading: false, reconciling: false, acceptingOffer: false, error: null, reconciledRiderId: rider.id, refresh: mockRefreshTrip } as never);
  api.listDispatchOffers.mockResolvedValue({ offers: [offered], serverTime: SERVER_NOW });
  api.listOrders.mockResolvedValue([]);
  api.getRiderApplication.mockResolvedValue(null);
  api.getRiderCommissionFree.mockResolvedValue(null);
  api.listRiderPickupShops.mockResolvedValue([
    {
      supplierId: "user_lovis_printshop",
      shopName: "Lovis Printshop",
      shop: { lat: 7.0867, lng: 125.6161, label: "Iñigo, Corner Cervantes St, Poblacion, Davao City" },
      categories: [],
      itemCount: 8,
    },
  ]);
});

afterEach(() => jest.useRealTimers());

describe("the map home", () => {
  it.each([
    { width: 320, fontScale: 1, minor: 0, inline: true },
    { width: 360, fontScale: 1, minor: 1234567, inline: false },
    { width: 360, fontScale: 1.1, minor: 1234567, inline: false },
    { width: 360, fontScale: 1.15, minor: 1234567, inline: false },
    { width: 480, fontScale: 1, minor: 1234567, inline: true },
  ])("fits $minor centavos at $width dp and $fontScale×", async ({ width, fontScale, minor, inline }) => {
    const dimensions = jest.spyOn(jest.requireActual("react-native"), "useWindowDimensions")
      .mockReturnValue({ width, height: 800, scale: 2, fontScale });
    try {
      await render(<MapStatusStrip online status="online" todayMinor={minor} />);
      const earnings = screen.getByTestId("map-today");
      expect(earnings.parent === screen.getByTestId("map-status").parent).toBe(inline);
      if (minor) expect(within(earnings).getByText("₱12,345.67")).toBeTruthy();
    } finally {
      dimensions.mockRestore();
    }
  });

  it.each([
    { fontScale: 1, hasOffer: true },
    { fontScale: 2, hasOffer: true },
    { fontScale: 2, hasOffer: false },
  ])("lays out online earnings at $fontScale× (offer present: $hasOffer)", async ({ fontScale, hasOffer }) => {
    const dimensions = jest.spyOn(jest.requireActual("react-native"), "useWindowDimensions")
      .mockReturnValue({ width: 360, height: 800, scale: 2, fontScale });
    try {
      setRiderOnline(rider.id, true);
      if (!hasOffer) api.listDispatchOffers.mockResolvedValue({ offers: [], serverTime: SERVER_NOW });
      await renderMap(<MapScreen />);
      const earnings = await screen.findByTestId("map-today");
      if (hasOffer) await screen.findByTestId("offer-sheet");
      else expect(screen.queryByTestId("offer-sheet")).toBeNull();
      expect(earnings.props.accessibilityLabel).toBe("Earned today: 0.00 pesos");
      expect(earnings.parent === screen.getByTestId("map-status").parent).toBe(fontScale === 1);
    } finally {
      dimensions.mockRestore();
    }
  });

  it("starts offline, with the switch in the bottom panel and the map behind it", async () => {
    await renderMap(<MapScreen />);
    await waitFor(() => expect(screen.getByText("You're offline")).toBeTruthy());
    expect(screen.getByLabelText("City map")).toBeTruthy();
    expect(screen.getByLabelText("Center the map on you")).toBeTruthy();
    expect(screen.getByTestId("map-today")).toBeTruthy();
    // An offer is waiting, but nobody is shown it until they go online.
    expect(screen.queryByTestId("offer-sheet")).toBeNull();
  });

  it("opens a shop from its pin, and closes it", async () => {
    await renderMap(<MapScreen />);
    await waitFor(() => expect(api.listRiderPickupShops).toHaveBeenCalled());
    await act(async () => fireEvent.press(screen.getByTestId("browse-map")));
    expect(screen.getByText("Lovis Printshop")).toBeTruthy();
    await act(async () => fireEvent.press(screen.getByLabelText("Close shop details")));
    expect(screen.queryByText("Lovis Printshop")).toBeNull();
  });

  it("lists a building's shops when its fan would not fit, and a row opens that shop as its pin does", async () => {
    api.listRiderPickupShops.mockResolvedValue([
      {
        supplierId: "user_lovis_printshop",
        shopName: "Lovis Printshop",
        shop: { lat: 7.06555, lng: 125.59595, label: "UM Matina, Davao City" },
        categories: [],
        itemCount: 8,
      },
      {
        supplierId: "user_same_building",
        shopName: "Second Floor Prints",
        shop: { lat: 7.06555, lng: 125.59595, label: "UM Matina, 2F, Davao City" },
        categories: [],
        itemCount: 3,
      },
    ]);
    await renderMap(<MapScreen />);
    await waitFor(() => expect(screen.getByTestId("map-pins").props.children).toContain("user_same_building"));
    await act(async () => fireEvent.press(screen.getByTestId("browse-map-group")));
    expect(await screen.findByText("2 shops here")).toBeTruthy();
    expect(screen.getByLabelText("Lovis Printshop, UM Matina, Davao City")).toBeTruthy();
    await act(async () => fireEvent.press(screen.getByLabelText("Second Floor Prints, UM Matina, 2F, Davao City")));
    // Exactly what its pin does: the shop's card, and the list is gone.
    expect(screen.queryByTestId("place-group-list")).toBeNull();
    expect(screen.getByTestId("map-place-card")).toBeTruthy();
    expect(screen.getByText("Second Floor Prints")).toBeTruthy();
    // Close puts the map back as it was.
    await act(async () => fireEvent.press(screen.getByTestId("browse-map-group")));
    await act(async () => fireEvent.press(screen.getByLabelText("Close the list of shops here")));
    expect(screen.queryByTestId("place-group-list")).toBeNull();
  });

  it("tells the map how deep everything over its foot is, so a fan opens above it", async () => {
    await renderMap(<MapScreen />);
    await waitFor(() => expect(api.listRiderPickupShops).toHaveBeenCalled());
    await act(async () =>
      fireEvent(screen.getByTestId("map-foot"), "layout", { nativeEvent: { layout: { x: 0, y: 500, width: 390, height: 344.4 } } }),
    );
    expect(screen.getByTestId("map-fan-foot").props.children).toBe("344");
  });

  it("picks up an approval while open, removes a closed shop, and reloads after reconnect", async () => {
    await renderMap(<MapScreen />);
    const pins = () => screen.getByTestId("map-pins").props.children;
    await waitFor(() => expect(pins()).toBe("gridgo-office,user_lovis_printshop"));
    api.listRiderPickupShops.mockResolvedValue([{
      supplierId: "new_shop", shopName: "New shop", shop: { lat: 7.08, lng: 125.61, label: "Obrero" },
    }]);
    await act(async () => invalidate("approvals"));
    await waitFor(() => expect(pins()).toBe("gridgo-office,new_shop"));
    api.listRiderPickupShops.mockResolvedValue([]);
    await act(async () => invalidate("availability"));
    await waitFor(() => expect(pins()).toBe("gridgo-office"));
    api.listRiderPickupShops.mockClear();
    await act(async () => invalidate("*"));
    await waitFor(() => expect(api.listRiderPickupShops).toHaveBeenCalled());
  });

  it("coalesces focus and live reads and retains the last complete map on failure", async () => {
    const shop = { supplierId: "approved", shopName: "Approved shop", shop: { lat: 7.08, lng: 125.61, label: "Shop" } };
    let complete!: (shops: typeof shop[]) => void;
    api.listRiderPickupShops.mockImplementationOnce(() => new Promise(resolve => { complete = resolve; }))
      .mockRejectedValueOnce(new Error("Second page timed out"));
    await renderMap(<MapScreen />);
    await waitFor(() => expect(api.listRiderPickupShops).toHaveBeenCalledTimes(1));
    await act(async () => { invalidate("*"); invalidate("catalog"); invalidate("services"); jest.advanceTimersByTime(100); });
    expect(api.listRiderPickupShops).toHaveBeenCalledTimes(1);
    await act(async () => complete([shop]));
    await waitFor(() => expect(api.listRiderPickupShops).toHaveBeenCalledTimes(2));
    expect(screen.getByTestId("map-pins").props.children).toBe("gridgo-office,approved");
  });

  it("fetches the current pins when Map regains focus after a missed change", async () => {
    const { rerender } = await renderMap(<MapScreen />);
    await waitFor(() => expect(screen.getByTestId("map-pins").props.children).toContain("user_lovis_printshop"));
    mockFocused = false;
    await rerender(<MapScreen />);
    api.listRiderPickupShops.mockResolvedValue([]);
    mockFocused = true;
    await rerender(<MapScreen />);
    await waitFor(() => expect(screen.getByTestId("map-pins").props.children).toBe("gridgo-office"));
  });

  it("shows one offer once online: the rider's own pay, the countdown, distance and cargo", async () => {
    setRiderOnline(rider.id, true);
    await renderMap(<MapScreen />);
    await screen.findByTestId("offer-sheet");
    expect(screen.getByText("₱96.00")).toBeTruthy();
    expect(screen.getByText("0:20 left")).toBeTruthy();
    expect(screen.getByText(/2\.4 km/)).toBeTruthy();
    expect(screen.getByText("Tarpaulin 3×6 ft")).toBeTruthy();
    // The shop the offer leaves from carries a badge on the map.
    await waitFor(() => expect(screen.getByTestId("map-badges").props.children).toBe("user_lovis_printshop:1"));
    // The offer's pickup marker stands for that shop: the map keeps it out of every group.
    expect(screen.getByTestId("map-pickup-shop").props.children).toBe("user_lovis_printshop");
  });

  it("preview reserves a map above the cash controls and reports the entire foot including recenter", async () => {
    setRiderOnline(rider.id, true);
    api.listDispatchOffers.mockResolvedValue({
      offers: [{ ...offered, cash: { method: "cash", version: 1, status: "reserved", noShowWaitSeconds: 600 },
        cashAmounts: { shopMinor: 1000, collectMinor: 13000, gridgoMinor: 2400, riderMinor: 9600 } }],
      serverTime: SERVER_NOW,
    });
    await renderMap(<DesignPreview.Provider value><MapScreen /></DesignPreview.Provider>);
    const sheet = await screen.findByTestId("offer-sheet");
    const layout = (id: string, height: number) => fireEvent(screen.getByTestId(id), "layout", {
      nativeEvent: { layout: { x: 0, y: 0, width: 390, height } },
    });
    await layout("browse-map", 756);
    await layout("map-status", 72);
    await layout("map-foot", 540);
    expect(sheet).toHaveStyle({ maxHeight: 756 - 72 - 60 - 204 });
    expect(screen.getByTestId("map-bottom")).toHaveTextContent("540");
    expect(screen.getByRole("button", { name: "Accept" })).toBeDisabled();
    await layout("browse-map", 560);
    expect(sheet).toHaveStyle({ maxHeight: 320 });
    expect(screen.getByText("Confirm cash below ↓")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("cash-offer-have-cash"));
    expect(screen.queryByText("Confirm cash below ↓")).toBeNull();
    expect(screen.getByRole("button", { name: "Accept" })).toBeEnabled();
  });

  it("bounds a cash offer above the tabs and scrolls only its details below the countdown", async () => {
    setRiderOnline(rider.id, true);
    api.listDispatchOffers.mockResolvedValue({
      offers: [{
        ...offered,
        cash: { method: "cash", version: 1, status: "reserved", noShowWaitSeconds: 600 },
        cashAmounts: { shopMinor: 1000, collectMinor: 13000, gridgoMinor: 2400, riderMinor: 9600 },
      }],
      serverTime: SERVER_NOW,
    });
    await render(
      <SafeAreaProvider initialMetrics={{
        frame: { x: 0, y: 0, width: 360, height: 800 },
        insets: { top: 32, left: 0, right: 0, bottom: 24 },
      }}>
        <MapScreen />
      </SafeAreaProvider>,
    );
    const sheet = await screen.findByTestId("offer-sheet");
    // Map's own layout already excludes the 104 dp Android tab bar.
    const resize = (height: number) => fireEvent(screen.getByTestId("browse-map"), "layout", {
      nativeEvent: { layout: { x: 0, y: 0, width: 360, height } },
    });
    await resize(696);
    expect(sheet).toHaveStyle({ maxHeight: 696 - 32 - 60 });
    // The strip measures its own top padding, so don't subtract the inset twice.
    await fireEvent(screen.getByTestId("map-status"), "layout", {
      nativeEvent: { layout: { x: 0, y: 0, width: 360, height: 84 } },
    });
    await resize(600);
    expect(sheet).toHaveStyle({ maxHeight: 600 - 84 - 60 });

    const details = within(screen.getByTestId("offer-details"));
    expect(details.getByText("−₱10.00")).toBeTruthy();
    expect(details.getByText("Tarpaulin 3×6 ft")).toBeTruthy();
    expect(details.queryByText("0:20 left")).toBeNull();
    expect(screen.getByText("0:20 left")).toBeTruthy();
    expect(details.queryByText("Decline")).toBeNull();
    expect(details.queryByText("Accept")).toBeNull();
    expect(screen.getByText("Decline")).toBeEnabled();
    expect(screen.getByText("Accept")).toBeDisabled();
    await fireEvent.press(details.getByTestId("cash-offer-have-cash"));
    expect(screen.getByText("Accept")).toBeEnabled();
  });

  it("opens an offer tapped from a push even while offline", async () => {
    mockParams = { offer: "ord_offer" };
    await renderMap(<MapScreen />);
    expect(await screen.findByTestId("offer-sheet")).toBeTruthy();
  });

  describe("an offer that arrived while a sheet covered the map (gridgo-rider#248)", () => {
    beforeEach(() => resetLiveOfferForTests());

    it("tells the sheets an offer is on screen, and lets them go when it leaves", async () => {
      setRiderOnline(rider.id, true);
      await renderMap(<MapScreen />);
      await screen.findByTestId("offer-sheet");
      expect(useLiveOffer.getState().shownId).toBe("ord_offer");

      api.listDispatchOffers.mockResolvedValue({ offers: [], serverTime: SERVER_NOW });
      await act(async () => invalidate("dispatch"));
      await waitFor(() => expect(screen.queryByTestId("offer-sheet")).toBeNull());
      expect(useLiveOffer.getState().shownId).toBeNull();
    });

    it("shows the offer once the sheet has stepped aside, and settles the hand-over", async () => {
      setRiderOnline(rider.id, true);
      mockFocused = false;
      const { rerender } = await renderMap(<MapScreen />);
      // Found by the root watch while the map had no focus.
      useLiveOffer.setState({
        covered: { orderId: "ord_offer", expiresAt: "2026-11-18T03:00:20.000Z", readSentAt: Date.now(), holdMs: 20_000 },
      });
      mockFocused = true;
      await rerender(<MapScreen />);
      expect(await screen.findByTestId("offer-sheet")).toBeTruthy();
      await waitFor(() => expect(useLiveOffer.getState().covered).toBeNull());
      expect(screen.queryByText(COVERED_OFFER_COPY.timedOut)).toBeNull();
    });

    it("says plainly that an offer timed out under the sheet, rather than nothing", async () => {
      setRiderOnline(rider.id, true);
      mockFocused = false;
      const { rerender } = await renderMap(<MapScreen />);
      useLiveOffer.setState({
        covered: {
          orderId: "ord_offer",
          expiresAt: "2026-11-18T02:59:50.000Z",
          readSentAt: Date.now() - 40_000,
          holdMs: 0,
          lapsed: true,
        },
      });
      // By the time the map is in front again, the server has moved it on.
      api.listDispatchOffers.mockResolvedValue({ offers: [], serverTime: SERVER_NOW });
      mockFocused = true;
      await rerender(<MapScreen />);
      expect(await screen.findByText(COVERED_OFFER_COPY.timedOut)).toBeTruthy();
      expect(screen.queryByTestId("offer-sheet")).toBeNull();
      expect(useLiveOffer.getState().covered).toBeNull();
    });

    it("hand-off: shows the offer from the read that found it, while a newer read is still pending", async () => {
      setRiderOnline(rider.id, true);
      mockFocused = false;
      const { rerender } = await renderMap(<MapScreen />);
      // The shell's read under the sheet found it…
      api.listDispatchOffers.mockResolvedValueOnce({ offers: [offered], serverTime: SERVER_NOW });
      let hit!: Awaited<ReturnType<typeof readDispatchOffers>>;
      await act(async () => {
        hit = await readDispatchOffers(rider.id);
      });
      useLiveOffer.setState({
        covered: { orderId: "ord_offer", expiresAt: "2026-11-18T03:00:20.000Z", readSentAt: hit.sentAt, holdMs: 20_000 },
      });
      // …and a hint queued behind it started a newer read that has not answered.
      api.listDispatchOffers.mockReturnValueOnce(new Promise(() => undefined));
      void readDispatchOffers(rider.id);
      const calls = api.listDispatchOffers.mock.calls.length;
      mockFocused = true;
      await rerender(<MapScreen />);
      expect(await screen.findByTestId("offer-sheet")).toBeTruthy();
      expect(api.listDispatchOffers.mock.calls.length).toBe(calls);
      await waitFor(() => expect(useLiveOffer.getState().covered).toBeNull());
    });

    it("an offer declined on another screen never comes back on the map, from its own snapshot or a late read", async () => {
      setRiderOnline(rider.id, true);
      // The server is slow to drop it from the pool: every read still lists it.
      api.listDispatchOffers.mockResolvedValue({ offers: [offered], serverTime: SERVER_NOW });
      api.declineOffer.mockResolvedValue({ ok: true });
      const { rerender } = await renderMap(<MapScreen />);
      expect(await screen.findByTestId("offer-sheet")).toBeTruthy();

      // The rider opens Jobs; the shell's read is on its way, slowly.
      mockFocused = false;
      await rerender(<MapScreen />);
      let late!: (value: unknown) => void;
      api.listDispatchOffers.mockReturnValueOnce(new Promise((resolve) => { late = resolve; }));
      const before = readDispatchOffers(rider.id);
      // The shell's Decline: the same action the map uses.
      await act(async () => {
        await declineDispatchOffer(offered);
      });

      // Back to the map; then the read from before the decline answers, still listing it.
      mockFocused = true;
      await rerender(<MapScreen />);
      await act(async () => {
        late({ offers: [offered], serverTime: SERVER_NOW });
        await before;
      });
      await act(async () => invalidate("dispatch"));
      expect(screen.queryByTestId("offer-sheet")).toBeNull();
      expect(screen.queryByText("That offer is no longer available.")).toBeNull();
      expect(api.declineOffer).toHaveBeenCalledTimes(1);
    });

    it("waits for a read at least as new as the one that found the offer", async () => {
      setRiderOnline(rider.id, true);
      api.listDispatchOffers.mockResolvedValue({ offers: [], serverTime: SERVER_NOW });
      await renderMap(<MapScreen />);
      await waitFor(() => expect(api.listDispatchOffers).toHaveBeenCalled());
      // Found by a read the map has not seen yet.
      await act(async () => {
        useLiveOffer.setState({
          covered: { orderId: "ord_offer", expiresAt: "2026-11-18T03:00:20.000Z", readSentAt: Date.now() + 5_000, holdMs: 20_000 },
        });
      });
      expect(useLiveOffer.getState().covered).not.toBeNull();
      expect(screen.queryByText(COVERED_OFFER_COPY.gone)).toBeNull();
    });
  });

  describe("an offer opened from its alert", () => {
    it("says the offer is opening, never that it is waiting for one", async () => {
      setRiderOnline(rider.id, true);
      api.listDispatchOffers.mockReturnValue(new Promise(() => undefined));
      useOfferOpening.getState().begin("ord_offer");
      await renderMap(<MapScreen />);
      expect(await screen.findByText("Opening your job offer…")).toBeTruthy();
      expect(screen.getByTestId("offer-opening-panel")).toBeTruthy();
      expect(screen.queryByText(/Waiting for an offer/)).toBeNull();
    });

    it("shows the card from the alert's own read, offline too, without a second request", async () => {
      useOfferOpening.getState().begin("ord_offer");
      // The alert's ownership read, made before the map came into focus.
      await act(async () => {
        await readDispatchOffers(rider.id, { join: true });
      });
      await renderMap(<MapScreen />);
      expect(await screen.findByTestId("offer-sheet")).toBeTruthy();
      expect(api.listDispatchOffers).toHaveBeenCalledTimes(1);
      // On screen: the tap is settled.
      await waitFor(() => expect(useOfferOpening.getState().status).toBeNull());
    });

    it("shows an offer already fetched while a newer read is still on its way", async () => {
      setRiderOnline(rider.id, true);
      const answers: ((value: unknown) => void)[] = [];
      api.listDispatchOffers.mockImplementation(() => new Promise((resolve) => answers.push(resolve)));
      await renderMap(<MapScreen />);
      await waitFor(() => expect(answers).toHaveLength(1));
      // A live refresh starts a second read before the first has answered.
      await act(async () => {
        invalidate("dispatch");
        await jest.advanceTimersByTimeAsync(200);
      });
      await waitFor(() => expect(answers).toHaveLength(2));
      await act(async () => answers[0]({ offers: [offered], serverTime: SERVER_NOW }));
      expect(await screen.findByTestId("offer-sheet")).toBeTruthy();
      // The newer answer still wins once it lands.
      await act(async () => answers[1]({ offers: [], serverTime: SERVER_NOW }));
      await waitFor(() => expect(screen.queryByTestId("offer-sheet")).toBeNull());
    });

    it("says kindly that an offer which has gone is no longer available", async () => {
      setRiderOnline(rider.id, true);
      api.listDispatchOffers.mockResolvedValue({ offers: [], serverTime: SERVER_NOW });
      useOfferOpening.getState().begin("ord_offer");
      useOfferOpening.getState().settle("gone");
      await renderMap(<MapScreen />);
      expect(
        await screen.findByText("That job offer is no longer available. It timed out or went to another rider. New offers appear here."),
      ).toBeTruthy();
      expect(screen.queryByTestId("offer-opening-panel")).toBeNull();
      expect(screen.queryByText(/Waiting for an offer/)).toBeTruthy();
    });

    it("says plainly when the offer could not be fetched", async () => {
      api.listDispatchOffers.mockReturnValue(new Promise(() => undefined));
      useOfferOpening.getState().begin("ord_offer");
      useOfferOpening.getState().settle("failed");
      await renderMap(<MapScreen />);
      expect(await screen.findByText("Your job offer has not opened yet")).toBeTruthy();
      expect(screen.getByText(/Check this phone's connection/)).toBeTruthy();
    });

    it("never says it is opening forever", async () => {
      setRiderOnline(rider.id, true);
      api.listDispatchOffers.mockResolvedValue({ offers: [], serverTime: SERVER_NOW });
      useOfferOpening.getState().begin("ord_offer");
      await renderMap(<MapScreen />);
      expect(await screen.findByText("Opening your job offer…")).toBeTruthy();
      await act(async () => {
        await jest.advanceTimersByTimeAsync(26_000);
      });
      expect(screen.queryByText("Opening your job offer…")).toBeNull();
      expect(screen.getByText(/Waiting for an offer/)).toBeTruthy();
    });

    it("does not hold a not-yet-approved rider on an opening offer", async () => {
      useSession.setState({ user: { ...rider, verificationStatus: "pending" } } as never);
      useOfferOpening.getState().begin("ord_offer");
      await renderMap(<MapScreen />);
      await waitFor(() => expect(screen.getByText("Not taking jobs yet")).toBeTruthy());
      expect(screen.queryByTestId("offer-opening-panel")).toBeNull();
      expect(api.listDispatchOffers).not.toHaveBeenCalled();
    });
  });

  it.each([true, false])("pins the counter on a hub offer, preview %s", async (preview) => {
    const offer = { ...offered, fulfillmentMode: "pickup", dropoff: null };
    api.listDispatchOffers.mockResolvedValue({ offers: [offer], serverTime: SERVER_NOW });
    setRiderOnline(rider.id, true);
    await renderMap(<DesignPreview.Provider value={preview}><MapScreen /></DesignPreview.Provider>);
    const sheet = within(await screen.findByTestId("offer-sheet"));
    expect(sheet.getByText(GRIDGO_OFFICE.label)).toBeTruthy();
    expect(screen.getByTestId("offer-pins")).toHaveTextContent("shop to office");
  });

  it("offers prepaid redelivery from the office and keeps custody separate from the original cash return", async () => {
    const offer = { ...offered, ...redelivery };
    const accepted: Order = {
      ...offer, riderId: rider.id, state: "rider_assigned", handoverFlow: "rider_packs",
      pickupChecklist: {
        status: "passed", completedBy: rider.id, completedAt: "2026-11-17T01:00:00Z",
        checks: [], evidenceFileIds: [], failureNote: null, escalationId: null, signOffPrompt: null,
      },
    };
    useTripArrivals.setState({ byOrder: { [offer.id]: { shop: true, destination: true } } });
    api.listDispatchOffers.mockResolvedValueOnce({ offers: [offer], serverTime: SERVER_NOW });
    api.acceptOffer.mockResolvedValue(accepted);
    api.recordShopMilestone.mockResolvedValue(accepted);
    setRiderOnline(rider.id, true);
    await renderMap(<DesignPreview.Provider value><MapScreen /></DesignPreview.Provider>);
    const sheet = within(await screen.findByTestId("offer-sheet"));
    expect(sheet.getByText("GRIDGO Office")).toBeTruthy();
    expect(sheet.getByText("Prepaid redelivery")).toBeTruthy();
    expect(sheet.queryByTestId("sticker-store")).toBeNull();
    expect(sheet.getAllByTestId("sticker-pin")).toHaveLength(2);
    expect(sheet.getByText("₱71.20")).toBeTruthy();
    expect(sheet.queryByTestId("cash-offer-have-cash")).toBeNull();
    expect(sheet.queryByText(/from shop to drop-off/)).toBeNull();
    expect(screen.getByTestId("map-badges")).toHaveTextContent("gridgo-office:1");
    expect(screen.getByTestId("offer-pins")).toHaveTextContent("office to client");
    await fireEvent.press(sheet.getByText("Accept"));
    expect(api.acceptOffer).toHaveBeenCalledWith(offer.id, "dof_1", { idempotencyKey: "rider-accept-dof_1" });
    const { lat, lng } = redelivery.activeTrip.pickup;
    expect(mockTripMapProps).toMatchObject({
      pickup: { lat, lng }, pickupKind: "office", dropoff: { lat: 7.07, lng: 125.61 }, focus: "pickup",
    });
    expect(api.recordShopMilestone).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByText("I am at GRIDGO Office"));
    expect(api.recordShopMilestone).not.toHaveBeenCalled();
    expect(api.recordArrival).not.toHaveBeenCalled();
    expect(useTripArrivals.getState().byOrder[redelivery.activeTrip.id]).toEqual({ shop: true, destination: false });
    await fireEvent.press(screen.getByText("Start the pickup check"));
    expect(router.push).toHaveBeenCalledWith({ pathname: "/trip/pickup", params: { orderId: offer.id } });
    expect(api.getOrderCash).not.toHaveBeenCalled();
    await act(async () => useActiveTrip.getState().setOrder({ ...accepted, state: "out_for_delivery" }));
    api.recordArrival.mockResolvedValue({ ...accepted, state: "out_for_delivery" });
    await fireEvent.press(screen.getByText("I am at the client"));
    expect(api.recordArrival).toHaveBeenCalledTimes(1);
    expect(api.recordArrival).toHaveBeenCalledWith(offer.id);
    expect(router.push).toHaveBeenCalledWith({ pathname: "/trip/delivery", params: { orderId: offer.id } });
    await act(async () => useActiveTrip.getState().setOrder({ ...accepted, state: "issue_window_open" }));
    expect(screen.getByText("Delivered")).toBeTruthy();
    expect(screen.getByText("₱71.20")).toBeTruthy();
    expect(screen.queryByText(/back in your wallet/)).toBeNull();
  });

  it("preview goes online and accepts the same reserved offer from its sticker sheet", async () => {
    const accepted = order({ id: "ord_offer", state: "rider_assigned", riderId: rider.id });
    api.acceptOffer.mockResolvedValue(accepted);
    api.recordShopMilestone.mockResolvedValue(accepted);
    await renderMap(<DesignPreview.Provider value><MapScreen /></DesignPreview.Provider>);
    expect(screen.queryByTestId("online-switch")).toBeNull();
    await fireEvent.press(screen.getByTestId("map-status"));
    await screen.findByTestId("offer-sheet");
    expect(screen.getByTestId("sticker-scooter")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Accept" }));
    expect(api.acceptOffer).toHaveBeenCalledWith("ord_offer", "dof_1");
    expect(api.recordShopMilestone).toHaveBeenCalledWith("ord_offer", "heading_to_shop");
  });

  it("accepts with the offer id, then tells the shop the rider is on the way", async () => {
    setRiderOnline(rider.id, true);
    const accepted = order({ id: "ord_offer", state: "rider_assigned", riderId: rider.id });
    api.acceptOffer.mockResolvedValue(accepted);
    api.recordShopMilestone.mockResolvedValue(accepted);
    await renderMap(<MapScreen />);
    await screen.findByTestId("offer-sheet");
    await act(async () => fireEvent.press(screen.getByRole("button", { name: "Accept" })));
    expect(api.acceptOffer).toHaveBeenCalledWith("ord_offer", "dof_1");
    expect(api.recordShopMilestone).toHaveBeenCalledWith("ord_offer", "heading_to_shop");
    expect(useActiveTrip.getState().order?.id).toBe("ord_offer");
  });

  it("declines with the offer id and says where the job goes", async () => {
    setRiderOnline(rider.id, true);
    api.declineOffer.mockResolvedValue({ ok: true });
    await renderMap(<MapScreen />);
    await screen.findByTestId("offer-sheet");
    api.listDispatchOffers.mockResolvedValue({ offers: [], serverTime: SERVER_NOW });
    await act(async () => fireEvent.press(screen.getByRole("button", { name: "Decline" })));
    expect(api.declineOffer).toHaveBeenCalledWith("ord_offer", "dof_1");
    expect(await screen.findByText(/offering it to the next rider/)).toBeTruthy();
  });

  it("says the time is short in words, not by colour alone", async () => {
    api.listDispatchOffers.mockResolvedValue({
      offers: [{ ...offered, dispatchOffer: { ...offered.dispatchOffer!, expiresAt: "2026-11-18T03:00:08.000Z" } }],
      serverTime: SERVER_NOW,
    });
    setRiderOnline(rider.id, true);
    await renderMap(<MapScreen />);
    expect(await screen.findByText(/^Only 0:0\d left$/)).toBeTruthy();
  });

  it("tells assistive tech whether the rider is online", async () => {
    await renderMap(<MapScreen />);
    const off = await screen.findByTestId("online-switch");
    expect(off.props.accessibilityState).toMatchObject({ checked: false });
    expect(screen.getByTestId("map-status").props.accessibilityState).toMatchObject({ checked: false });
    await act(async () => fireEvent.press(off));
    expect(screen.getByTestId("map-status").props.accessibilityState).toMatchObject({ checked: true });
  });

  it("never asks for offers before Operations approves the rider", async () => {
    useSession.setState({ user: { ...rider, verificationStatus: "pending" } } as never);
    await renderMap(<MapScreen />);
    await waitFor(() => expect(screen.getByText("Not taking jobs yet")).toBeTruthy());
    expect(api.listDispatchOffers).not.toHaveBeenCalled();
  });

  it("drops the Starter banner on Go online while refreshing the approved rider's application", async () => {
    useSession.setState({ user: { ...rider, verificationStatus: "pending" } });
    api.getRiderApplication.mockResolvedValue(waitingStarter);
    api.listDispatchOffers.mockResolvedValue({ offers: [], serverTime: SERVER_NOW });
    const home = await renderMap(<MapScreen />);
    expect(await screen.findByText("Waiting for review")).toBeTruthy();
    expect(screen.getByText(/5 of 5 starter orders left/)).toBeTruthy();
    expect(useRiderApply.getState().awaitingApproval[rider.id]).toBe(true);

    let finishPendingRead!: (application: RiderApplication) => void;
    api.getRiderApplication.mockReturnValueOnce(new Promise((resolve) => {
      finishPendingRead = resolve;
    }));
    let pendingRead!: Promise<RiderApplication | null>;
    await act(async () => {
      pendingRead = useRiderApply.getState().load(rider.id);
    });
    await home.unmount();
    useSession.setState({ user: rider });
    const approved = await renderMap(<ApprovedScreen />);
    await fireEvent.press(screen.getByRole("button", { name: "Go online" }));
    await approved.unmount();

    const approvedApplication: RiderApplication = {
      ...waitingStarter,
      approvalCase: { ...waitingStarter.approvalCase!, status: "approved", version: 2 },
      documentStatus: "approved",
      starter: { ...waitingStarter.starter!, active: false, jobsRemaining: null },
    };
    let finishRefresh!: (application: RiderApplication) => void;
    api.getRiderApplication.mockClear().mockReturnValue(new Promise((resolve) => {
      finishRefresh = resolve;
    }));
    await renderMap(<MapScreen />);
    expect(screen.queryByText("Waiting for review")).toBeNull();
    expect(screen.queryByText(/5 of 5 starter orders left/)).toBeNull();
    expect(await screen.findByText(/Waiting for an offer/)).toBeTruthy();
    expect(api.getRiderApplication).toHaveBeenCalled();

    await act(async () => finishRefresh(approvedApplication));
    await act(async () => {
      finishPendingRead(waitingStarter);
      await pendingRead;
    });
    expect(useRiderApply.getState().application?.documentStatus).toBe("approved");
    expect(useRiderApply.getState().awaitingApproval[rider.id]).toBeUndefined();
    expect(screen.queryByText("Waiting for review")).toBeNull();
  });

  it("keeps the Starter review banner and shows a re-upload request on live refresh", async () => {
    useSession.setState({ user: { ...rider, verificationStatus: "pending" } });
    api.getRiderApplication.mockResolvedValue(waitingStarter);
    await renderMap(<MapScreen />);
    expect(await screen.findByText("Waiting for review")).toBeTruthy();
    expect(screen.getByText(/5 of 5 starter orders left/)).toBeTruthy();

    api.getRiderApplication.mockResolvedValue({
      ...waitingStarter,
      documentStatus: "reupload_requested",
    });
    await act(async () => {
      invalidate("*");
      await jest.advanceTimersByTimeAsync(100);
    });
    expect(await screen.findByText("Re-upload requested")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Fix documents" })).toBeTruthy();
    expect(screen.queryByText("Waiting for review")).toBeNull();
  });
});

describe("on a job", () => {
  const assigned = order({ id: "ord_trip", state: "rider_assigned", riderId: rider.id });

  beforeEach(() => {
    useActiveTrip.setState({ order: assigned } as never);
    setRiderOnline(rider.id, true);
  });

  const atDoor = (version: number, status: "due" | "online_repayment_required" | "no_show_repaid" = "due"): Order => ({
    ...assigned, state: status === "due" ? "out_for_delivery" : "awaiting_collection",
    fulfillmentMode: "delivery", dropoff: { lat: 7.07, lng: 125.61, label: "North gate" },
    deliveryMilestones: [{ code: "arrived", status: "completed", at: SERVER_NOW, label: "Arrived" }],
    cash: { method: "cash", version, status, noShowWaitSeconds: 60 },
    cashAmounts: { shopMinor: 1000, collectMinor: 13000, gridgoMinor: 2400, riderMinor: 9600 },
  });

  it.each([true, false])("follows a report back to Map and restores the client after rejection, preview %s", async preview => {
    const job = atDoor(5);
    mockParams = { orderId: job.id };
    useActiveTrip.setState({ order: job });
    useCashNoShow.setState({ byOrder: {}, hydrated: true, serverVersion: {} });
    const waiting = { version: 5, shopPaidAt: SERVER_NOW, noShowStartedAt: "2026-11-18T02:55:00Z", noShowReportedAt: null };
    api.getOrder.mockResolvedValue(job);
    api.getOrderCash.mockResolvedValue(waiting);
    api.reportCashNoShow.mockResolvedValue({ cash: { version: 6, status: "due" } });
    const view = await renderMap(<DesignPreview.Provider value={preview}><CashNoShowScreen /></DesignPreview.Provider>);
    await fireEvent.changeText(await screen.findByLabelText("What happened at the door"), "No answer after two calls");
    await fireEvent.press(screen.getByText("Report no-show"));
    await fireEvent.press(await screen.findByText("Back to the map"));
    expect(jest.requireMock("expo-router").router.dismissTo).toHaveBeenCalledWith("/map");
    // The previous GET predates the successful POST. Never let it reopen collection.
    await view.rerender(<DesignPreview.Provider value={preview}><MapScreen /></DesignPreview.Provider>);
    expect(screen.queryByText("Collect cash and sign")).toBeNull();
    expect(screen.getByText(/client may still see your location/)).toBeTruthy();
    expect(mockTripMapProps).toMatchObject({ dropoffKind: "office", dropoffLabel: GRIDGO_OFFICE.label });
    expect(screen.getByLabelText(preview ? "Turns to GRIDGO Office" : "Navigate to GRIDGO Office in your maps app")).toBeTruthy();
    expect(screen.getByText("Check return status")).toBeTruthy();
    api.getOrderCash.mockResolvedValue({ ...waiting, version: 7, noShowStartedAt: null });
    await fireEvent.press(screen.getByText("Check return status"));
    expect(mockRefreshTrip).toHaveBeenCalledWith(rider.id, "refresh");
    expect(await screen.findByText("Collect cash and sign")).toBeTruthy();
    expect(mockTripMapProps).toMatchObject({ dropoffKind: "client", dropoffLabel: "North gate" });
    await fireEvent.press(screen.getByText("Collect cash and sign"));
    expect(router.push).toHaveBeenCalledWith({ pathname: "/trip/delivery", params: { orderId: job.id } });
    expect(api.recordArrival).not.toHaveBeenCalled();
  });

  it.each([true, false])("sends one office arrival to the sheet and notification, then resumes the client leg on rejection, preview %s", async preview => {
    function MapWithArrival() {
      useArrivalAlert({ preview });
      return <MapScreen />;
    }
    resetArrivalMemory();
    const previous = AppState.currentState;
    Object.defineProperty(AppState, "currentState", { value: "active", configurable: true });
    try {
      mockAskConfirm.mockResolvedValue(false);
      useCashNoShow.setState({ byOrder: {}, hydrated: true, serverVersion: {} });
      const job = atDoor(6);
      useActiveTrip.setState({ order: job });
      useTripLocation.setState({ coords: job.dropoff, fixAtMs: Date.now(), permission: "granted", accuracy: 8 });
      api.getOrderCash.mockResolvedValue({ version: 6, shopPaidAt: SERVER_NOW,
        noShowStartedAt: "2026-11-18T02:55:00Z", noShowReportedAt: SERVER_NOW });
      await renderMap(<MapWithArrival />);
      await screen.findByText("Check return status");
      expect(mockSchedule).not.toHaveBeenCalled();
      await act(async () => useTripLocation.setState({ coords: GRIDGO_OFFICE }));
      expect(mockSchedule).toHaveBeenCalledWith(expect.objectContaining({
        content: expect.objectContaining({
          title: expect.stringContaining("GRIDGO Office"),
          body: expect.stringContaining("Return the package to Operations"),
          data: { type: "arrival", orderId: job.id, kind: "office" },
        }),
      }));
      expect(mockAskConfirm).toHaveBeenCalledWith(expect.objectContaining({ consequence: expect.stringContaining("Return the package to Operations") }));
      api.getOrderCash.mockResolvedValue({ version: 7, shopPaidAt: SERVER_NOW, noShowStartedAt: null, noShowReportedAt: null });
      await act(async () => useActiveTrip.getState().setOrder(atDoor(7)));
      await screen.findByText("Collect cash and sign");
      expect(mockSchedule).toHaveBeenCalledTimes(1);
      await act(async () => useTripLocation.setState({ coords: job.dropoff }));
      expect(mockSchedule).toHaveBeenLastCalledWith(expect.objectContaining({
        content: expect.objectContaining({ data: { type: "arrival", orderId: job.id, kind: "client" } }),
      }));
    } finally {
      Object.defineProperty(AppState, "currentState", { value: previous, configurable: true });
      resetArrivalMemory();
    }
  });

  describe("arrival at a drop-off beside the shop", () => {
    const door = { lat: 7.07, lng: 125.61, label: "North gate" };
    const job = (state: Order["state"], over: Partial<Order> = {}): Order => ({
      ...assigned, state, fulfillmentMode: "delivery", pickup: { ...door, label: "Shop" }, dropoff: door, ...over,
    });
    const kinds = () => (mockSchedule.mock.calls as unknown as [{ content: { data: { kind: string } } }][])
      .map(([call]) => call.content.data.kind);
    function Alert(props: { preview?: boolean; departing?: boolean }) {
      useArrivalAlert(props);
      return null;
    }
    const at = async (coords: { lat: number; lng: number }, order: Order) => act(async () => {
      useActiveTrip.setState({ order });
      useTripLocation.setState({ coords, fixAtMs: Date.now(), permission: "granted", accuracy: 8 });
    });
    const previous = AppState.currentState;

    beforeEach(() => {
      resetArrivalMemory();
      mockAskConfirm.mockResolvedValue(false);
      Object.defineProperty(AppState, "currentState", { value: "active", configurable: true });
    });
    afterEach(() => {
      Object.defineProperty(AppState, "currentState", { value: previous, configurable: true });
      resetArrivalMemory();
    });

    it("announces the shop, stays quiet until Start delivery, then announces the client once", async () => {
      await at(door, job("rider_assigned"));
      const view = await render(<Alert preview />);
      expect(kinds()).toEqual(["shop"]);
      expect(mockAskConfirm).toHaveBeenCalledTimes(1);

      await at(door, job("picked_up"));
      expect(kinds()).toEqual(["shop"]);
      expect(mockAskConfirm).toHaveBeenCalledTimes(1);

      // The server has answered, but the Set off sheet is still sliding away.
      await view.rerender(<Alert preview departing />);
      await at(door, job("out_for_delivery"));
      expect(mockAskConfirm).toHaveBeenCalledTimes(1);

      await view.rerender(<Alert preview />);
      expect(mockAskConfirm).toHaveBeenCalledTimes(2);
      expect(mockAskConfirm).toHaveBeenLastCalledWith(expect.objectContaining({
        consequence: expect.stringContaining("Hand the package to the client"),
      }));
      await at({ ...door }, job("out_for_delivery"));
      expect(kinds()).toEqual(["shop", "client"]);
      expect(mockAskConfirm).toHaveBeenCalledTimes(2);
    });

    it("waits the same way for a GRIDGO Office drop-off", async () => {
      const hub = { fulfillmentMode: "pickup" as const, dropoff: { ...GRIDGO_OFFICE, label: "GRIDGO Office" } };
      await at(GRIDGO_OFFICE, job("picked_up", hub));
      await render(<Alert preview />);
      expect(kinds()).toEqual([]);
      await at(GRIDGO_OFFICE, job("out_for_delivery", hub));
      expect(kinds()).toEqual(["office"]);
      expect(mockAskConfirm).toHaveBeenCalledTimes(1);
    });

    it("announces the office pickup of a redelivery, then its client only after setting off", async () => {
      const again = redelivery as unknown as Partial<Order>;
      const client = redelivery.activeTrip.dropoff;
      await at(GRIDGO_OFFICE, job("rider_assigned", again));
      await render(<Alert preview />);
      expect(kinds()).toEqual(["office"]);
      await at(client, job("picked_up", again));
      expect(kinds()).toEqual(["office"]);
      await at(client, job("out_for_delivery", again));
      expect(kinds()).toEqual(["office", "client"]);
    });

    describe("when the preview drops", () => {
      const other = { ...rider, id: "user_other_rider" };

      it.each(["rider_assigned", "picked_up"] as const)("still waits for Start delivery and its sheet when it goes while %s", async state => {
        await at(door, job(state));
        const view = await render(<Alert preview />);
        const before = state === "rider_assigned" ? ["shop"] : [];
        await view.rerender(<Alert />);
        await at({ ...door }, job("picked_up"));
        expect(kinds()).toEqual(before);
        await view.rerender(<Alert departing />);
        await at(door, job("out_for_delivery"));
        expect(mockAskConfirm).toHaveBeenCalledTimes(before.length);
        await view.rerender(<Alert />);
        expect(kinds()).toEqual([...before, "client"]);
        expect(mockAskConfirm).toHaveBeenCalledTimes(before.length + 1);
        // The next good read brings the preview back and changes nothing.
        await view.rerender(<Alert preview />);
        expect(kinds()).toEqual([...before, "client"]);
      });

      it("keeps waiting through a real failed account read", async () => {
        const seen = { ...rider, designPreview: { enabled: true } };
        function Shell() {
          useArrivalAlert({ preview: useSession(s => riderPreview(s.user)) });
          return null;
        }
        useSession.setState({ user: seen });
        await at(door, job("picked_up"));
        await render(<Shell />);
        api.me.mockRejectedValueOnce(new Error("Network request failed"));
        await act(async () => useSession.getState().refreshUser());
        // Access still goes at once. Only the alert remembers.
        expect(riderPreview(useSession.getState().user)).toBe(false);
        expect(kinds()).toEqual([]);
        api.me.mockResolvedValueOnce(seen);
        await act(async () => useSession.getState().refreshUser());
        expect(kinds()).toEqual([]);
        await at(door, job("out_for_delivery"));
        expect(kinds()).toEqual(["client"]);
      });

      it("keeps waiting when the job is cleared and read again, and the shell mounts again", async () => {
        await at(door, job("picked_up"));
        const view = await render(<Alert preview />);
        await view.rerender(<Alert />);
        await act(async () => useActiveTrip.getState().clear());
        await at(door, job("picked_up"));
        expect(kinds()).toEqual([]);
        await view.unmount();
        await render(<Alert />);
        expect(kinds()).toEqual([]);
      });

      it("waits when it went before the first job read answered", async () => {
        await act(async () => useActiveTrip.getState().clear());
        const view = await render(<Alert preview />);
        await view.rerender(<Alert />);
        await act(async () => useActiveTrip.setState({ loaded: true, error: "Offline" }));
        await at(door, job("picked_up"));
        expect(kinds()).toEqual([]);
        await at(door, job("out_for_delivery"));
        expect(kinds()).toEqual(["client"]);
      });

      it("does not carry the wait to a job taken after a read found none", async () => {
        await act(async () => useActiveTrip.getState().clear());
        const view = await render(<Alert preview />);
        await view.rerender(<Alert />);
        await act(async () => useActiveTrip.setState({ order: null, loaded: true, error: null }));
        await at(door, job("picked_up"));
        expect(kinds()).toEqual(["client"]);
      });

      it.each([
        ["order", { id: "ord_next" }],
        ["paid leg", redelivery as unknown as Partial<Order>],
      ])("does not carry the wait to another %s", async (_, over) => {
        await at(door, job("picked_up"));
        const view = await render(<Alert preview />);
        await view.rerender(<Alert />);
        const next = job("picked_up", over);
        await at(next.activeTrip?.dropoff ?? door, next);
        expect(kinds()).toEqual(["client"]);
      });

      it("does not carry the wait to another rider", async () => {
        await at(door, job("picked_up"));
        const view = await render(<Alert preview />);
        await view.rerender(<Alert />);
        await act(async () => useSession.setState({ user: other }));
        await at(door, job("picked_up", { riderId: other.id }));
        expect(kinds()).toEqual(["client"]);
      });
    });

    it("leaves ordinary accounts as they were", async () => {
      await at(door, job("picked_up"));
      const view = await render(<Alert departing />);
      expect(kinds()).toEqual(["client"]);
      expect(mockAskConfirm).toHaveBeenCalledTimes(1);
      await view.rerender(<Alert />);
      await at(door, job("out_for_delivery"));
      expect(kinds()).toEqual(["client"]);
    });
  });

  it.each([true, false])("rechecks a report after relaunch before routing or announcing, preview %s", async preview => {
    function RelaunchedMap() {
      useArrivalAlert();
      return <DesignPreview.Provider value={preview}><MapScreen /></DesignPreview.Provider>;
    }
    resetArrivalMemory();
    const job = atDoor(7);
    useCashNoShow.setState({ byOrder: {}, hydrated: false, serverVersion: {} });
    await AsyncStorage.setItem("gridgo.cashNoShow.v1", JSON.stringify({
      [job.id]: { startedAtMs: Date.now() - 90000, reportedAtMs: Date.now() - 20000, contactMethod: "call" },
    }));
    useActiveTrip.setState({ order: job });
    useTripLocation.setState({ coords: GRIDGO_OFFICE, fixAtMs: Date.now(), permission: "granted", accuracy: 8 });
    let fail!: (error: Error) => void;
    const slow = new Promise((_, reject) => { fail = reject; });
    api.getOrderCash.mockReturnValue(slow);
    await renderMap(<RelaunchedMap />);
    await waitFor(() => expect(useCashNoShow.getState().byOrder[job.id]?.reportedAtMs).toBeTruthy());
    expect(mockTripMapProps.dropoff).toBeNull();
    expect(screen.getAllByLabelText("Online")).toHaveLength(1);
    expect(mockSchedule).not.toHaveBeenCalled();
    await act(async () => fail(new Error("Offline")));
    expect(screen.getByText("Check trip status")).toBeTruthy();
    expect(screen.queryByText(/Return to|Collect cash and sign/)).toBeNull();
    expect(mockAskConfirm).not.toHaveBeenCalled();
    api.getOrderCash.mockResolvedValue({ version: 7, shopPaidAt: SERVER_NOW, noShowStartedAt: null, noShowReportedAt: null });
    await fireEvent.press(screen.getByText("Check trip status"));
    expect(await screen.findByText("Collect cash and sign")).toBeTruthy();
    expect(mockTripMapProps).toMatchObject({ dropoffLabel: "North gate" });
    expect(mockSchedule).not.toHaveBeenCalled();
  });

  it("uses live distance after rejection and never equates a milestone with physical arrival", async () => {
    useCashNoShow.setState({ byOrder: {}, hydrated: true, serverVersion: {} });
    useActiveTrip.setState({ order: atDoor(6) });
    api.getOrderCash.mockResolvedValue({ version: 6, shopPaidAt: SERVER_NOW, noShowStartedAt: SERVER_NOW, noShowReportedAt: SERVER_NOW });
    useTripLocation.setState({ coords: { lat: 7.08, lng: 125.62 }, fixAtMs: Date.now(), permission: "granted", accuracy: 8 });
    await renderMap(<DesignPreview.Provider value><MapScreen /></DesignPreview.Provider>);
    await screen.findByText("Check return status");
    mockRouteResult.route = { routed: true, coordinates: [[125.62, 7.08], [125.61, 7.07]], distanceMetres: 1500, durationSeconds: 300, turns: [] };
    api.getOrderCash.mockResolvedValue({ version: 7, shopPaidAt: SERVER_NOW, noShowStartedAt: null, noShowReportedAt: null });
    await act(async () => useActiveTrip.getState().setOrder(atDoor(7)));
    await screen.findByText("Collect cash and sign");
    expect(screen.getByTestId("ride-guide")).toHaveTextContent(/1\.5 km to the client/);
    await act(async () => useTripLocation.setState({ permission: "denied", coords: null }));
    expect(screen.getByTestId("ride-guide")).not.toHaveTextContent(/You're at/);
    await act(async () => useTripLocation.setState({ coords: atDoor(7).dropoff, permission: "granted", fixAtMs: Date.now(), accuracy: 8 }));
    expect(screen.getByTestId("ride-guide")).toHaveTextContent(/You're at the client/);
  });

  it("offers a retry without client directions when the current cash record is missing", async () => {
    useCashNoShow.setState({ byOrder: {}, hydrated: true, serverVersion: {} });
    useActiveTrip.setState({ order: atDoor(6) });
    api.getOrderCash.mockRejectedValueOnce(new Error("Offline"));
    await renderMap(<MapScreen />);
    expect(await screen.findByText("Check trip status")).toBeTruthy();
    expect(screen.queryByText("Collect cash and sign")).toBeNull();
    expect(mockTripMapProps?.dropoff).toBeNull();
    api.getOrderCash.mockResolvedValue({ version: 6, shopPaidAt: SERVER_NOW, noShowReportedAt: SERVER_NOW });
    await fireEvent.press(screen.getByText("Check trip status"));
    expect(await screen.findByText("Check return status")).toBeTruthy();
    expect(mockTripMapProps).toMatchObject({ dropoffKind: "office" });
  });

  it.each([true, false])("recovers a server report then shows approved and repaid returns, preview %s", async preview => {
    useCashNoShow.setState({ byOrder: {}, hydrated: true, serverVersion: {} });
    useActiveTrip.setState({ order: atDoor(6) });
    api.getOrderCash.mockResolvedValue({ version: 6, shopPaidAt: SERVER_NOW,
      noShowStartedAt: "2026-11-18T02:55:00Z", noShowReportedAt: SERVER_NOW });
    await renderMap(<DesignPreview.Provider value={preview}><MapScreen /></DesignPreview.Provider>);
    expect(await screen.findByText("Check return status")).toBeTruthy();
    expect(mockTripMapProps).toMatchObject({ dropoffKind: "office" });
    await act(async () => useActiveTrip.getState().setOrder(atDoor(7, "online_repayment_required")));
    expect(screen.getByText(/Fare pending/)).toBeTruthy();
    expect(screen.queryByText("You earned")).toBeNull();
    await act(async () => useActiveTrip.getState().setOrder(atDoor(9, "no_show_repaid")));
    expect(screen.getByText(/Fare credited/)).toBeTruthy();
    expect(screen.getByText("₱96.00")).toBeTruthy();
  });

  it.each([320, 360])("keeps the rail above a scrollable cash pickup at %i dp and 2×", async (width) => {
    const dimensions = jest.spyOn(jest.requireActual("react-native"), "useWindowDimensions")
      .mockReturnValue({ width, height: 800, scale: 2, fontScale: 2 });
    useTripLocation.setState({ permission: "denied" });
    api.getOrderCash.mockResolvedValue({ shopPaidAt: null, collectedAt: null, noShowApprovedAt: null });
    useActiveTrip.setState({
      order: {
        ...assigned,
        cash: { method: "cash", version: 1, status: "due", noShowWaitSeconds: 600 },
        cashAmounts: { shopMinor: 1000, collectMinor: 13000, gridgoMinor: 2400, riderMinor: 9600 },
      },
    });
    try {
      await renderMap(<MapScreen />);
      // The top measurement includes the status inset, rail and full location warning.
      expect(screen.getByTestId("attention-chip").props.className).toContain("min-h-11");
      const layout = (height: number) => ({ nativeEvent: { layout: { x: 0, y: 0, width, height } } });
      await fireEvent(screen.getByTestId("map-foot").parent!, "layout", layout(800));
      await fireEvent(screen.getByTestId("trip-rail"), "layout", layout(304));
      const scroll = screen.getByTestId("trip-scroll");
      expect(scroll).toHaveStyle({ maxHeight: 800 - 304 - 34 });
      expect(within(scroll).queryByTestId("trip-rail")).toBeNull();
      expect(within(scroll).getByText("Location is off")).toBeTruthy();
      expect(within(scroll).getByText("I'm at the shop")).toBeTruthy();
      expect(within(scroll).getByTestId("trip-details-link")).toBeTruthy();
      const navigate = within(scroll).getByLabelText(/Navigate to the shop/);
      expect(navigate.parent?.props.className).toContain("flex-wrap");
      for (const label of ["Navigate", "Call", "Message", "Problem"]) {
        expect(within(scroll).getByText(label).parent?.props.className).toContain("basis-[45%]");
      }
      await fireEvent(screen.getByTestId("trip-rail"), "layout", layout(260));
      expect(scroll).toHaveStyle({ maxHeight: 800 - 260 - 34 });
    } finally {
      dimensions.mockRestore();
    }
  });

  it("hints only while the pickup action is below the visible area", async () => {
    await renderMap(<MapScreen />);
    const layout = (height: number, y = 0) => ({ nativeEvent: { layout: { x: 0, y, width: 320, height } } });
    await fireEvent(screen.getByTestId("map-foot").parent!, "layout", layout(800));
    await fireEvent(screen.getByTestId("trip-rail"), "layout", layout(306));
    const action = screen.getByTestId("trip-action");
    await fireEvent(action, "layout", layout(56, 400));
    expect(screen.queryByText("Scroll for more")).toBeNull();
    await fireEvent(action, "layout", layout(56, 600));
    expect(screen.getByText("Scroll for more")).toBeTruthy();
    const scroll = screen.getByTestId("trip-scroll");
    const move = (y: number) => fireEvent.scroll(scroll, { nativeEvent: { contentOffset: { x: 0, y } } });
    await move(220);
    expect(screen.queryByText("Scroll for more")).toBeNull();
    await move(0);
    expect(screen.getByText("Scroll for more")).toBeTruthy();
    await fireEvent(screen.getByTestId("map-foot").parent!, "layout", layout(1000));
    expect(screen.queryByText("Scroll for more")).toBeNull();
  });

  it.each([320, 360])("keeps the later steps scrollable with two columns at %i dp and 2×", async (width) => {
    const dimensions = jest.spyOn(jest.requireActual("react-native"), "useWindowDimensions")
      .mockReturnValue({ width, height: 800, scale: 2, fontScale: 2 });
    try {
      useTripArrivals.getState().mark(assigned.id, "shop");
      await renderMap(<MapScreen />);
      const layout = (height: number) => ({ nativeEvent: { layout: { x: 0, y: 0, width, height } } });
      await fireEvent(screen.getByTestId("map-foot").parent!, "layout", layout(800));
      await fireEvent(screen.getByTestId("trip-rail"), "layout", layout(300));
      function checkStep(label: string) {
        expect(screen.getByLabelText(new RegExp("Trip step .*" + label))).toBeTruthy();
        const scroll = screen.getByTestId("trip-scroll");
        expect(scroll).toHaveStyle({ maxHeight: 800 - 300 - 34 });
        for (const word of ["Navigate", "Call", "Message", "Problem"]) {
          expect(within(scroll).getByText(word).parent?.props.className).toContain("basis-[45%]");
        }
      }
      checkStep("Check");
      await act(async () => useActiveTrip.setState({ order: { ...assigned, state: "out_for_delivery" } }));
      checkStep("To client");
      await act(async () => useTripArrivals.getState().mark(assigned.id, "destination"));
      checkStep("Hand over");
    } finally {
      dimensions.mockRestore();
    }
  });

  it("swaps the offer for the four-step trip, starting on the way to the shop", async () => {
    await renderMap(<MapScreen />);
    await screen.findByTestId("trip-panel");
    expect(screen.queryByTestId("offer-sheet")).toBeNull();
    expect(screen.getByTestId("trip-rail")).toBeTruthy();
    expect(screen.getByLabelText(/Trip step 1 of 4: To shop/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "I'm at the shop" })).toBeTruthy();
  });

  it.each([true, false])("keeps the door pin, rail and arrival 22 m from the office, preview %s", async (preview) => {
    const point = { lat: GRIDGO_OFFICE.lat + 0.0002, lng: GRIDGO_OFFICE.lng, label: "North gate" };
    const job: Order = {
      ...assigned, fulfillmentMode: "delivery", dropoff: point,
      deliveryPin: {
        point, confirmedAt: SERVER_NOW, requestedAt: SERVER_NOW, status: "confirmed",
        version: 1, receiverName: "Front desk", notes: "", changeUsed: false,
      },
    };
    useActiveTrip.setState({ order: job });
    await renderMap(<DesignPreview.Provider value={preview}><MapScreen /></DesignPreview.Provider>);
    const checkClient = () => {
      expect(screen.getByTestId("trip-rail")).toHaveTextContent(/To client/);
      expect(screen.getByTestId("trip-rail")).not.toHaveTextContent(/To office/);
      expect(mockTripMapProps).toMatchObject({
        dropoff: { lat: point.lat, lng: point.lng }, dropoffKind: "client", dropoffLabel: point.label,
      });
    };
    checkClient();
    const onRoad = { ...job, state: "out_for_delivery" };
    await act(async () => useActiveTrip.getState().setOrder(onRoad));
    checkClient();
    expect(screen.getByLabelText(/To client/)).toBeTruthy();
    expect(screen.getByText("North gate")).toBeTruthy();
    expect(screen.getByLabelText(preview ? "Turns to the client" : "Navigate to the client in your maps app")).toBeTruthy();
    api.recordArrival.mockResolvedValueOnce(onRoad);
    await fireEvent.press(screen.getByText(preview ? "I am at the client" : "I'm at the client"));
    expect(api.recordArrival).toHaveBeenCalledWith(job.id);
    expect(screen.getByText("Hand over and sign")).toBeTruthy();
  });

  it.each([true, false])("shows the hub as the destination on both legs, preview %s", async (preview) => {
    const job: Order = { ...assigned, fulfillmentMode: "pickup" };
    useActiveTrip.setState({ order: job });
    await renderMap(<DesignPreview.Provider value={preview}><MapScreen /></DesignPreview.Provider>);
    const checkHub = () => {
      const rail = screen.getByTestId("trip-rail");
      expect(rail).toHaveTextContent(/To shop/);
      expect(rail).toHaveTextContent(/To office/);
      expect(rail).not.toHaveTextContent(/To client/);
      expect(mockTripMapProps).toMatchObject({ pickupKind: "shop", dropoffKind: "office" });
    };
    checkHub();
    expect(screen.getByLabelText(preview ? "Turns to the shop" : "Navigate to the shop in your maps app")).toBeTruthy();
    expect(screen.getByLabelText(/To shop/)).toBeTruthy();
    await act(async () => useActiveTrip.getState().setOrder({ ...job, state: "out_for_delivery" }));
    checkHub();
    expect(screen.getByLabelText(preview ? "Turns to GRIDGO Office" : "Navigate to GRIDGO Office in your maps app")).toBeTruthy();
    expect(screen.getByLabelText("Call the client")).toBeTruthy();
    expect(screen.getByLabelText(/To office/)).toBeTruthy();
    await fireEvent.press(screen.getByText(preview ? "I am at GRIDGO Office" : "I'm at GRIDGO Office"));
    expect(screen.getByText("Drop it off")).toBeTruthy();
    expect(api.recordArrival).not.toHaveBeenCalled();
  });

  it("keeps an office arrival local to this leg despite an older shop milestone", async () => {
    const job: Order = {
      ...assigned, ...redelivery,
      deliveryMilestones: [{ code: "at_shop", label: "At the shop", status: "completed", at: SERVER_NOW }],
    };
    useActiveTrip.setState({ order: job });
    await renderMap(<MapScreen />);
    expect(await screen.findByLabelText("Trip step 1 of 4: To office.")).toBeTruthy();
    expect(screen.getByTestId("trip-rail")).toHaveTextContent(/To office/);
    await fireEvent.press(await screen.findByText("I'm at GRIDGO Office"));
    expect(api.recordShopMilestone).not.toHaveBeenCalled();
    expect(api.recordArrival).not.toHaveBeenCalled();
    expect(screen.getByText("Start the pickup check")).toBeTruthy();
    await act(async () => useActiveTrip.getState().setOrder({
      ...job, activeTrip: { ...redelivery.activeTrip, id: "next_leg" },
    }));
    expect(screen.getByText("I'm at GRIDGO Office")).toBeTruthy();
  });

  it.each([true, false])("keeps the office signer after the start sheet closes, preview %s", async (preview) => {
    const job: Order = {
      ...assigned, ...redelivery, state: "picked_up",
      pickupChecklist: {
        status: "passed", completedBy: rider.id, completedAt: SERVER_NOW, checks: [],
        evidenceFileIds: [], failureNote: null, escalationId: null, signOffPrompt: "Check complete.",
      },
    };
    useActiveTrip.setState({ order: job });
    await renderMap(<DesignPreview.Provider value={preview}><MapScreen /></DesignPreview.Provider>);
    expect(await screen.findByText("Say this to office staff before you ride")).toBeTruthy();
    await act(async () => {
      await runTripAction(job.id, "start", async () => {
        throw Object.assign(new Error(), { code: "handoff_signature_required" });
      }, "Try again");
    });
    expect(screen.getByText(/Ask office staff to sign on your phone/)).toBeTruthy();
    expect(screen.queryByText(/The shop has not signed/)).toBeNull();
    expect(screen.queryByText(/The package is yours/)).toBeNull();
    expect(screen.queryByText("Check complete.")).toBeNull();
    expect(screen.queryByText("Ready to set off")).toBeNull();
    if (preview) expect(screen.getByText("Signature needed")).toBeTruthy();
    await fireEvent.press(screen.getByText("Try again"));
    expect(router.push).toHaveBeenCalledWith({ pathname: "/trip/start", params: { orderId: job.id } });
    await act(async () => useActiveTrip.getState().setOrder({ ...assigned, state: "picked_up" }));
    expect(screen.getByText(/The shop has not signed/)).toBeTruthy();
  });

  it("uses the same live progress for the heading, turn list and ticket", async () => {
    useActiveTrip.setState({ order: { ...assigned, pickup: { lat: 7.001, lng: 125.0004, label: "Pickup" } } });
    mockRouteResult.route = { routed: true, coordinates: [[125, 7], [125.0004, 7], [125.0004, 7.001]],
      distanceMetres: 155, durationSeconds: 50, turns: [{ atMetres: 44, instruction: "Turn left" },
        { atMetres: 155, instruction: "Reach your stop" }] };
    useTripLocation.setState({ coords: { lat: 7.0001, lng: 125.0004 }, fixAtMs: Date.now(), permission: "granted", accuracy: 10 });
    await renderMap(<DesignPreview.Provider value><MapScreen /></DesignPreview.Provider>);
    const guide = screen.getByTestId("ride-guide");
    expect(guide).toHaveTextContent(/100 m to the shop/);
    expect(guide).toHaveTextContent(/100 m · Reach your stop/);
    expect(screen.getByTestId("trip-panel")).toHaveTextContent(/100 m · 1 min/);
    await fireEvent.press(screen.getByText("Turns"));
    expect(screen.queryByText(/155 m/)).toBeNull();
    expect(screen.queryByText(/Turn left/)).toBeNull();
  });

  it("removes the road, turns and group time hint together 50 m off-route", async () => {
    useActiveTrip.setState({ order: {
      ...assigned, state: "out_for_delivery", dropoff: { lat: 7.07, lng: 125.62, label: "Door" },
      groupOrder: { id: "group", memberCount: 3, hostName: "Host" },
    } });
    const road = [[125.61, 7.07], [125.62, 7.07]];
    mockRouteResult.route = {
      routed: true, coordinates: road, distanceMetres: 1100, durationSeconds: 300,
      turns: [{ atMetres: 200, instruction: "Turn right" }],
    };
    useTripLocation.setState({ coords: { lat: 7.0703, lng: 125.61 }, fixAtMs: Date.now(), permission: "granted" });
    await renderMap(<DesignPreview.Provider value><MapScreen /></DesignPreview.Provider>);
    expect(mockTripMapProps.routeCoordinates).toEqual(road);
    expect(screen.getByText(/The map says about 5 min/)).toBeTruthy();
    expect(screen.getByText(/Turn right/)).toBeTruthy();

    await act(async () => useTripLocation.setState({ coords: { lat: 7.07045, lng: 125.61 } }));
    expect(mockTripMapProps.routeCoordinates).toEqual([]);
    expect(mockTripMapProps.riderStale).toBe(false);
    expect(screen.queryByText(/The map says/)).toBeNull();
    expect(screen.queryByText(/Turn right/)).toBeNull();
    expect(screen.getByText(/The group gets one notice/)).toBeTruthy();
    expect(screen.getByTestId("ride-guide")).toHaveTextContent(/Waiting for a new route/);
  });

  it("preview provides turns, the real arrival and the existing pickup check", async () => {
    const job = { ...assigned, pickup: { lat: 7.08, lng: 125.62, label: "Pickup" } };
    useActiveTrip.setState({ order: job });
    api.recordShopMilestone.mockResolvedValue(job);
    mockRouteResult.route = { routed: true, coordinates: [[125.61, 7.07], [125.62, 7.08]],
      distanceMetres: 1560, durationSeconds: 300, turns: [{ atMetres: 200, instruction: "Turn right" }] };
    useTripLocation.setState({ coords: { lat: 7.07, lng: 125.61 }, fixAtMs: Date.now(), permission: "granted", accuracy: 10 });
    await renderMap(<DesignPreview.Provider value><MapScreen /></DesignPreview.Provider>);
    expect(screen.getByTestId("ride-guide")).toHaveTextContent(/200 m · Turn right/);
    expect(within(screen.getByTestId("trip-scroll")).getByTestId("trip-rail")).toBeTruthy();
    await fireEvent.press(screen.getByText("Turns"));
    expect(screen.getByText("Open in Maps")).toBeTruthy();
    await fireEvent.press(screen.getByText("Close"));
    await fireEvent.press(screen.getByText("Details"));
    expect(router.push).toHaveBeenCalledWith({ pathname: "/trip/details", params: { orderId: job.id } });
    await fireEvent.press(screen.getByText("I am at the shop"));
    expect(api.recordShopMilestone).toHaveBeenCalledWith(job.id, "at_shop");
    await fireEvent.press(screen.getByText("Check with the shop"));
    expect(router.push).toHaveBeenCalledWith({ pathname: "/trip/pickup", params: { orderId: job.id } });
  });

  it("preview keeps a receipt after the active trip clears without delaying reconciliation", async () => {
    api.listDispatchOffers.mockResolvedValue({ offers: [], serverTime: SERVER_NOW });
    await renderMap(<DesignPreview.Provider value><MapScreen /></DesignPreview.Provider>);
    await act(async () => useActiveTrip.getState().setOrder({ ...assigned, state: "issue_window_open" }));
    await act(async () => useActiveTrip.getState().setOrder(null));
    expect(screen.getByText("Delivered")).toBeTruthy();
    expect(useActiveTrip.getState().order).toBeNull();
    await fireEvent.press(screen.getByText("Back to the map"));
    expect(screen.queryByText("Delivered")).toBeNull();
  });

  it("does not bring a dismissed receipt back when the refresh resolves", async () => {
    api.listDispatchOffers.mockResolvedValue({ offers: [], serverTime: SERVER_NOW });
    await renderMap(<DesignPreview.Provider value><MapScreen /></DesignPreview.Provider>);
    await act(async () => useActiveTrip.getState().setOrder({ ...assigned, state: "issue_window_open" }));
    await fireEvent.press(screen.getByText("Back to the map"));
    await act(async () => useActiveTrip.getState().setOrder(null));
    expect(screen.queryByText("Delivered")).toBeNull();
  });

  it("preview yields the receipt to the next offer", async () => {
    await renderMap(<DesignPreview.Provider value><MapScreen /></DesignPreview.Provider>);
    await act(async () => useActiveTrip.getState().setOrder({ ...assigned, state: "issue_window_open" }));
    await act(async () => useActiveTrip.getState().setOrder(null));
    expect(await screen.findByTestId("offer-sheet")).toBeTruthy();
    expect(screen.queryByText("Delivered")).toBeNull();
  });

  it("tells the shop the rider arrived, then moves on to the check", async () => {
    api.recordShopMilestone.mockResolvedValue(assigned);
    await renderMap(<MapScreen />);
    await screen.findByTestId("trip-panel");
    await act(async () => fireEvent.press(screen.getByRole("button", { name: "I'm at the shop" })));
    expect(api.recordShopMilestone).toHaveBeenCalledWith("ord_trip", "at_shop");
    expect(screen.getByLabelText(/Trip step 2 of 4: Check/)).toBeTruthy();
    expect(screen.getByTestId("trip-scroll")).toBeTruthy();
    await act(async () => fireEvent.press(screen.getByRole("button", { name: "Start the shop check" })));
    expect(router.push).toHaveBeenCalledWith({ pathname: "/trip/pickup", params: { orderId: "ord_trip" } });
  });

  it("still moves on when the arrival notice cannot be sent", async () => {
    api.recordShopMilestone.mockRejectedValue(new TypeError("Network request failed"));
    await renderMap(<MapScreen />);
    await screen.findByTestId("trip-panel");
    await act(async () => fireEvent.press(screen.getByRole("button", { name: "I'm at the shop" })));
    expect(screen.getByText(/The shop was not told you arrived/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Start the shop check" })).toBeTruthy();
  });

  describe("the position on the map always carries its age", () => {
    const routed = { routed: true, coordinates: [[125.61, 7.07], [125.62, 7.08]], distanceMetres: 2000, durationSeconds: 300 };

    beforeEach(() => {
      useActiveTrip.setState({ order: { ...assigned, pickup: { lat: 7.08, lng: 125.62, label: "Pickup" } } });
    });

    it("does not draw a cached road if the assigned pickup has no pin", async () => {
      useActiveTrip.setState({ order: assigned });
      mockRouteResult.route = routed;
      useTripLocation.setState({ coords: { lat: 7.07, lng: 125.61 }, fixAtMs: Date.now(), permission: "granted" });
      await renderMap(<MapScreen />);
      expect(mockTripMapProps.routeCoordinates).toEqual([]);
    });

    it("shows a live fix's age and draws the route from it", async () => {
      mockRouteResult.route = routed;
      useTripLocation.setState({ coords: { lat: 7.07, lng: 125.61 }, fixAtMs: Date.now() - 3_000, permission: "granted", accuracy: 12 });
      await renderMap(<MapScreen />);
      await screen.findByTestId("trip-panel");
      expect(screen.getByTestId("trip-position-age")).toHaveTextContent(/Position is live — updated \ds ago · within 12 m/);
      expect(mockTripMapProps.routeCoordinates).toEqual(routed.coordinates);
      expect(mockTripMapProps.riderStale).toBe(false);
      expect(mockUseAttention).toHaveBeenLastCalledWith(0);
    });

    it("says a stale fix is stale, pauses the route, and raises the chip", async () => {
      mockRouteResult.route = routed;
      useTripLocation.setState({ coords: { lat: 7.07, lng: 125.61 }, fixAtMs: Date.now() - 69_000, permission: "granted", accuracy: 12 });
      await renderMap(<MapScreen />);
      await screen.findByTestId("trip-panel");
      expect(screen.getByTestId("trip-position-age")).toHaveTextContent(/Position is stale — last fix 1 min ago/);
      expect(screen.getByText("Route paused until your position updates")).toBeTruthy();
      expect(screen.queryByText(/2\.0 km/)).toBeNull();
      expect(mockTripMapProps.routeCoordinates).toEqual([]);
      expect(mockTripMapProps.riderStale).toBe(true);
      expect(mockTripMapProps.riderHeading).toBeNull();
      expect(mockUseAttention).toHaveBeenLastCalledWith(1);
    });

    it("turns stale while the rider watches, without a new fix", async () => {
      mockRouteResult.route = routed;
      useTripLocation.setState({ coords: { lat: 7.07, lng: 125.61 }, fixAtMs: Date.now() - 40_000, permission: "granted", accuracy: 12 });
      await renderMap(<MapScreen />);
      await screen.findByTestId("trip-panel");
      expect(screen.getByTestId("trip-position-age")).toHaveTextContent(/Position is live/);
      await act(async () => jest.advanceTimersByTime(10_000));
      expect(screen.getByTestId("trip-position-age")).toHaveTextContent(/Position is stale/);
      expect(mockTripMapProps.routeCoordinates).toEqual([]);
    });

    it("says when there is no fix yet rather than drawing a dot", async () => {
      await renderMap(<MapScreen />);
      await screen.findByTestId("trip-panel");
      expect(screen.getByTestId("trip-position-age")).toHaveTextContent("Finding your position");
      expect(screen.getByText("Waiting for your position…")).toBeTruthy();
    });
  });

  it("asks before going offline mid-job", async () => {
    mockAskConfirm.mockResolvedValue(false);
    await renderMap(<MapScreen />);
    await screen.findByTestId("trip-panel");
    await act(async () => fireEvent.press(screen.getByTestId("map-status")));
    expect(mockAskConfirm).toHaveBeenCalledWith(expect.objectContaining({ question: "Go offline during this job?" }));
    expect(screen.getByLabelText(/online/i)).toBeTruthy();
  });
});

/**
 * An FCM row Android drew itself, as expo-notifications names it: tag and id
 * only, with the phone's post time. By default it was posted before the test
 * starts, so any read the map makes has seen it.
 */
/**
 * A row as expo-notifications reports it on iOS: the request identifier is the
 * APNs collapse id, the payload rides on the trigger, and `date` is in
 * **seconds** (`UNNotification.date.timeIntervalSince1970`).
 */
function iosRow(identifier: string, postedAtMs: number, payload: Record<string, string> = {}) {
  return { date: postedAtMs / 1000, request: { identifier, content: { data: null }, trigger: { type: "push", payload } } };
}

function shadeRow(tag: string | null, postedAt = Date.parse(SERVER_NOW) - 5_000) {
  const identifier = `expo-notifications://foreign_notifications?${tag ? `tag=${encodeURIComponent(tag)}&` : ""}id=0`;
  return { date: postedAt, request: { identifier, content: { title: "New delivery job", data: {} }, trigger: { type: "push" } } };
}

describe("offer alerts left in the shade (gridgo-rider#260)", () => {
  let appStateListeners: ((state: string) => void)[] = [];
  const realAppState = AppState.currentState;
  function setAppState(state: "active" | "background") {
    Object.defineProperty(AppState, "currentState", { value: state, configurable: true });
    appStateListeners.forEach((listener) => listener(state));
  }
  let appStateSpy: jest.SpyInstance | null = null;
  const realOS = Platform.OS;
  function setOS(os: "android" | "ios") {
    Object.defineProperty(Platform, "OS", { value: os, configurable: true });
  }
  beforeEach(() => {
    // The rows below are Android's unless a test says otherwise.
    setOS("android");
    appStateListeners = [];
    appStateSpy = jest.spyOn(AppState, "addEventListener").mockImplementation((_event, listener) => {
      appStateListeners.push(listener as (state: string) => void);
      return { remove: () => (appStateListeners = appStateListeners.filter((l) => l !== listener)) } as never;
    });
    Object.defineProperty(AppState, "currentState", { value: "active", configurable: true });
  });
  afterEach(() => {
    setOS(realOS as "android" | "ios");
    appStateSpy?.mockRestore();
    Object.defineProperty(AppState, "currentState", { value: realAppState, configurable: true });
  });

  it("clears the shown offer's alert, and those of offers that have ended, and nothing else", async () => {
    mockPresented = [
      shadeRow("dispatch-offer-ord_offer"),
      shadeRow("dispatch-offer-ord_ended"),
      // A chat, and an untagged row from an older server: not provably an offer, so left alone.
      { date: Date.parse(SERVER_NOW) - 5_000, request: { identifier: "chat-1", content: { data: { type: "order_message", orderId: "ord_offer" } }, trigger: { type: "push" } } },
      shadeRow(null),
    ];
    setRiderOnline(rider.id, true);
    await renderMap(<MapScreen />);
    await screen.findByTestId("offer-sheet");
    await waitFor(() => expect(mockDismiss).toHaveBeenCalledTimes(2));
    expect(mockDismiss.mock.calls.map(([id]) => id).sort()).toEqual([
      "expo-notifications://foreign_notifications?tag=dispatch-offer-ord_ended&id=0",
      "expo-notifications://foreign_notifications?tag=dispatch-offer-ord_offer&id=0",
    ]);
  });

  it("on iOS reads the post time in seconds: clears an ended offer the read saw, keeps a newer one (review of #263)", async () => {
    setOS("ios");
    mockPresented = [
      // iOS keeps the payload: an ended offer with no tag is still known by its data.
      iosRow("ios-1", Date.parse(SERVER_NOW) - 5_000, { type: "dispatch_available", orderId: "ord_gone" }),
      // A newer reservation, known by its collapse id, posted after the read was asked for.
      iosRow("dispatch-offer-ord_new", Date.parse(SERVER_NOW) + 60_000),
    ];
    setRiderOnline(rider.id, true);
    await renderMap(<MapScreen />);
    await screen.findByTestId("offer-sheet");
    await waitFor(() => expect(mockDismiss).toHaveBeenCalledWith("ios-1"));
    await act(async () => {
      await jest.advanceTimersByTimeAsync(1_000);
    });
    expect(mockDismiss).not.toHaveBeenCalledWith("dispatch-offer-ord_new");
  });

  it("keeps a live offer's alert while its card is not on screen, and clears it when the offer runs out", async () => {
    mockPresented = [shadeRow("dispatch-offer-ord_offer")];
    // Offline: the offer is live but not drawn, so the alert is still the rider's way to it.
    await renderMap(<MapScreen />);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(2_000);
    });
    expect(screen.queryByTestId("offer-sheet")).toBeNull();
    expect(mockDismiss).not.toHaveBeenCalled();
    // Past the server's expiry (03:00:20) the offer has ended.
    await act(async () => {
      await jest.advanceTimersByTimeAsync(25_000);
    });
    await waitFor(() => expect(mockDismiss).toHaveBeenCalledWith("expo-notifications://foreign_notifications?tag=dispatch-offer-ord_offer&id=0"));
  });

  it("never touches the shade while the app is in the background, and clears it on return", async () => {
    mockPresented = [shadeRow("dispatch-offer-ord_offer")];
    Object.defineProperty(AppState, "currentState", { value: "background", configurable: true });
    setRiderOnline(rider.id, true);
    await renderMap(<MapScreen />);
    await screen.findByTestId("offer-sheet");
    await act(async () => {
      await jest.advanceTimersByTimeAsync(1_000);
    });
    // The rider has not seen this card: the alert is how they will.
    expect(mockDismiss).not.toHaveBeenCalled();
    await act(async () => setAppState("active"));
    await waitFor(() => expect(mockDismiss).toHaveBeenCalledWith("expo-notifications://foreign_notifications?tag=dispatch-offer-ord_offer&id=0"));
  });

  it("clears a declined offer's alert", async () => {
    setRiderOnline(rider.id, true);
    api.declineOffer.mockResolvedValue({ ok: true });
    await renderMap(<MapScreen />);
    await screen.findByTestId("offer-sheet");
    // A late copy of the alert lands while the card is up; the rider declines.
    mockPresented = [shadeRow("dispatch-offer-ord_offer")];
    mockDismiss.mockClear();
    api.listDispatchOffers.mockResolvedValue({ offers: [], serverTime: SERVER_NOW });
    await act(async () => fireEvent.press(screen.getByRole("button", { name: "Decline" })));
    await screen.findByText(/offering it to the next rider/);
    await waitFor(() => expect(mockDismiss).toHaveBeenCalledWith("expo-notifications://foreign_notifications?tag=dispatch-offer-ord_offer&id=0"));
  });

  it("clears nothing once the map is behind another tab, where its read may be stale", async () => {
    setRiderOnline(rider.id, true);
    const view = await renderMap(<MapScreen />);
    await screen.findByTestId("offer-sheet");
    mockFocused = false;
    await view.rerender(<MapScreen />);
    mockPresented = [shadeRow("dispatch-offer-ord_offer"), shadeRow("dispatch-offer-ord_ended")];
    mockDismiss.mockClear();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(30_000);
    });
    expect(mockDismiss).not.toHaveBeenCalled();
  });

  it.each(["android", "ios"] as const)("keeps a new unseen offer's alert that the map's held read cannot have seen, on %s (review of #263)", async (os) => {
    setOS(os);
    const newRow = (postedAtMs: number) =>
      os === "ios" ? iosRow("dispatch-offer-ord_offer", postedAtMs) : shadeRow("dispatch-offer-ord_offer", postedAtMs);
    const newRowId = os === "ios" ? "dispatch-offer-ord_offer" : "expo-notifications://foreign_notifications?tag=dispatch-offer-ord_offer&id=0";
    // Online, the map reads no offers; the rider leaves the app and the map.
    api.listDispatchOffers.mockResolvedValue({ offers: [], serverTime: SERVER_NOW });
    setRiderOnline(rider.id, true);
    const view = await renderMap(<MapScreen />);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(1_000);
    });
    expect(mockDismiss).not.toHaveBeenCalled();
    await act(async () => setAppState("background"));
    mockFocused = false;
    await view.rerender(<MapScreen />);
    // A new offer's alert lands while they are away, past the 10 s a finished read is reused.
    await act(async () => {
      await jest.advanceTimersByTimeAsync(12_000);
    });
    mockPresented = [newRow(Date.now())];
    // They come back to the map. Its focus refresh is still on its way, so it holds the empty read.
    let answer: (value: { offers: Order[]; serverTime: string }) => void = () => undefined;
    api.listDispatchOffers.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    await act(async () => setAppState("active"));
    mockFocused = true;
    await view.rerender(<MapScreen />);
    expect(api.listDispatchOffers).toHaveBeenCalledTimes(2);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(1_000);
    });
    // Absence from a read asked for before the alert proves nothing.
    expect(mockDismiss).not.toHaveBeenCalled();
    // The refresh answers with the offer and its card is on screen: now its alert may go.
    await act(async () => answer({ offers: [offered], serverTime: new Date().toISOString() }));
    await screen.findByTestId("offer-sheet");
    await waitFor(() => expect(mockDismiss).toHaveBeenCalledWith(newRowId));
  });

  it("dismisses nothing when the app leaves the front while the tray lookup is out (review of #263)", async () => {
    let tray: (rows: unknown[]) => void = () => undefined;
    mockTrayLookup = new Promise((resolve) => (tray = resolve));
    setRiderOnline(rider.id, true);
    await renderMap(<MapScreen />);
    await screen.findByTestId("offer-sheet");
    await act(async () => setAppState("background"));
    await act(async () => tray([shadeRow("dispatch-offer-ord_offer")]));
    await act(async () => {
      await jest.advanceTimersByTimeAsync(1_000);
    });
    expect(mockDismiss).not.toHaveBeenCalled();
  });
});
