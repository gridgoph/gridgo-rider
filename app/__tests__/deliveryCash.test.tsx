import { redelivery } from "@/test/redelivery";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";

import { useCashNoShowRecord } from "@/hooks/useCashNoShowRecord";
import { DesignPreview } from "@/hooks/useDesignPreview";
import { useCashNoShow } from "@/store/cashNoShow";
import { useSession } from "@/store/session";
import { AppState } from "react-native";

import type { Order, OrderCashDetail } from "@/lib/api";

const mockRouter = { back: jest.fn(), replace: jest.fn(), push: jest.fn() };

/** Whether the delivery screen is on top; flipped by `blur()` / `focus()`. */
let mockFocused = true;
const mockFocusListeners = new Set<() => void>();
jest.mock("expo-router", () => ({
  useFocusEffect: (callback: () => void | (() => void)) => {
    const React = jest.requireActual<typeof import("react")>("react");
    const [, rerender] = React.useReducer((n: number) => n + 1, 0);
    React.useEffect(() => {
      mockFocusListeners.add(rerender);
      return () => {
        mockFocusListeners.delete(rerender);
      };
    }, []);
    const focused = mockFocused;
    React.useEffect(() => (focused ? callback() : undefined), [callback, focused]);
  },
  useLocalSearchParams: () => ({ orderId: "ord_1" }),
  useRouter: () => mockRouter,
}));

jest.mock("@/lib/api", () => ({
  ...jest.requireActual("@/lib/api"),
  getOrder: jest.fn(),
  health: jest.fn(),
  storageStatus: () => "available",
  recordDelivery: jest.fn(),
  recordArrival: jest.fn(),
  getAcknowledgementReceipt: jest.fn(),
  prepareAcknowledgementReceipt: jest.fn(),
  // No handover code on these jobs: the cash is the subject here.
  getHandover: jest.fn(() => Promise.resolve(null)),
  getOrderCash: jest.fn(),
  collectCashAtDoor: jest.fn(),
  getGroupBackup: jest.fn(),
}));

