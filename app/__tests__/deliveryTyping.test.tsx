import { act, fireEvent, render, screen } from "@testing-library/react-native";

import type { Order } from "@/lib/api";
import type { AcknowledgementReceipt } from "@/lib/acknowledgementReceipt";

/*
  gridgo-rider#249: on a Redmi 9 the delivery step stopped responding while the
  receiver's name was typed. Every keystroke of that name was state on the
  whole delivery screen, so each letter re-rendered the screen and everything
  in it: the issued receipt row by row, the signature pad's canvas, the door
  photo, the job header. This counts that work per keystroke. Typing the name
  may re-render the field; it must not re-render the screen around it.
*/

const renders = { screen: 0, receiptRows: 0, pad: 0, evidence: 0 };

const mockRouter = { back: jest.fn(), replace: jest.fn(), push: jest.fn() };
jest.mock("expo-router", () => ({
  useFocusEffect: (callback: () => void | (() => void)) => {
    const React = jest.requireActual<typeof import("react")>("react");
    React.useEffect(() => callback(), [callback]);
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
  getHandover: jest.fn(() => Promise.resolve(null)),
}));

jest.mock("@/hooks/useProofEvidence", () => {
  const evidence = {
    kind: "photo",
    uri: "file:///cache/door.jpg",
    fileName: "door.jpg",
    mimeType: "image/jpeg",
    capturedAt: "2026-09-25T09:00:00.000Z",
    sizeBytes: 2048,
  };
  const upload = { phase: "stored", fileId: "fil_door" };
  const stored = { delivery_photo: "fil_door" };
  const noop = () => undefined;
  return {
    useProofEvidence: () => ({
      evidence,
      upload,
      stored,
      captureError: null,
      cameraBlocked: false,
      takePhoto: noop,
      retry: noop,
      clear: noop,
      attachSignature: noop,
    }),
  };
});

jest.mock("@/hooks/useLiveRefresh", () => ({ useLiveRefresh: () => undefined }));

// The door photo: an image the screen must not redraw for a letter of a name.
jest.mock("@/components/EvidenceCapture", () => ({
  EvidenceCapture: () => {
    renders.evidence += 1;
    return null;
  },
}));

jest.mock("@/components/HandoffReminderCard", () => ({
  HandoffReminderCard: ({ onReminded }: { onReminded: (value: boolean) => void }) => {
    jest.requireActual<typeof import("react")>("react").useEffect(() => onReminded(true), [onReminded]);
    return null;
  },
}));

// The job header stands for the screen as a whole: it re-renders whenever the screen does.
jest.mock("@/components/TripStepHeader", () => ({
  TripStepHeader: () => {
    renders.screen += 1;
    return null;
  },
}));

// Every row of the issued receipt.
jest.mock("@/components/SpecRow", () => {
  const actual = jest.requireActual<typeof import("@/components/SpecRow")>("@/components/SpecRow");
  return {
    SpecRow: (props: Parameters<typeof actual.SpecRow>[0]) => {
      renders.receiptRows += 1;
      return actual.SpecRow(props);
    },
  };
});

jest.mock("@/components/SignaturePad", () => {
  const React = jest.requireActual<typeof import("react")>("react");
  const { Pressable } = jest.requireActual<typeof import("react-native")>("react-native");
  return {
    SignaturePad: React.forwardRef(function MockPad(
      props: { onSignedChange?: (signed: boolean) => void; onStrokesChange?: (strokes: unknown[], width: number) => void },
      ref: React.Ref<unknown>,
    ) {
      renders.pad += 1;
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
  receiptSignatureEvidence: async (uri: string) => ({
    kind: "signature",
    uri,
    fileName: "delivery-signature.png",
    mimeType: "image/png",
    capturedAt: "2026-10-21T01:01:00.000Z",
    sizeBytes: 900,
  }),
}));

// eslint-disable-next-line import/first
import DeliveryProofScreen from "@/app/trip/delivery";

const api = jest.requireMock("@/lib/api") as {
  getOrder: jest.Mock;
  health: jest.Mock;
  recordDelivery: jest.Mock;
  getAcknowledgementReceipt: jest.Mock;
};

const atDoor = {
  id: "ord_1",
  clientId: "user_client",
  supplierId: "user_supplier",
  riderId: "user_rider",
  state: "out_for_delivery",
  fulfillmentMode: "delivery",
  title: "Tarpaulin 3×6 ft",
  quantity: 12,
  address: "Bajada, Davao City",
  zone: "davao_central",
  deliveryFeeMinor: 6_000,
  payments: { final_online: { status: "confirmed", amountMinor: 15_000 } },
  pickup: { lat: 7.06, lng: 125.6, label: "PrintRight, Matina" },
  dropoff: { lat: 7.07, lng: 125.61, label: "Bajada" },
  pickupChecklist: null,
  timeline: [],
  deliveryMilestones: [
    { code: "on_the_way", label: "On the way to you", status: "completed", at: "2026-10-21T00:40:00.000Z" },
    { code: "arrived", label: "Arrived", status: "completed", at: "2026-10-21T01:00:00.000Z" },
  ],
} as unknown as Order;

const receipt: AcknowledgementReceipt = {
  version: 1,
  orderId: "ord_1",
  orderNumber: "ord_1",
  arNumber: "AR-0000000012",
  issuedAt: "2026-10-21T01:00:00.000Z",
  issuedTo: "José Muñoz",
  currency: "PHP",
  lines: [
    { id: "line_1", description: "Flyers", quantity: 1, unitPriceMinor: 5506, subtotalMinor: 5506 },
    { id: "line_2", description: "Posters", quantity: 3, unitPriceMinor: null, subtotalMinor: 5506 },
  ],
  deliveryFeeMinor: 5000,
  organizationDiscountMinor: 0,
  voucherDiscountMinor: 0,
  roundingAdjustmentMinor: 0,
  grandTotalMinor: 16012,
  payments: [
    {
      code: "initial",
      type: "digital",
      method: "qr_manual",
      reference: "RECORDED-REFERENCE",
      amountMinor: 16012,
      amountReceivedMinor: null,
      changeMinor: null,
    },
  ],
  note: "This temporary receipt acknowledges initial receipt pending final processing.",
};

const nameField = () => screen.getByLabelText("Name of the person receiving the package");
const confirm = () => screen.getByRole("button", { name: /confirm delivery/i });
const held = () => confirm().props.accessibilityState?.disabled === true;

/** Type a name the way a keyboard sends it: one change per letter. */
async function typeName(name: string) {
  for (let end = 1; end <= name.length; end += 1) {
    await fireEvent.changeText(nameField(), name.slice(0, end));
  }
}

function resetCounts() {
  renders.screen = 0;
  renders.receiptRows = 0;
  renders.pad = 0;
  renders.evidence = 0;
}

describe("typing the receiver's name at the door", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    api.health.mockResolvedValue({});
    api.getOrder.mockResolvedValue(atDoor);
    api.getAcknowledgementReceipt.mockResolvedValue(receipt);
    api.recordDelivery.mockResolvedValue({ ...atDoor, state: "issue_window_open" });
    mockUploadEvidence.mockImplementation(() => ({
      result: Promise.resolve({ acknowledgement_signature: "fil_sig" }),
      cancel: () => undefined,
    }));
  });

  afterEach(() => {
    jest.clearAllTimers();
  });

  it("redraws neither the screen, the receipt, the pad nor the door photo for each letter", async () => {
    await render(<DeliveryProofScreen />);
    await screen.findByText("AR-0000000012");
    resetCounts();

    const name = "Maria Clara Santos";
    await typeName(name);

    // The field holds every letter.
    expect(nameField().props.value).toBe(name);
    // The screen around it re-renders at most once, when the name first becomes
    // long enough to count; never once per letter.
    expect(renders.screen).toBeLessThanOrEqual(1);
    expect(renders.receiptRows).toBe(0);
    expect(renders.pad).toBeLessThanOrEqual(1);
    expect(renders.evidence).toBeLessThanOrEqual(1);
  });

  it("still holds the delivery until the name is long enough, then sends it trimmed", async () => {
    await render(<DeliveryProofScreen />);
    await screen.findByText("AR-0000000012");
    await act(async () => {
      await fireEvent.press(screen.getByRole("button", { name: "Sign here" }));
    });

    await typeName("J");
    expect(held()).toBe(true);
    expect(screen.getByText(/Type the name of the person receiving/)).toBeTruthy();

    await typeName("  José Muñoz  ");
    expect(held()).toBe(false);

    await fireEvent.press(confirm());
    await screen.findByText("AR-0000000012").catch(() => undefined);
    expect(api.recordDelivery).toHaveBeenCalledTimes(1);
    expect(api.recordDelivery.mock.calls[0][1]).toMatchObject({
      receiptMode: "digital",
      acknowledgementSignature: { arNumber: "AR-0000000012", fileId: "fil_sig", signerName: "José Muñoz" },
    });
  });
});

