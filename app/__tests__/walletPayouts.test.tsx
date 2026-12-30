import { DesignPreview } from "@/hooks/useDesignPreview";
import { fireEvent, render, screen } from "@testing-library/react-native";

import type { Order, RiderPayout, RiderPayoutSummary, WalletDelivery } from "@/lib/api";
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
  getRiderPayoutAccount: jest.fn(),
  listRiderPayouts: jest.fn(),
}));

const api = jest.requireMock("@/lib/api") as Record<
  "listOrders" | "getSettings" | "getRiderWallet" | "getRiderPayoutAccount" | "listRiderPayouts",
  jest.Mock
>;
const router = (jest.requireMock("expo-router") as { router: { push: jest.Mock } }).router;

const rider = {
  id: "user_rider",
  email: "rider@example.test",
  name: "Sample Rider",
  role: "rider" as const,
  verificationStatus: "approved" as const,
};

const now = new Date();
const deliveredAt = new Date(now.getTime() - 60_000).toISOString();
// Later today if the test runs before 4 PM, else tomorrow: either way a real day label.
const cutoff = new Date(now);
cutoff.setHours(16, 0, 0, 0);
if (cutoff.getTime() <= now.getTime()) cutoff.setDate(cutoff.getDate() + 1);

function order(id: string, title: string): Order {
  return {
    id,
    state: "delivered",
    riderId: "user_rider",
    title,
    deliveryFeeMinor: 14_900,
    riderCommissionBps: 8_000,
    riderPayoutMinor: 11_920,
    createdAt: deliveredAt,
    updatedAt: deliveredAt,
    timeline: [{ at: deliveredAt, state: "delivered", by: "user_rider", note: "" }],
    dropoff: { lat: 7.07, lng: 125.61, label: "Sample Office" },
  } as unknown as Order;
}

function delivery(orderId: string, payoutStatus: WalletDelivery["payoutStatus"]): WalletDelivery {
  return {
    orderId,
    completedAt: deliveredAt,
    deliveryFeeMinor: 14_900,
    riderCommissionBps: 8_000,
    riderPayoutMinor: 11_920,
    gridgoDeliveryShareMinor: 2_980,
    commissionFree: false,
    serviceFeeCustodyMinor: 0,
    shopDeductionCustodyMinor: 0,
    payoutStatus,
    payoutId: null,
    simulated: false,
  };
}

function summary(patch: Partial<RiderPayoutSummary> = {}): RiderPayoutSummary {
  return {
    toBePaid: { amountMinor: 23_840, deliveryCount: 2 },
    onHold: { amountMinor: 0, deliveryCount: 0 },
    paid: { amountMinor: 17_800, deliveryCount: 1 },
    failed: { amountMinor: 0, deliveryCount: 0 },
    date: "2026-12-02",
    cutoffAt: cutoff.toISOString(),
    payoutTime: "16:00",
    timeZone: "Asia/Manila",
    nextCutoffAt: cutoff.toISOString(),
    simulated: false,
    ...patch,
  };
}

function walletRead(payouts: RiderPayoutSummary | undefined, deliveries: WalletDelivery[]) {
  return {
    wallet: { balanceMinor: 0, reservedMinor: 0, availableMinor: 0, lowBalance: false, topupAmountsMinor: [], payouts },
    activity: [],
    incidents: [],
    deliveries,
  };
}

const paid: RiderPayout = {
  id: "rpo_1",
  status: "paid",
  date: "2026-12-01",
  cutoffAt: "2026-12-01T08:00:00.000Z",
  createdAt: "2026-12-01T08:00:05.000Z",
  simulated: false,
  deliveryCount: 1,
  amountMinor: 17_800,
  orders: [{ orderId: "ord_paid", completedAt: "2026-12-01T03:00:00.000Z", amountMinor: 17_800, commissionFree: true, onHold: false }],
  paidAt: "2026-12-01T09:12:00.000Z",
  reference: "TRANSFER-123",
  receiptFileId: "file_receipt",
  failedAt: null,
  failureCode: null,
  failureMessage: null,
};

const account = {
  accountName: "Juan D.",
  holder: "mine" as const,
  version: 1,
  updatedAt: deliveredAt,
  qr: { fileId: "file_qr" },
  consent: { accepted: true, wording: "I authorize GRIDGO." },
};