let mockCamera = false;
/** Evidence already stored, so the only thing left on the screen is the receipt. */
jest.mock("@/hooks/useProofEvidence", () => ({
  useProofEvidence: (args: unknown) => mockCamera ? jest.requireActual("@/hooks/useProofEvidence").useProofEvidence(args) : ({
    evidence: {
      kind: "photo",
      uri: "file:///cache/door.jpg",
      fileName: "door.jpg",
      mimeType: "image/jpeg",
      capturedAt: "2026-09-25T09:00:00.000Z",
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

/** The live invalidation `useTripOrder` listens to, fired by hand. */
let mockLiveRefresh: (() => void) | null = null;
jest.mock("@/hooks/useLiveRefresh", () => ({
  useLiveRefresh: (_topics: string[], onRefresh: () => void) => {
    mockLiveRefresh = onRefresh;
  },
}));

// The real proof hook handles the file, upload checkpoint and retry.
jest.mock("@/components/EvidenceCapture", () => ({
  EvidenceCapture: ({ onTakePhoto, onRetry }: { onTakePhoto: () => void; onRetry: () => void }) => {
    const { Button } = jest.requireActual("react-native");
    return (
      <>
        <Button title="Take door photo" onPress={onTakePhoto} />
        <Button title="Retry photo upload" onPress={onRetry} />
      </>
    );
  },
}));

// The reminder card has its own suite (deliveryReminder); here it is ticked so
// the gate under test is the only one left.
jest.mock("@/components/HandoffReminderCard", () => ({
  HandoffReminderCard: ({ onReminded }: { onReminded: (value: boolean) => void }) => {
    jest.requireActual<typeof import("react")>("react").useEffect(() => onReminded(true), [onReminded]);
    return null;
  },
}));

// The pad draws on a native canvas; here it is a button that "signs", and a
// handle whose PNG is a fixed path.
jest.mock("@/components/SignaturePad", () => {
  const React = jest.requireActual<typeof import("react")>("react");
  const { Pressable } = jest.requireActual<typeof import("react-native")>("react-native");
  return {
    SignaturePad: React.forwardRef(function MockPad(
      props: { onSignedChange?: (signed: boolean) => void; onStrokesChange?: (strokes: unknown[], width: number) => void },
      ref: React.Ref<unknown>,
    ) {
      React.useImperativeHandle(ref, () => ({
        toPngFile: async () => "file:///cache/receipt-signature.png",
        clear: () => undefined,
        undo: () => undefined,
      }));
      return (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Sign here"
          onPress={() => {
            props.onStrokesChange?.([[{ x: 1, y: 1 }]], 300);
            props.onSignedChange?.(true);
          }}
        />
      );
    }),
  };
});

const mockUploadEvidence = jest.fn();
jest.mock("@/lib/attachments", () => ({
  ...jest.requireActual("@/lib/attachments"),
  uploadEvidence: (...args: unknown[]) => mockUploadEvidence(...args),
}));
jest.mock("@/lib/proofPhoto", () => ({
  ...jest.requireActual("@/lib/proofPhoto"),
  captureProofPhoto: async () => ({
    ok: true,
    evidence: {
      kind: "photo", uri: "file:///door.jpg", fileName: "door.jpg",
      mimeType: "image/jpeg", capturedAt: "2026-10-08T09:00:00.000Z", sizeBytes: 2048,
    },
  }),
  receiptSignatureEvidence: async (uri: string) => ({
    kind: "signature",
    uri,
    fileName: "delivery-signature.png",
    mimeType: "image/png",
    capturedAt: "2026-10-21T01:01:00.000Z",
    sizeBytes: 900,
  }),
}));

// The screen is imported after its native pieces are mocked above.
// eslint-disable-next-line import/first
import DeliveryProofScreen from "@/app/trip/delivery";

const actual = jest.requireActual("@/lib/api") as typeof import("@/lib/api");
const api = jest.requireMock("@/lib/api") as {
  getOrder: jest.Mock;
  health: jest.Mock;
  recordDelivery: jest.Mock;
  recordArrival: jest.Mock;
  getAcknowledgementReceipt: jest.Mock;
  prepareAcknowledgementReceipt: jest.Mock;
  getOrderCash: jest.Mock;
  collectCashAtDoor: jest.Mock;
  getGroupBackup: jest.Mock;
};

/*
  Cash at the door (gridgo-api#360), against the real delivery screen, receipt
  hook, order and cash-record hooks. Only the network is mocked.
*/

const AMOUNTS = { shopMinor: 1_000, collectMinor: 10_350, gridgoMinor: 2_230, riderMinor: 7_120 };

function cashAtDoor(version: number, status = "due"): Order {
  return {
    id: "ord_1",
    clientId: "user_client",
    supplierId: "user_supplier",
    riderId: "user_rider",
    riderAssignedAt: "2026-11-18T00:10:00.000Z",
    state: "out_for_delivery",
    fulfillmentMode: "delivery",
    title: "Flyers x100",
    quantity: 1,
    address: "Bajada, Davao City",
    zone: "davao_central",
    deliveryFeeMinor: 6_000,
    payments: { final_online: { status: "not_required", amountMinor: 0 } },
    cash: { method: "cash", version, status, noShowWaitSeconds: 600 },
    cashAmounts: AMOUNTS,
    pickup: { lat: 7.06, lng: 125.6, label: "PrintRight, Matina" },
    dropoff: { lat: 7.07, lng: 125.61, label: "Bajada" },
    pickupChecklist: null,
    timeline: [],
    deliveryMilestones: [
      { code: "on_the_way", label: "On the way to you", status: "completed", at: "2026-11-18T00:40:00.000Z" },
      { code: "arrived", label: "Arrived", status: "completed", at: "2026-11-18T01:00:00.000Z" },
    ],
  } as unknown as Order;
}

function cashRecord(version: number, patch: Partial<OrderCashDetail> = {}): OrderCashDetail {
  return {
    version,
    status: "due",
    amountDueMinor: 10_350,
    shopPaidAt: "2026-11-18T00:20:00.000Z",
    collectedAt: null,
    noShowApprovedAt: null,
    repaymentConfirmedAt: null,
    amounts: AMOUNTS,
    ...patch,
  };
}

const cashReceipt = {
  version: 1,
  orderId: "ord_1",
  orderNumber: "ord_1",
  arNumber: "AR-0000000007",
  issuedAt: "2026-11-18T01:05:00.000Z",
  issuedTo: "José Muñoz",
  currency: "PHP",
  lines: [{ id: "line_1", description: "Flyers", quantity: 1, unitPriceMinor: 4_350, subtotalMinor: 4_350 }],
  deliveryFeeMinor: 6_000,
  organizationDiscountMinor: 0,
  voucherDiscountMinor: 0,
  roundingAdjustmentMinor: 0,
  grandTotalMinor: 10_350,
  payments: [
    { code: "initial", type: "cash", method: "cash", reference: null, amountMinor: 10_350, amountReceivedMinor: 10_350, changeMinor: 0 },
  ],
  note: "This temporary receipt acknowledges initial receipt pending final processing.",
};

const notIssued = () => new actual.ApiError(404, { error: "acknowledgement_receipt_not_found" });
const RECORD = "Record ₱103.50 received";
const received = () => screen.getByTestId("cash-received-confirm");

/** The server's state, changed by each test the way the API would. */
let server: { order: Order; cash: OrderCashDetail; receipt: typeof cashReceipt | null };

async function openAtDoor() {
  await render(<DeliveryProofScreen />);
  await screen.findByRole("button", { name: RECORD });
  await fireEvent.press(received());
}

/** Operations' live invalidation reaches the phone, as it does after any cash change. */
async function liveRefresh() {
  await act(async () => {
    mockLiveRefresh?.();
  });
}

async function focusDelivery(focused: boolean) {
  await act(async () => {
    mockFocused = focused;
    mockFocusListeners.forEach((listener) => listener());
  });
}

// A second screen reads a newer cash record while delivery is underneath it.
function NoShowRead({ detail }: { detail: OrderCashDetail }) {
  useCashNoShowRecord("ord_1", cashAtDoor(detail.version), detail);
  return null;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockUploadEvidence.mockReset();
  mockFocused = true;
  mockCamera = false;
  jest.spyOn(AppState, "addEventListener").mockImplementation(
    () => ({ remove: () => undefined }) as ReturnType<typeof AppState.addEventListener>,
  );
  useSession.setState({
    user: { id: "user_rider", email: "rider@example.test", name: "Rider", role: "rider", verificationStatus: "approved" },
  } as never);
  useCashNoShow.setState({ byOrder: {}, hydrated: true, serverVersion: {}, waits: {} });
  server = { order: cashAtDoor(2), cash: cashRecord(2), receipt: null };
  api.health.mockResolvedValue({});
  api.getOrder.mockImplementation(async () => server.order);
  api.getOrderCash.mockImplementation(async () => server.cash);
  api.getAcknowledgementReceipt.mockImplementation(async () => {
    if (!server.receipt) throw notIssued();
    return server.receipt;
  });
});

it("prepares and signs the prepaid redelivery receipt without collecting the original cash again", async () => {
  server.order = { ...server.order, ...redelivery };
  api.prepareAcknowledgementReceipt.mockResolvedValueOnce({
    ...cashReceipt, deliveryFeeMinor: 9900, grandTotalMinor: 20900,
    lines: [{ ...cashReceipt.lines[0], unitPriceMinor: 11000, subtotalMinor: 11000 }],
    payments: [12000, 8900].map((amountMinor, i) => ({
      code: i ? "redelivery" : "initial", type: "digital", method: "qr_manual",
      reference: i ? "REDELIVER-2" : "REPAY-1", amountMinor, amountReceivedMinor: null, changeMinor: null,
    })),
  });
  mockUploadEvidence.mockReturnValueOnce({ result: Promise.resolve({ acknowledgement_signature: "fil_sig" }), cancel: jest.fn() });
  api.recordDelivery.mockResolvedValueOnce({ ...server.order, state: "issue_window_open" });
  await render(<DeliveryProofScreen />);
  await screen.findByText(cashReceipt.arNumber);
  expect(screen.queryByTestId("cash-collection")).toBeNull();
  expect(api.getOrderCash).not.toHaveBeenCalled();
  await fireEvent.changeText(screen.getByLabelText("Name of the person receiving the package"), "Recipient");
  await fireEvent.press(screen.getByRole("button", { name: "Sign here" }));
  await fireEvent.press(screen.getByText("Confirm delivery"));
  await waitFor(() => expect(api.recordDelivery).toHaveBeenCalledWith("ord_1", expect.objectContaining({
    evidenceFileId: "fil_door", receiptMode: "digital",
    acknowledgementSignature: { fileId: "fil_sig", signerName: "Recipient", arNumber: cashReceipt.arNumber },
  }), expect.stringMatching(/^rider-delivery-/)));
  expect(api.collectCashAtDoor).not.toHaveBeenCalled();
});

describe("collecting the client's cash when the reply is lost (cash review P1-1)", () => {
  it("shows the receipt the server issued, never the collect action again", async () => {
    await openAtDoor();
    // The server records the collection and issues the receipt; the reply never arrives.
    api.collectCashAtDoor.mockImplementationOnce(async () => {
      server = { order: cashAtDoor(3, "collected"), cash: cashRecord(3, { collectedAt: "2026-11-18T01:05:00.000Z" }), receipt: cashReceipt };
      throw new TypeError("Network request failed");
    });
    await fireEvent.press(screen.getByRole("button", { name: RECORD }));
    await screen.findByText("Delivery not recorded");

    await liveRefresh();

    expect(await screen.findByText("AR-0000000007")).toBeTruthy();
    expect(screen.queryByRole("button", { name: RECORD })).toBeNull();
    expect(screen.queryByTestId("cash-received-confirm")).toBeNull();
    expect(api.collectCashAtDoor).toHaveBeenCalledTimes(1);
  });

  it("a retry resends the first request exactly — same body, same key — even after the cash record moved", async () => {
    await openAtDoor();
    api.collectCashAtDoor.mockRejectedValueOnce(new TypeError("Network request failed"));
    await fireEvent.press(screen.getByRole("button", { name: RECORD }));
    await screen.findByText("Delivery not recorded");

    // Something else moved the cash version; the collection is not on the server.
    server = { ...server, order: cashAtDoor(3), cash: cashRecord(3) };
    await liveRefresh();
    await waitFor(() => expect(api.getOrderCash).toHaveBeenCalledTimes(2));

    api.collectCashAtDoor.mockImplementationOnce(async () => {
      server = { order: cashAtDoor(4, "collected"), cash: cashRecord(4, { collectedAt: "2026-11-18T01:06:00.000Z" }), receipt: cashReceipt };
      return { cash: { version: 4, status: "collected" }, receipt: cashReceipt };
    });
    await waitFor(() => expect(screen.getByRole("button", { name: RECORD })).toBeTruthy());
    if (received().props.accessibilityState?.checked !== true) await fireEvent.press(received());
    await fireEvent.press(screen.getByRole("button", { name: RECORD }));

    expect(await screen.findByText("AR-0000000007")).toBeTruthy();
    const [first, second] = api.collectCashAtDoor.mock.calls;
    expect(second).toEqual(first);
    expect(first[1]).toEqual({ expectedVersion: 2, amountReceivedMinor: 10_350, evidenceFileId: "fil_door" });
  });

  it("a definite refusal starts a new request on the next tap, with the fresh version", async () => {
    await openAtDoor();
    api.collectCashAtDoor.mockImplementationOnce(async () => {
      server = { ...server, order: cashAtDoor(3), cash: cashRecord(3) };
      throw new actual.ApiError(409, { error: "cash_stale" });
    });
    await fireEvent.press(screen.getByRole("button", { name: RECORD }));
    await waitFor(() => expect(api.getOrderCash).toHaveBeenCalledTimes(2));

    api.collectCashAtDoor.mockResolvedValueOnce({ cash: { version: 4, status: "collected" }, receipt: cashReceipt });
    if (received().props.accessibilityState?.checked !== true) await fireEvent.press(received());
    await fireEvent.press(screen.getByRole("button", { name: RECORD }));

    expect(await screen.findByText("AR-0000000007")).toBeTruthy();
    const [first, second] = api.collectCashAtDoor.mock.calls;
    expect(second[1].expectedVersion).toBe(3);
    expect(second[2]).not.toBe(first[2]);
  });
});

describe("a no-show report Operations rejected (cash review P1-2)", () => {
  const STARTED = "2026-11-18T01:01:00.000Z";
  const REPORTED = "2026-11-18T01:12:00.000Z";

  beforeEach(() => {
    useCashNoShow.setState({
      byOrder: { ord_1: { startedAtMs: Date.parse(STARTED), contactMethod: "call", reportedAtMs: Date.parse(REPORTED) } },
      hydrated: true,
      serverVersion: {},
    });
  });

  it("while the report stands, the door holds and the collect action stays away", async () => {
    server.cash = cashRecord(5, { noShowStartedAt: STARTED, noShowReportedAt: REPORTED });
    await render(<DeliveryProofScreen />);
    await waitFor(() => expect(api.getOrderCash).toHaveBeenCalled());
    expect(screen.queryByRole("button", { name: RECORD })).toBeNull();
    expect(await screen.findByText("No-show reported")).toBeTruthy();
    expect(screen.getByLabelText("Navigate in your maps app").props.accessibilityHint).toMatch(/GRIDGO Office/);
    expect(screen.getByText("Back to the map")).toBeTruthy();
    expect(useCashNoShow.getState().byOrder.ord_1?.reportedAtMs).toBe(Date.parse(REPORTED));
  });

  it.each(["report", "server wait only", "local wait only", "replacement wait"])("requires fresh door proof after rejection with %s observed", async (observed) => {
    mockCamera = true;
    if (observed === "server wait only" || observed === "replacement wait") {
      server = { ...server, order: cashAtDoor(4), cash: cashRecord(4, { noShowStartedAt: STARTED, noShowReportedAt: null }) };
    }
    useCashNoShow.setState({ byOrder: {} });
    for (const fileId of ["fil_first", "fil_fresh"]) {
      mockUploadEvidence.mockImplementationOnce(({ onPhase }) => {
        onPhase({ phase: "stored", fileId });
        return { cancel: jest.fn(), result: Promise.resolve({ delivery_photo: fileId }) };
      });
    }
    await render(<DeliveryProofScreen />);
    const record = () => screen.getByRole("button", { name: RECORD });
    const takePhoto = () => fireEvent.press(screen.getByText("Take door photo"));
    await screen.findByRole("button", { name: RECORD });
    await takePhoto();
    await fireEvent.press(received());
    expect(record()).toBeEnabled();
    await fireEvent.press(screen.getByText("Client not here or won't pay"));
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: "/trip/no-show", params: { orderId: "ord_1" } });

    // With a lost POST reply and a delayed live update, the first new
    // detail the rider sees can be the rejection, skipping version 5.
    if (observed === "local wait only") {
      await act(async () => useCashNoShow.getState().started("ord_1", "call", Date.parse(STARTED), 4));
    }
    if (observed === "report") {
      server = { ...server, order: cashAtDoor(5), cash: cashRecord(5, { noShowStartedAt: STARTED, noShowReportedAt: REPORTED }) };
      await liveRefresh();
      await screen.findByText("Back to the map");
    }
    const newWait = observed === "replacement wait" ? "2026-11-18T02:10:00.000Z" : null;
    const version = newWait ? 7 : 6;
    server = { ...server, order: cashAtDoor(version), cash: cashRecord(version, { noShowStartedAt: newWait, noShowReportedAt: null }) };
    await liveRefresh();
    await screen.findByRole("button", { name: RECORD });
    expect(record()).toBeDisabled();
    expect(received()).toBeDisabled();
    expect(received().props.accessibilityState.checked).toBe(false);
    await fireEvent.press(record());
    expect(api.collectCashAtDoor).not.toHaveBeenCalled();
    await takePhoto();
    expect(record()).toBeDisabled();
    await fireEvent.press(received());
    api.collectCashAtDoor.mockResolvedValueOnce({ cash: { version: version + 1, status: "collected" }, receipt: cashReceipt });
    await fireEvent.press(record());
    expect(api.collectCashAtDoor).toHaveBeenCalledTimes(1);
    expect(api.collectCashAtDoor.mock.calls[0][1]).toEqual({ evidenceFileId: "fil_fresh", expectedVersion: version, amountReceivedMinor: 10_350 });
  });

  it.each([false, true])("drops cash proof when no-show alone observes rejection and starts another wait, preview %s", async (preview) => {
    mockCamera = true;
    useCashNoShow.setState({ byOrder: {} });
    for (const fileId of ["fil_first", "fil_fresh"]) {
      mockUploadEvidence.mockImplementationOnce(({ onPhase }) => {
        onPhase({ phase: "stored", fileId });
        return { cancel: jest.fn(), result: Promise.resolve({ delivery_photo: fileId }) };
      });
    }
    const stack = (detail?: OrderCashDetail) => (
      <DesignPreview.Provider value={preview}>
        <DeliveryProofScreen />
        {detail && <NoShowRead detail={detail} />}
      </DesignPreview.Provider>
    );
    await render(stack());
    const record = () => screen.getByRole("button", { name: RECORD });
    const photo = () => fireEvent.press(screen.getByText("Take door photo"));
    await screen.findByRole("button", { name: RECORD });
    await photo();
    await fireEvent.press(received());
    expect(record()).toBeEnabled();
    await fireEvent.press(screen.getByText("Client not here or won't pay"));
    await focusDelivery(false);

    const store = useCashNoShow.getState();
    await act(async () => store.started("ord_1", "call", Date.parse(STARTED) + 500, 4));
    // The report response (v5) is lost. Only no-show sees the rejection.
    await screen.rerender(stack(cashRecord(6, { noShowStartedAt: null, noShowReportedAt: null })));
    expect(useCashNoShow.getState().byOrder.ord_1).toBeUndefined();
    const second = "2026-11-18T02:10:00.000Z";
    await act(async () => store.started("ord_1", "message", Date.parse(second) + 500, 7));
    server = { ...server, order: cashAtDoor(7), cash: cashRecord(7, { noShowStartedAt: second, noShowReportedAt: null }) };
    await screen.rerender(stack());
    await focusDelivery(true);
    await liveRefresh();
    await screen.findByRole("button", { name: RECORD });
    await fireEvent.press(record());
    expect(api.collectCashAtDoor).not.toHaveBeenCalled();
    expect(received().props.accessibilityState.checked).toBe(false);
    expect(received()).toBeDisabled();
    expect(record()).toBeDisabled();
    await photo();
    expect(record()).toBeDisabled();
    await fireEvent.press(received());
    // Late replies for the first wait and changes on another order cannot
    // consume or invalidate the newly confirmed proof.
    await act(async () => {
      store.reported("ord_1", Date.parse(REPORTED), 5);
      store.replace("ord_1", null, 6);
      store.started("other", "call", Date.parse(STARTED), 4);
      store.replace("other", null, 6);
    });
    api.collectCashAtDoor.mockResolvedValueOnce({ cash: { version: 8, status: "collected" }, receipt: cashReceipt });
    await fireEvent.press(record());
    expect(api.collectCashAtDoor).toHaveBeenCalledTimes(1);
    expect(api.collectCashAtDoor.mock.calls[0][1]).toEqual({ evidenceFileId: "fil_fresh", expectedVersion: 7, amountReceivedMinor: 10_350 });
  });

  it("cancels an upload and ignores its late completion across a batched rejection and restart", async () => {
    mockCamera = true;
    useCashNoShow.setState({ byOrder: {} });
    let finish!: () => void;
    const cancel = jest.fn();
    mockUploadEvidence.mockImplementationOnce(({ onPhase }) => ({
      cancel,
      result: new Promise((resolve) => {
        finish = () => {
          onPhase({ phase: "stored", fileId: "fil_late" });
          resolve({ delivery_photo: "fil_late" });
        };
      }),
    }));
    await render(<DeliveryProofScreen />);
    await screen.findByRole("button", { name: RECORD });
    await fireEvent.press(screen.getByText("Take door photo"));
    await focusDelivery(false);
    const store = useCashNoShow.getState();
    const second = "2026-11-18T02:10:00.000Z";
    await act(async () => {
      store.started("ord_1", "call", Date.parse(STARTED), 4);
      store.replace("ord_1", null, 6);
      store.started("ord_1", "message", Date.parse(second), 7);
    });
    expect(cancel).toHaveBeenCalledTimes(1);
    server = { ...server, order: cashAtDoor(7), cash: cashRecord(7, { noShowStartedAt: second, noShowReportedAt: null }) };
    await focusDelivery(true);
    await liveRefresh();
    await act(async () => finish());
    expect(received()).toBeDisabled();
    expect(screen.getByRole("button", { name: RECORD })).toBeDisabled();
    expect(api.collectCashAtDoor).not.toHaveBeenCalled();
  });

  it("resumes a lost upload and retries collection while the same wait stays active", async () => {
    mockCamera = true;
    useCashNoShow.setState({ byOrder: {} });
    const waiting = { noShowStartedAt: STARTED, noShowReportedAt: null };
    const checkpoint = { scopeKey: "door", uploaded: { delivery_photo: "fil_first" }, attached: {} };
    mockUploadEvidence.mockImplementationOnce(({ onPhase }) => {
      onPhase({ phase: "failed", retryable: true, message: "Offline" });
      return { cancel: jest.fn(), checkpoint, result: Promise.reject(new TypeError("Offline")) };
    });
    mockUploadEvidence.mockImplementationOnce(({ onPhase }) => {
      onPhase({ phase: "stored", fileId: "fil_first" });
      return { cancel: jest.fn(), result: Promise.resolve({ delivery_photo: "fil_first" }) };
    });
    await render(<DeliveryProofScreen />);
    await screen.findByRole("button", { name: RECORD });
    await fireEvent.press(screen.getByText("Take door photo"));
    // The local clock is reconciled with the same wait on the next read.
    await act(async () => useCashNoShow.getState().started("ord_1", "call", Date.parse(STARTED) + 500, 4));
    server = { ...server, order: cashAtDoor(4), cash: cashRecord(4, waiting) };
    await liveRefresh();
    await fireEvent.press(screen.getByText("Retry photo upload"));
    expect(mockUploadEvidence.mock.calls[1][0].resume).toBe(checkpoint);
    expect(mockUploadEvidence.mock.calls[1][0].evidence).toBe(mockUploadEvidence.mock.calls[0][0].evidence);
    await fireEvent.press(received());
    const record = () => screen.getByRole("button", { name: RECORD });
    api.collectCashAtDoor.mockRejectedValueOnce(new TypeError("Network request failed"));
    await fireEvent.press(record());
    await screen.findByText("Delivery not recorded");
    server = { ...server, order: cashAtDoor(5), cash: cashRecord(5, waiting) };
    await liveRefresh();
    expect(received().props.accessibilityState.checked).toBe(true);
    expect(record()).toBeEnabled();
    api.collectCashAtDoor.mockResolvedValueOnce({ cash: { version: 6, status: "collected" }, receipt: cashReceipt });
    await fireEvent.press(record());
    expect(mockUploadEvidence).toHaveBeenCalledTimes(2);
    const [first, retry] = api.collectCashAtDoor.mock.calls;
    expect(retry).toEqual(first);
    expect(first[1]).toEqual({ evidenceFileId: "fil_first", expectedVersion: 4, amountReceivedMinor: 10_350 });
  });

  it("after the rejection the phone forgets its report and the rider can collect", async () => {
    server = { ...server, order: cashAtDoor(5), cash: cashRecord(5, { noShowStartedAt: STARTED, noShowReportedAt: REPORTED }) };
    await render(<DeliveryProofScreen />);
    await waitFor(() => expect(api.getOrderCash).toHaveBeenCalled());
    expect(screen.queryByRole("button", { name: RECORD })).toBeNull();

    // Operations rejects: the server clears the report and the wait (cash version 6).
    server = { ...server, order: cashAtDoor(6), cash: cashRecord(6, { noShowStartedAt: null, noShowReportedAt: null }) };
    await liveRefresh();

    expect(await screen.findByRole("button", { name: RECORD })).toBeTruthy();
    expect(useCashNoShow.getState().byOrder.ord_1).toBeUndefined();

    api.collectCashAtDoor.mockResolvedValueOnce({ cash: { version: 7, status: "collected" }, receipt: cashReceipt });
    await fireEvent.press(received());
    await fireEvent.press(screen.getByRole("button", { name: RECORD }));
    expect(await screen.findByText("AR-0000000007")).toBeTruthy();
    expect(api.collectCashAtDoor.mock.calls[0][1].expectedVersion).toBe(6);
  });

  it("on a projection without the no-show fields, holds the saved report without directing the rider", async () => {
    server = { ...server, order: cashAtDoor(6), cash: cashRecord(6) };
    await render(<DeliveryProofScreen />);
    await waitFor(() => expect(api.getOrderCash).toHaveBeenCalled());
    expect(screen.queryByRole("button", { name: RECORD })).toBeNull();
    expect(await screen.findByText("Checking this job")).toBeTruthy();
    expect(screen.queryByLabelText("Navigate in your maps app")).toBeNull();
    expect(useCashNoShow.getState().serverVersion.ord_1).toBeUndefined();
    expect(screen.getByText("Back to the map")).toBeTruthy();
    expect(useCashNoShow.getState().byOrder.ord_1?.reportedAtMs).toBe(Date.parse(REPORTED));
  });
});

/*
  A group order (issue report F54BDF7A): one host receives and pays for
  everyone. The amount is still the server's `collectMinor` — the full host
  total — and the backup receiver opens only when the server says so.
*/
describe("a group order at the door", () => {
  const GROUP = { id: "grp_1", memberCount: 5, hostName: "Host Person" };

  beforeEach(() => {
    server = { ...server, order: { ...cashAtDoor(2), groupOrder: GROUP } as Order };
    api.getGroupBackup.mockResolvedValue({ unlocked: false });
  });

  it("asks for the whole group's total from the host, and records exactly the server's figure", async () => {
    await openAtDoor();
    expect(screen.getByText("Collect from the host, for the whole group")).toBeTruthy();
    expect(screen.getByText(/One cash payment covers all 5 people/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Host not here or won't pay" })).toBeTruthy();
    expect(screen.getByText("Group order, 5 people")).toBeTruthy();
    expect(screen.getByText("Host: Host Person")).toBeTruthy();

    api.collectCashAtDoor.mockImplementationOnce(async () => {
      server = { ...server, cash: cashRecord(3, { collectedAt: "2026-11-18T01:05:00.000Z" }), receipt: cashReceipt };
      return { cash: { version: 3, status: "collected" }, receipt: cashReceipt };
    });
    await fireEvent.press(screen.getByRole("button", { name: RECORD }));
    await waitFor(() => expect(api.collectCashAtDoor).toHaveBeenCalledTimes(1));
    expect(api.collectCashAtDoor.mock.calls[0][1]).toEqual({
      expectedVersion: 2,
      amountReceivedMinor: 10_350,
      evidenceFileId: "fil_door",
    });
  });

  it("keeps the backup receiver locked until the server unlocks it, then shows who and how to call", async () => {
    await openAtDoor();
    expect(await screen.findByText("Backup receiver, locked")).toBeTruthy();
    expect(screen.queryByTestId("backup-receiver")).toBeNull();
    expect(api.getGroupBackup).toHaveBeenCalledWith("ord_1");

    api.getGroupBackup.mockResolvedValue({ unlocked: true, receiver: { name: "Backup Person", phone: "+639170000000" } });
    await fireEvent.press(screen.getByRole("button", { name: "Check the backup receiver again" }));

    expect(await screen.findByText("Backup Person")).toBeTruthy();
    expect(screen.getByText("+639170000000")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Call Backup Person, the backup receiver" })).toBeTruthy();
  });

  it("an ordinary cash job shows none of it and never asks about a backup", async () => {
    server = { ...server, order: cashAtDoor(2) };
    await openAtDoor();
    expect(screen.getByText("Collect from the client, in cash")).toBeTruthy();
    expect(screen.queryByTestId("group-order-tag")).toBeNull();
    expect(screen.queryByText("Backup receiver, locked")).toBeNull();
    expect(api.getGroupBackup).not.toHaveBeenCalled();
  });
});