describe("typing the client's handover code at the door", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    api.health.mockResolvedValue({});
    api.getOrder.mockResolvedValue(atDoor);
    api.getAcknowledgementReceipt.mockResolvedValue(receipt);
    (jest.requireMock("@/lib/api") as { getHandover: jest.Mock }).getHandover.mockResolvedValue({ otpRequired: true });
  });

  it("keeps every digit and redraws nothing heavy for each one", async () => {
    await render(<DeliveryProofScreen />);
    const codeInput = () => screen.getByLabelText("Client's six-digit handover code");
    await screen.findByLabelText("Client's six-digit handover code");
    resetCounts();

    for (const code of ["0", "01", "012", "0123", "01234", "012345"]) {
      await fireEvent.changeText(codeInput(), code);
    }

    expect(codeInput().props.value).toBe("012345");
    // The screen under the prompt redraws once, when the sixth digit completes
    // the code; before, it redrew with the pad and the door photo for every digit.
    expect(renders.screen).toBeLessThanOrEqual(1);
    expect(renders.pad).toBeLessThanOrEqual(1);
    expect(renders.evidence).toBeLessThanOrEqual(1);
  });

  it("keeps a half-typed code when the prompt is closed and opened again", async () => {
    await render(<DeliveryProofScreen />);
    const codeInput = () => screen.getByLabelText("Client's six-digit handover code");
    await screen.findByLabelText("Client's six-digit handover code");

    await fireEvent.changeText(codeInput(), "0123");
    await fireEvent.press(screen.getByRole("button", { name: /^close$/i }));
    expect(screen.getByRole("button", { name: "Handover code, Not entered" })).toBeTruthy();

    await fireEvent.press(screen.getByRole("button", { name: /^Handover code/ }));
    expect(codeInput().props.value).toBe("0123");
    await fireEvent.changeText(codeInput(), "012345");
    await fireEvent.press(screen.getByRole("button", { name: /^close$/i }));
    expect(screen.getByRole("button", { name: "Handover code, 012345" })).toBeTruthy();
  });
});