describe("Wallet: daily payouts", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useSession.setState({ user: rider });
    api.listOrders.mockResolvedValue([order("ord_a", "Sample Print Shop"), order("ord_b", "Second Shop")]);
    api.getSettings.mockResolvedValue({ issueWindowHours: 24, deliveryFeeBands: [], cash: { enabled: false } });
    api.getRiderPayoutAccount.mockResolvedValue({ payoutAccount: account, consentWording: "I authorize GRIDGO." });
    api.listRiderPayouts.mockResolvedValue({ payouts: [paid], nextOffset: null });
  });

  it("preview keeps today's earnings separate from payouts, preserves holds and opens payout details", async () => {
    api.getRiderWallet.mockResolvedValue(walletRead(summary(), [delivery("ord_a", "on_hold")]));
    await render(<DesignPreview.Provider value><WalletScreen /></DesignPreview.Provider>);
    expect(await screen.findByTestId("today-ticket")).toHaveTextContent(/EARNED TODAY/);
    expect(screen.getByText("On hold")).toBeTruthy();
    expect(screen.queryByTestId("wallet-card")).toBeNull();
    await fireEvent.press(screen.getByText("Payout details"));
    expect(router.push).toHaveBeenCalledWith("/wallet/payout");
  });

  it("leads with To be paid, the next payout time, Paid, and the way to Payout details", async () => {
    api.getRiderWallet.mockResolvedValue(walletRead(summary(), [delivery("ord_a", "to_be_paid"), delivery("ord_b", "to_be_paid")]));
    await render(<WalletScreen />);
    expect(await screen.findByText("TO BE PAID")).toBeTruthy();
    expect(screen.getByTestId("payouts-next").props.children).toMatch(/^2 deliveries · Next payout (today|tomorrow) after 4:00/);
    expect(screen.getByLabelText("Paid, ₱178.00, 1 delivery")).toBeTruthy();
    expect(screen.getByText("Juan D.")).toBeTruthy();
    expect(screen.getAllByText("To be paid").length).toBeGreaterThanOrEqual(2);
    // Cash is off and the cash wallet is empty: it steps aside.
    expect(screen.queryByTestId("wallet-card")).toBeNull();
    expect(screen.queryByText(/Top up/)).toBeNull();

    fireEvent.press(screen.getByLabelText("Payout details"));
    expect(router.push).toHaveBeenCalledWith("/wallet/payout");
  });

  it("a failed payout says so and opens the payout QR", async () => {
    api.getRiderWallet.mockResolvedValue(
      walletRead(summary({ failed: { amountMinor: 11_920, deliveryCount: 1 } }), [delivery("ord_a", "failed")]),
    );
    await render(<WalletScreen />);
    expect(await screen.findByText("We could not pay you today. Check your payout QR.")).toBeTruthy();
    expect(screen.getByText(/₱119.20 for 1 delivery moves to the next payout/)).toBeTruthy();
    fireEvent.press(screen.getByText("Check payout QR"));
    expect(router.push).toHaveBeenCalledWith("/wallet/payout");
  });

  it("an earning held by an open report shows On hold with the reason", async () => {
    api.getRiderWallet.mockResolvedValue(
      walletRead(summary({ onHold: { amountMinor: 11_920, deliveryCount: 1 } }), [delivery("ord_a", "on_hold")]),
    );
    await render(<WalletScreen />);
    expect(await screen.findByTestId("payouts-on-hold")).toBeTruthy();
    expect(screen.getByText(/A report about one delivery is open/)).toBeTruthy();
    expect(screen.getAllByText("On hold").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText(/A report about this delivery is open/)).toBeTruthy();
  });

  it("no payout QR yet: the card asks for one", async () => {
    api.getRiderPayoutAccount.mockResolvedValue({ payoutAccount: null, consentWording: "I authorize GRIDGO." });
    api.getRiderWallet.mockResolvedValue(walletRead(summary(), []));
    await render(<WalletScreen />);
    expect(await screen.findByText("Add your payout QR")).toBeTruthy();
    expect(screen.getByText("Add the QR GRIDGO pays you to")).toBeTruthy();
  });

  it("history: a paid payout with its date, reference and the deliveries it covered", async () => {
    api.getRiderWallet.mockResolvedValue(walletRead(summary(), []));
    await render(<WalletScreen />);
    const row = await screen.findByTestId("payout-row");
    expect(row).toBeTruthy();
    expect(screen.getByText(/Ref TRANSFER-123$/)).toBeTruthy();
    expect(screen.queryByTestId("payout-orders")).toBeNull();
    fireEvent.press(screen.getByLabelText(/^Paid, ₱178.00, 1 delivery, /));
    expect(await screen.findByTestId("payout-orders")).toBeTruthy();
    expect(screen.getByText("Commission-free")).toBeTruthy();
  });

  it("an older API without payouts keeps the wallet as it was", async () => {
    api.getRiderWallet.mockResolvedValue(walletRead(undefined, []));
    await render(<WalletScreen />);
    expect(await screen.findByTestId("wallet-card")).toBeTruthy();
    expect(screen.queryByText("TO BE PAID")).toBeNull();
    expect(screen.queryByTestId("payout-history")).toBeNull();
  });
});
