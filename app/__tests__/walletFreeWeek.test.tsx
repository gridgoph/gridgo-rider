import { render, screen } from "@testing-library/react-native";

import { DesignPreview } from "@/hooks/useDesignPreview";
import type { Order, WalletDelivery } from "@/lib/api";
import type { CommissionFree } from "@/lib/riderOnboarding";
import { useSession } from "@/store/session";

import WalletScreen from "@/app/(tabs)/wallet";

jest.mock("expo-router", () => ({
  router: { replace: jest.fn(), push: jest.fn() },
  useRouter: () => jest.requireMock("expo-router").router,
  useFocusEffect: (callback: () => void) => {
    const { useEffect } = jest.requireActual<typeof import("react")>("react");
    useEffect(callback, [callback]);
  },
}));

jest.mock("@/lib/api", () => ({
  ...jest.requireActual("@/lib/api"),
  listOrders: jest.fn(),
  getSettings: jest.fn(),
  getRiderWallet: jest.fn(),
  getRiderPayoutAccount: jest.fn(async () => ({ payoutAccount: null, consentWording: "" })),
  listRiderPayouts: jest.fn(async () => ({ payouts: [], nextOffset: null })),
}));

const api = jest.requireMock("@/lib/api") as {
  listOrders: jest.Mock;
  getSettings: jest.Mock;
  getRiderWallet: jest.Mock;
};

const rider = {
  id: "user_rider",
  email: "rider@example.test",
  name: "Sample Rider",
  role: "rider" as const,
  verificationStatus: "approved" as const,
};

const deliveredAt = new Date().toISOString();

const order = {
  id: "order_free",
  state: "delivered",
  clientId: "user_client",
  supplierId: "user_supplier",
  riderId: "user_rider",
  productId: "prod",
  title: "Sample Print Shop",
  quantity: 1,
  size: "A4",
  material: "matte",
  deadline: null,
  address: "Sample Street",
  zone: "zone_a",
  subtotalMinor: 50_000,
  totalMinor: 64_900,
  downpaymentMinor: 0,
  balanceMinor: 0,
  deliveryFeeMinor: 14_900,
  riderCommissionBps: 10_000,
  riderPayoutMinor: 14_900,
  paymentMethod: "qr_manual",
  paymentStatus: "paid",
  promisedDate: null,
  artworkName: null,
  createdAt: deliveredAt,
  updatedAt: deliveredAt,
  timeline: [{ at: deliveredAt, state: "delivered", by: "user_rider", note: "" }],
  pickup: { lat: 7.06, lng: 125.6, label: "Sample Print Shop" },
  dropoff: { lat: 7.07, lng: 125.61, label: "Sample Office" },
} as unknown as Order;

const freeRow: WalletDelivery = {
  orderId: "order_free",
  completedAt: deliveredAt,
  deliveryFeeMinor: 14_900,
  riderCommissionBps: 10_000,
  riderPayoutMinor: 14_900,
  gridgoDeliveryShareMinor: 0,
  commissionFree: true,
  serviceFeeCustodyMinor: 0,
  shopDeductionCustodyMinor: 0,
};

const active: CommissionFree = {
  enabled: true,
  state: "active",
  commissionFreeStartDate: "2026-11-27",
  commissionFreeEndDate: "2026-12-04T15:59:59.999Z",
  totalDays: 7,
  day: 1,
  riderCommissionBps: 10_000,
};

function walletRead(commissionFree: CommissionFree | undefined, deliveries: WalletDelivery[]) {
  return {
    wallet: { balanceMinor: 0, reservedMinor: 0, availableMinor: 0, lowBalance: false, topupAmountsMinor: [], commissionFree },
    activity: [],
    incidents: [],
    deliveries,
  };
}

describe("Wallet: the commission-free week", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useSession.setState({ user: rider });
    api.listOrders.mockResolvedValue([order]);
    api.getSettings.mockResolvedValue({ issueWindowHours: 24, deliveryFeeBands: [], riderCommissionBps: 8_000 });
  });

  it.each([true, false])("shows the saved hub share before collection, preview %s", async (preview) => {
    api.listOrders.mockResolvedValue([{ ...order, state: "awaiting_collection", fulfillmentMode: "pickup", timeline: [] }]);
    api.getRiderWallet.mockResolvedValue(walletRead(undefined, [
      { ...freeRow, commissionFree: false, riderPayoutMinor: 11920, riderCommissionBps: 8000 },
    ]));
    await render(<DesignPreview.Provider value={preview}><WalletScreen /></DesignPreview.Provider>);
    expect(await screen.findByText(/₱119.20 across 1 delivery/)).toBeTruthy();
  });

  it("active: the card, the free row's fee and a GRIDGO share of zero, and the note on what comes after", async () => {
    api.getRiderWallet.mockResolvedValue(walletRead(active, [freeRow]));
    await render(<WalletScreen />);
    expect(await screen.findByText("COMMISSION-FREE")).toBeTruthy();
    expect(screen.getByText("Day 1 of 7")).toBeTruthy();
    expect(screen.getByText("You keep 100% until Dec 4, 11:59 PM")).toBeTruthy();
    expect(screen.getByText("Today · Delivery fee ₱149")).toBeTruthy();
    expect(screen.getByText("GRIDGO share ₱0")).toBeTruthy();
    expect(
      screen.getByText("After Dec 4, the normal 80% rider share applies. We'll remind you a day before."),
    ).toBeTruthy();
  });

  it("before the first delivery: the card says when the days start", async () => {
    api.listOrders.mockResolvedValue([]);
    api.getRiderWallet.mockResolvedValue(
      walletRead({ ...active, state: "before_first_delivery", commissionFreeStartDate: null, commissionFreeEndDate: null, day: 0 }, []),
    );
    await render(<WalletScreen />);
    expect(await screen.findByText("Keep 100% for your first 7 days")).toBeTruthy();
    expect(screen.getByText("Your 7 days start on your first delivery.")).toBeTruthy();
  });

  it("switched off: no card, no note and no share line, even for a delivery that was free", async () => {
    api.getRiderWallet.mockResolvedValue(walletRead({ ...active, enabled: false, riderCommissionBps: 8_000 }, [freeRow]));
    await render(<WalletScreen />);
    expect(await screen.findByText("Sample Print Shop")).toBeTruthy();
    expect(screen.queryByText("COMMISSION-FREE")).toBeNull();
    expect(screen.queryByText(/GRIDGO share/)).toBeNull();
    expect(screen.queryByText(/We'll remind you a day before/)).toBeNull();
  });

  it("an older API without the field shows nothing new", async () => {
    api.getRiderWallet.mockResolvedValue(walletRead(undefined, []));
    await render(<WalletScreen />);
    expect(await screen.findByText("Sample Print Shop")).toBeTruthy();
    expect(screen.queryByText("COMMISSION-FREE")).toBeNull();
  });
});
