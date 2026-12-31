import { redelivery } from "@/test/redelivery";
import { DesignPreview } from "@/hooks/useDesignPreview";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";

import type { Order } from "@/lib/api";
import type { SignatureStroke } from "@/lib/signature";
import { useActiveTrip } from "@/store/activeTrip";
import { pickupDraftKey, useTripProof } from "@/store/tripProof";

const mockRouter = {
  back: jest.fn(),
  replace: jest.fn(),
  push: jest.fn(),
  canGoBack: jest.fn(() => true),
};

jest.mock("expo-router", () => ({
  useFocusEffect: (callback: () => void) => {
    jest.requireActual<typeof import("react")>("react").useEffect(callback, [callback]);
  },
  useLocalSearchParams: () => ({ orderId: "ord_1" }),
  useRouter: () => mockRouter,
}));

jest.mock("@/lib/api", () => ({
  ...jest.requireActual("@/lib/api"),
  getOrder: jest.fn(),
  submitPickupChecklist: jest.fn(),
  confirmPickup: jest.fn(),
}));

/** The upload pipeline, answering with a stored id the way the server would. */
jest.mock("@/lib/attachments", () => ({
  ...jest.requireActual("@/lib/attachments"),
  uploadEvidence: jest.fn(),
}));

jest.mock("@/lib/proofPhoto", () => ({
  ...jest.requireActual("@/lib/proofPhoto"),
  handoffSignatureEvidence: jest.fn(async (uri: string) => ({
    kind: "signature",
    uri,
    fileName: "pickup-signature-1.png",
    mimeType: "image/png",
    capturedAt: "2026-09-19T07:30:00.000Z",
    sizeBytes: 1200,
  })),
}));

/**
 * A pad that can be signed from a test. The real one is a Gesture Handler pan
 * over an SVG, covered on its own in `components/__tests__/SignaturePad.test.tsx`;
 * what the screen needs from it is the ink verdict, the strokes, the pen going
 * down and up, and a PNG when asked.
 */
jest.mock("@/components/SignaturePad", () => {
  const React = jest.requireActual<typeof import("react")>("react");
  const RN = jest.requireActual<typeof import("react-native")>("react-native");
  const strokes: SignatureStroke[] = [[{ x: 0, y: 0 }, { x: 200, y: 20 }]];
  const SignaturePad = React.forwardRef(function SignaturePad(
    props: {
      onSignedChange?: (signed: boolean) => void;
      onStrokesChange?: (strokes: SignatureStroke[], width: number) => void;
      onDrawingChange?: (drawing: boolean) => void;
      initialStrokes?: SignatureStroke[];
      hint?: string;
    },
    ref: React.Ref<{ toPngFile: () => Promise<string>; clear: () => void; undo: () => void }>,
  ) {
    React.useImperativeHandle(ref, () => ({
      toPngFile: async () => "file:///cache/pad.png",
      clear: () => {
        props.onSignedChange?.(false);
        props.onStrokesChange?.([], 320);
      },
      // The signature is one stroke here, so taking it back empties the paper.
      undo: () => {
        props.onSignedChange?.(false);
        props.onStrokesChange?.([], 320);
      },
    }));
    return (
      <RN.View>
        <RN.Text>{props.hint}</RN.Text>
        <RN.Text testID="restored-strokes">{String(props.initialStrokes?.length ?? 0)}</RN.Text>
        <RN.Pressable
          accessibilityLabel="test: sign"
          onPress={() => {
            props.onStrokesChange?.(strokes, 320);
            props.onSignedChange?.(true);
          }}
        >
          <RN.Text>sign</RN.Text>
        </RN.Pressable>
        <RN.Pressable
          accessibilityLabel="test: dot"
          onPress={() => {
            // A single tap: strokes exist, but the pad says it is not a signature.
            props.onStrokesChange?.([[{ x: 1, y: 1 }]], 320);
            props.onSignedChange?.(false);
          }}
        >
          <RN.Text>dot</RN.Text>
        </RN.Pressable>
        <RN.Pressable
          accessibilityLabel="test: pen down"
          onPress={() => props.onDrawingChange?.(true)}
        >
          <RN.Text>pen down</RN.Text>
        </RN.Pressable>
        <RN.Pressable
          accessibilityLabel="test: pen up"
          onPress={() => props.onDrawingChange?.(false)}
        >
          <RN.Text>pen up</RN.Text>
        </RN.Pressable>
      </RN.View>
    );
  });
  return { SignaturePad };
});

jest.mock("@/store/session", () => ({
  useSession: (selector: (s: Record<string, unknown>) => unknown) =>
    selector({ user: { id: "user_rider", name: "Mark Prado", role: "rider" } }),
}));

// The screen is imported after its native pieces are mocked above.
// eslint-disable-next-line import/first
import HandoffSignatureScreen from "@/app/trip/handoff";

const api = jest.requireMock("@/lib/api") as {
  getOrder: jest.Mock;
  submitPickupChecklist: jest.Mock;
  confirmPickup: jest.Mock;
};
const attachments = jest.requireMock("@/lib/attachments") as { uploadEvidence: jest.Mock };

const atShop: Order = {
  id: "ord_1",
  clientId: "user_client",
  supplierId: "user_supplier",
  riderId: "user_rider",
  riderAssignedAt: "2026-09-19T07:00:00.000Z",
  state: "rider_assigned",
  productId: "prod",
  title: "Tarpaulin 3×6 ft",
  quantity: 12,
  size: "3x6 ft",
  material: "tarpaulin",
  deadline: null,
  address: "Bajada, Davao City",
  zone: "davao_central",
  subtotalMinor: 50_000,
  totalMinor: 60_000,
  downpaymentMinor: 45_000,
  balanceMinor: 15_000,
  deliveryFeeMinor: 6_000,
  paymentMethod: "qr_manual",
  paymentStatus: "paid",
  promisedDate: null,
  artworkName: null,
  createdAt: "2026-09-18T15:00:00.000Z",
  updatedAt: "2026-09-19T07:00:00.000Z",
  pickup: { lat: 7.06, lng: 125.6, label: "PrintRight, Matina" },
  dropoff: { lat: 7.07, lng: 125.61, label: "Bajada" },
  supplierContact: { shopName: "PrintRight Davao", contactName: "Ana Reyes" },
  pickupChecklist: null,
  timeline: [],
};

const allSix = {
  quantity_match: true,
  specification_match: true,
  visible_defects: true,
  packaging_integrity: true,
  documentation: true,
  supplier_sign_off: true,
};

const shopKey = pickupDraftKey(atShop, atShop.riderId)!;

function draftAllPassed(key = shopKey) {
  useTripProof.setState({
    hydrated: true,
    checklists: {
      [key]: {
        answers: { ...allSix },
        failureNote: "",
        updatedAt: "2026-09-19T07:24:00.000Z",
        completedAt: "2026-09-19T07:24:00.000Z",
      },
    },
  });
}

function storedUpload(fileId = "fil_sig") {
  attachments.uploadEvidence.mockImplementation(
    ({ onPhase }: { onPhase: (phase: unknown) => void }) => {
      onPhase({ phase: "sending", sentBytes: 0, totalBytes: 1200 });
      onPhase({ phase: "processing" });
      onPhase({ phase: "stored", fileId });
      return { result: Promise.resolve({ handoff_signature: fileId }), cancel: jest.fn() };
    },
  );
}

const doneButton = () => screen.getByRole("button", { name: /done|sign above|recording/i });

describe("the supplier signs on the rider's phone", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    api.getOrder.mockResolvedValue(atShop);
    useActiveTrip.setState({ order: atShop, loaded: true, loading: false, error: null });
    draftAllPassed();
    storedUpload();
  });

  it("rejects an unscoped draft saved by a stale screen after reassignment", async () => {
    const reassigned = {
      ...atShop,
      riderAssignedAt: "2026-09-19T07:23:00.000Z",
      pickupCountItems: [{ lineItemId: "cards", itemName: "Cards", expectedQuantity: 200 }],
    };
    api.getOrder.mockResolvedValue(reassigned);
    useTripProof.setState({ hydrated: true, checklists: {
      ord_1: {
        answers: allSix,
        counts: { cards: 200 },
        failureNote: "",
        updatedAt: "2026-09-19T07:24:00.000Z",
        completedAt: "2026-09-19T07:24:00.000Z",
        signature: {
          signerName: "Prior counter", strokes: [[{ x: 0, y: 0 }, { x: 150, y: 10 }]],
          padWidth: 300, storedFileId: "fil_prior",
        },
      },
    } });
    await render(<HandoffSignatureScreen />);
    await screen.findByText("The six checks come first");
    expect(useTripProof.getState().getChecklist(pickupDraftKey(reassigned, reassigned.riderId)!)).toBeNull();
    expect(screen.queryByText("Supplier signs here")).toBeNull();
    expect(api.submitPickupChecklist).not.toHaveBeenCalled();
  });

  it("does not migrate original checks predating a new assignment", async () => {
    draftAllPassed("ord_1");
    api.getOrder.mockResolvedValue({ ...atShop, riderAssignedAt: "2026-09-19T08:00:00.000Z" });
    await render(<HandoffSignatureScreen />);
    await screen.findByText("The six checks come first");
    expect(screen.queryByText("Supplier signs here")).toBeNull();
  });

  it.each([true, false])("cannot use original checks or an attached signature for office handoff, preview %s", async (preview) => {
    draftAllPassed("ord_1");
    useTripProof.getState().saveSignature("ord_1", { signerName: "Counter", storedFileId: "fil_shop" });
    api.getOrder.mockResolvedValue({ ...atShop, ...redelivery });
    await render(<DesignPreview.Provider value={preview}><HandoffSignatureScreen /></DesignPreview.Provider>);
    await screen.findByText("The six checks come first");
    expect(screen.queryByText("Office staff sign here")).toBeNull();
    expect(api.confirmPickup).not.toHaveBeenCalled();
    expect(api.submitPickupChecklist).not.toHaveBeenCalled();
  });

  it.each([true, false])("asks office staff to sign a legacy redelivery without suggesting the shop contact, preview %s", async (preview) => {
    draftAllPassed(pickupDraftKey({ ...atShop, ...redelivery }, atShop.riderId)!);
    api.getOrder.mockResolvedValue({ ...atShop, ...redelivery });
    await render(<DesignPreview.Provider value={preview}><HandoffSignatureScreen /></DesignPreview.Provider>);
    await screen.findByText("Office staff sign here");
    const field = screen.getByLabelText("Name of the person who handed the job over");
    expect(field.props.value).toBe("");
    expect(screen.getByLabelText("Office staff sign off: passed")).toBeTruthy();
    await fireEvent.changeText(field, "Desk");
    expect(screen.getByText("Ask office staff to sign above.")).toBeTruthy();
    expect(doneButton()).toBeDisabled();
  });

  it("shows the six passed checks, addresses the supplier, and prefills the signer", async () => {
    await render(<HandoffSignatureScreen />);
    await screen.findByText("Supplier signs here");

    expect(screen.getByText("Six checks passed")).toBeTruthy();
    expect(screen.getByLabelText("Quantity matches: passed")).toBeTruthy();
    expect(screen.getByLabelText("Supplier signs off: passed")).toBeTruthy();
    expect(screen.getByText(/PrintRight Davao hands this job to Mark Prado/)).toBeTruthy();
    expect(screen.getByLabelText("Name of the person signing for the shop").props.value).toBe(
      "Ana Reyes",
    );
    expect(screen.getByText(/By signing, Ana Reyes confirms that 12 pieces of Tarpaulin/)).toBeTruthy();
  });

  it("refuses an empty pad and a single dot, and opens once there is a signature", async () => {
    await render(<HandoffSignatureScreen />);
    await screen.findByText("Supplier signs here");

    expect(doneButton().props.accessibilityState.disabled).toBe(true);
    expect(screen.getByText(/ask the supplier to sign/i)).toBeTruthy();

    await fireEvent.press(screen.getByLabelText("test: dot"));
    expect(doneButton().props.accessibilityState.disabled).toBe(true);

    await fireEvent.press(screen.getByLabelText("test: sign"));
    expect(doneButton().props.accessibilityState.disabled).toBe(false);
    expect(screen.getByText("Done — take the package")).toBeTruthy();

    // Clearing the paper closes it again.
    await fireEvent.press(screen.getByLabelText("Clear the signature"));
    expect(doneButton().props.accessibilityState.disabled).toBe(true);
  });

  it("lets a stray mark be taken back, by undo or clear, before it counts as a signature", async () => {
    await render(<HandoffSignatureScreen />);
    await screen.findByText("Supplier signs here");

    const undo = () => screen.getByRole("button", { name: "Undo the last stroke" });
    const clear = () => screen.getByRole("button", { name: "Clear the signature" });
    expect(undo().props.accessibilityState.disabled).toBe(true);
    expect(clear().props.accessibilityState.disabled).toBe(true);

    await fireEvent.press(screen.getByLabelText("test: dot"));
    expect(undo().props.accessibilityState.disabled).toBe(false);
    expect(clear().props.accessibilityState.disabled).toBe(false);

    await fireEvent.press(screen.getByLabelText("test: sign"));
    expect(doneButton().props.accessibilityState.disabled).toBe(false);
    await fireEvent.press(undo());
    expect(doneButton().props.accessibilityState.disabled).toBe(true);
    expect(undo().props.accessibilityState.disabled).toBe(true);
  });

  it("holds the page still while a finger is on the paper", async () => {
    await render(<HandoffSignatureScreen />);
    await screen.findByText("Supplier signs here");

    // The page is the only scroll view on this screen.
    const pageScrolls = () => !JSON.stringify(screen.toJSON()).includes('"scrollEnabled":false');
    expect(pageScrolls()).toBe(true);
    await fireEvent.press(screen.getByLabelText("test: pen down"));
    expect(pageScrolls()).toBe(false);
    await fireEvent.press(screen.getByLabelText("test: pen up"));
    expect(pageScrolls()).toBe(true);
  });

  it("will not send without a named signer", async () => {
    await render(<HandoffSignatureScreen />);
    await screen.findByText("Supplier signs here");
    await fireEvent.press(screen.getByLabelText("test: sign"));

    await fireEvent.changeText(screen.getByLabelText("Name of the person signing for the shop"), "");
    expect(doneButton().props.accessibilityState.disabled).toBe(true);
    expect(screen.getByText("Type the name of the person signing for the shop.")).toBeTruthy();
  });

  it("at a home printer, offers no name and asks plainly who handed it over (0B10F8DE)", async () => {
    // As gridgo-api#439 serves it: no personal name, the shop name is the barangay.
    const atHome = {
      ...atShop,
      printerType: "home",
      barangay: "Sample Barangay",
      pickup: { lat: 7.073412, lng: 125.612834, label: "Sample Street", landmark: "Blue gate", propertyType: "house" },
      supplierContact: { shopName: "Sample Barangay", printerType: "home", barangay: "Sample Barangay" },
    };
    api.getOrder.mockResolvedValue(atHome);
    useActiveTrip.setState({ order: atHome as typeof atShop, loaded: true, loading: false, error: null });
    api.submitPickupChecklist.mockResolvedValue({ order: { ...atHome, state: "picked_up" }, signOffPrompt: null });

    await render(<HandoffSignatureScreen />);
    await screen.findByText("The printer signs here");
    expect(screen.getByText(/The home printer hands this job to Mark Prado/)).toBeTruthy();
    expect(screen.getByText("This is a private home, please be discreet.")).toBeTruthy();
    expect(screen.getByText("Who handed it over?")).toBeTruthy();
    const field = screen.getByLabelText("Name of the person who handed the job over");
    expect(field.props.value).toBe("");
    expect(screen.queryByText(/Sample Barangay hands/)).toBeNull();

    await fireEvent.press(screen.getByLabelText("test: sign"));
    expect(doneButton().props.accessibilityState.disabled).toBe(true);
    expect(screen.getByText("Type the name of the person who handed it over.")).toBeTruthy();

    await fireEvent.changeText(field, "Sample Printer");
    await fireEvent.press(doneButton());
    await waitFor(() => expect(api.submitPickupChecklist).toHaveBeenCalledTimes(1));
    expect(api.submitPickupChecklist.mock.calls[0][3]).toEqual({ signature: { fileId: "fil_sig", signerName: "Sample Printer" } });
  });

  it("stores the PNG, then sends the six checks with the file id and the signer", async () => {
    const moved = { ...atShop, state: "picked_up" };
    api.submitPickupChecklist.mockResolvedValue({ order: moved, signOffPrompt: "Salamat po!" });

    await render(<HandoffSignatureScreen />);
    await screen.findByText("Supplier signs here");
    await fireEvent.press(screen.getByLabelText("test: sign"));
    await fireEvent.changeText(
      screen.getByLabelText("Name of the person signing for the shop"),
      " Ana R. Reyes ",
    );

    await fireEvent.press(doneButton());

    await waitFor(() => expect(api.submitPickupChecklist).toHaveBeenCalledTimes(1));
    // The upload went under the handoff purpose, bound to this order.
    expect(attachments.uploadEvidence).toHaveBeenCalledWith(
      expect.objectContaining({
        orderId: "ord_1",
        targets: [{ purpose: "handoff_signature" }],
      }),
    );
    expect(api.submitPickupChecklist).toHaveBeenCalledWith(
      "ord_1",
      [
        { code: "quantity_match", passed: true },
        { code: "specification_match", passed: true },
        { code: "visible_defects", passed: true },
        { code: "packaging_integrity", passed: true },
        { code: "documentation", passed: true },
        { code: "supplier_sign_off", passed: true },
      ],
      // This order comes from an API older than counting: no counts to send.
      null,
      { signature: { fileId: "fil_sig", signerName: "Ana R. Reyes" } },
    );
    // Custody moved: the trip adopts the order, the draft is gone, and the
    // screen steps back to the trip.
    expect(useActiveTrip.getState().order?.state).toBe("picked_up");
    expect(useTripProof.getState().getChecklist(shopKey)).toBeNull();
    expect(mockRouter.back).toHaveBeenCalled();
  });

  it("keeps the signature and the checks on a refused send, and does not move the trip", async () => {
    const { ApiError } = jest.requireActual<typeof import("@/lib/api")>("@/lib/api");
    api.submitPickupChecklist.mockRejectedValue(
      new ApiError(409, { error: "pickup_checklist_not_available" }),
    );

    await render(<HandoffSignatureScreen />);
    await screen.findByText("Supplier signs here");
    await fireEvent.press(screen.getByLabelText("test: sign"));
    await fireEvent.press(doneButton());

    await screen.findByText("Handoff not recorded");
    expect(screen.queryByText(/pickup_checklist_not_available/)).toBeNull();
    expect(useActiveTrip.getState().order?.state).toBe("rider_assigned");
    expect(useTripProof.getState().getChecklist(shopKey)?.answers).toEqual(allSix);
    // The server confirmed the file, so a retry names it instead of asking
    // the supplier to sign twice.
    expect(useTripProof.getState().getChecklist(shopKey)?.signature?.storedFileId).toBe("fil_sig");
    expect(mockRouter.back).not.toHaveBeenCalled();
  });

  it("comes back to the same paper after the app is killed at the counter", async () => {
    useTripProof.setState({
      hydrated: true,
      checklists: {
        [shopKey]: {
          answers: { ...allSix },
          failureNote: "",
          updatedAt: "2026-09-19T07:24:00.000Z",
          completedAt: "2026-09-19T07:24:00.000Z",
          signature: {
            strokes: [[{ x: 0, y: 0 }, { x: 150, y: 10 }]],
            padWidth: 300,
            signerName: "Ben Cruz",
            storedFileId: null,
          },
        },
      },
    });

    await render(<HandoffSignatureScreen />);
    await screen.findByText("Supplier signs here");

    expect(screen.getByTestId("restored-strokes").props.children).toBe("1");
    expect(screen.getByLabelText("Name of the person signing for the shop").props.value).toBe(
      "Ben Cruz",
    );
  });

  it("shows the counts to the signer and sends them with the signature", async () => {
    const counted: Order = {
      ...atShop,
      pickupCountItems: [
        { lineItemId: "cline_cards", itemName: "Business cards", expectedQuantity: 200 },
        { lineItemId: "cline_flyers", itemName: "A5 flyers", expectedQuantity: 50 },
      ],
    };
    api.getOrder.mockResolvedValue(counted);
    useTripProof.setState({
      hydrated: true,
      checklists: {
        [shopKey]: {
          // The quantity answer is read off the count, not from a tap.
          answers: { ...allSix, quantity_match: null },
          counts: { cline_cards: 200, cline_flyers: 50 },
          failureNote: "",
          updatedAt: "2026-09-19T07:24:00.000Z",
          completedAt: "2026-09-19T07:24:00.000Z",
        },
      },
    });
    api.submitPickupChecklist.mockResolvedValue({ order: { ...counted, state: "picked_up" } });

    await render(<HandoffSignatureScreen />);
    await screen.findByText("Supplier signs here");

    expect(screen.getByText("Counted together")).toBeTruthy();
    expect(screen.getByLabelText("Business cards: counted 200 of 200")).toBeTruthy();
    expect(screen.getByLabelText("A5 flyers: counted 50 of 50")).toBeTruthy();
    expect(
      screen.getByText(/confirms that 200 pieces of Business cards and 50 pieces of A5 flyers were counted/),
    ).toBeTruthy();

    await fireEvent.press(screen.getByLabelText("test: sign"));
    await fireEvent.press(doneButton());

    await waitFor(() => expect(api.submitPickupChecklist).toHaveBeenCalledTimes(1));
    const [, checks, counts, outcome] = api.submitPickupChecklist.mock.calls[0];
    expect(checks).toContainEqual({ code: "quantity_match", passed: true });
    expect(counts).toEqual([
      { lineItemId: "cline_cards", countedQuantity: 200 },
      { lineItemId: "cline_flyers", countedQuantity: 50 },
    ]);
    expect(outcome).toEqual({ signature: { fileId: "fil_sig", signerName: "Ana Reyes" } });
    expect(mockRouter.back).toHaveBeenCalled();
  });

  it("treats a 200 that did not move the package as blocked, not a pickup", async () => {
    api.submitPickupChecklist.mockResolvedValue({
      order: {
        ...atShop,
        pickupChecklist: {
          status: "failed_escalated",
          checks: [],
          evidenceFileIds: [],
          failureNote: null,
          completedAt: null,
          completedBy: null,
          escalationId: "esc_1",
          signOffPrompt: null,
        },
      },
    });

    await render(<HandoffSignatureScreen />);
    await screen.findByText("Supplier signs here");
    await fireEvent.press(screen.getByLabelText("test: sign"));
    await fireEvent.press(doneButton());

    await waitFor(() =>
      expect(mockRouter.replace).toHaveBeenCalledWith({
        pathname: "/trip/pickup",
        params: { orderId: "ord_1" },
      }),
    );
    expect(mockRouter.back).not.toHaveBeenCalled();
    expect(useActiveTrip.getState().order?.state).toBe("rider_assigned");
  });

  it("refuses the signature when a line was counted short", async () => {
    api.getOrder.mockResolvedValue({
      ...atShop,
      pickupCountItems: [{ lineItemId: "cline_cards", itemName: "Business cards", expectedQuantity: 200 }],
    });
    useTripProof.setState({
      hydrated: true,
      checklists: {
        [shopKey]: {
          answers: { ...allSix },
          counts: { cline_cards: 180 },
          failureNote: "",
          updatedAt: "2026-09-19T07:24:00.000Z",
        },
      },
    });

    await render(<HandoffSignatureScreen />);
    await screen.findByText("The six checks come first");
    expect(screen.queryByText("Supplier signs here")).toBeNull();
  });

  it("sends the rider back to the checks when they have not all passed", async () => {
    useTripProof.setState({
      hydrated: true,
      checklists: {
        [shopKey]: {
          answers: { ...allSix, visible_defects: null },
          failureNote: "",
          updatedAt: "2026-09-19T07:24:00.000Z",
        },
      },
    });

    await render(<HandoffSignatureScreen />);
    await screen.findByText("The six checks come first");
    expect(screen.queryByText("Supplier signs here")).toBeNull();
    await fireEvent.press(screen.getByText("Open the pickup checks"));
    expect(mockRouter.replace).toHaveBeenCalledWith({
      pathname: "/trip/pickup",
      params: { orderId: "ord_1" },
    });
  });
});

describe("a rider_packs job: the shop signs after the unpacked check and the packed photo", () => {
  const inspection = {
    status: "inspected" as const,
    inspectionId: "inspection_1",
    checks: Object.keys(allSix).map((code) => ({ code: code as keyof typeof allSix, passed: true })),
    counts: [{ lineItemId: "cline_tarp", expectedQuantity: 12, countedQuantity: 12 }],
    evidenceFileIds: [],
    failureNote: null,
    completedAt: "2026-09-19T07:24:00.000Z",
    completedBy: "user_rider",
    escalationId: null,
    signOffPrompt: null,
    handoffSignature: null,
  };
  const packedJob: Order = {
    ...atShop,
    handoverFlow: "rider_packs",
    pickupCountItems: [{ lineItemId: "cline_tarp", itemName: "Tarpaulin", expectedQuantity: 12 }],
    pickupChecklist: inspection,
    shopHandover: {
      packingPhotos: [
        { at: "2026-09-19T07:30:00.000Z", by: "user_rider", fileId: "fil_pack", inspectionId: "inspection_1" },
      ],
    },
  };

  beforeEach(() => {
    jest.clearAllMocks();
    api.getOrder.mockResolvedValue(packedJob);
    useActiveTrip.setState({ order: packedJob, loaded: true, loading: false, error: null });
    // No draft: the server's inspection is what is signed for.
    useTripProof.setState({ hydrated: true, checklists: {} });
    storedUpload();
  });

  it("signs over the server's inspection, words it as packed in front of the rider", async () => {
    await render(<HandoffSignatureScreen />);
    await screen.findByText("Supplier signs here");

    expect(screen.getByLabelText("Box and wrap ready: passed")).toBeTruthy();
    expect(screen.getByLabelText("Tarpaulin: counted 12 of 12")).toBeTruthy();
    expect(screen.getByText(/were packed in front of GRIDGO rider Mark Prado/)).toBeTruthy();
  });

  it("confirms the pickup with the signature only", async () => {
    api.confirmPickup.mockResolvedValue({ order: { ...packedJob, state: "picked_up" } });
    await render(<HandoffSignatureScreen />);
    await screen.findByText("Supplier signs here");
    await fireEvent.press(screen.getByLabelText("test: sign"));
    await fireEvent.press(doneButton());

    await waitFor(() => expect(api.confirmPickup).toHaveBeenCalledTimes(1));
    expect(api.confirmPickup).toHaveBeenCalledWith("ord_1", { fileId: "fil_sig", signerName: "Ana Reyes" });
    expect(api.submitPickupChecklist).not.toHaveBeenCalled();
    expect(mockRouter.back).toHaveBeenCalled();
  });

  it("sends the rider back to the packed photo when the server has none for this check", async () => {
    api.getOrder.mockResolvedValue({ ...packedJob, shopHandover: { packingPhotos: [] } });
    await render(<HandoffSignatureScreen />);
    await screen.findByText("Photograph the packed job first");
    expect(screen.queryByText("Supplier signs here")).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Take the packed photo" }));
    expect(mockRouter.replace).toHaveBeenCalledWith({ pathname: "/trip/pack", params: { orderId: "ord_1" } });
  });

  it("sends the rider back to the checks when there is no inspection", async () => {
    api.getOrder.mockResolvedValue({ ...packedJob, pickupChecklist: null, shopHandover: {} });
    await render(<HandoffSignatureScreen />);
    await screen.findByText("Check the items unpacked first");
    expect(screen.getByRole("button", { name: "Open the pickup checks" })).toBeTruthy();
  });

  it.each([
    ["delivery", null, /Once this is signed, the client and GRIDGO can see your position until delivery/],
    ["pickup", null, /Once this is signed, only GRIDGO can see your position, until drop-off/],
    ["delivery", { id: "grp_1", memberCount: 5, hostName: "Host" }, /Once this is signed, the whole group and GRIDGO can see your position until delivery/],
    ["pickup", { id: "grp_1", memberCount: 5, hostName: "Host" }, /Once this is signed, only GRIDGO can see your position, until drop-off/],
  ] as const)("tells a trial rider who sees them after a %s job is signed over, group %j", async (fulfillmentMode, groupOrder, line) => {
    const job = { ...packedJob, fulfillmentMode, groupOrder };
    api.getOrder.mockResolvedValue(job);
    const view = await render(<DesignPreview.Provider value><HandoffSignatureScreen /></DesignPreview.Provider>);
    expect(await screen.findByText(line)).toBeTruthy();
    await view.unmount();
    await render(<HandoffSignatureScreen />);
    await screen.findByText("Supplier signs here");
    expect(screen.queryByText(/Once this is signed/)).toBeNull();
  });

  it("says why the shop's signature was refused instead of a bare 'not recorded'", async () => {
    // The production report: pickup-confirm refused for operating hours, and
    // the rider read only "The handoff was not recorded … try again".
    const { ApiError } = jest.requireActual<typeof import("@/lib/api")>("@/lib/api");
    api.confirmPickup.mockRejectedValue(
      new ApiError(409, {
        error: "outside_operating_hours",
        scheduledReviewAt: "2026-10-17T00:00:00.000Z",
      }),
    );
    await render(<HandoffSignatureScreen />);
    await screen.findByText("Supplier signs here");
    await fireEvent.press(screen.getByLabelText("test: sign"));
    await fireEvent.press(doneButton());

    await screen.findByText("Handoff not recorded");
    expect(
      screen.getByText(/GRIDGO is closed right now, so nothing was recorded\. It opens again on Saturday at 8:00/),
    ).toBeTruthy();
    expect(screen.queryByText(/until it is — try again/)).toBeNull();
    expect(screen.queryByText(/outside_operating_hours/)).toBeNull();
    expect(useActiveTrip.getState().order?.state).toBe("rider_assigned");
  });

  it("offers the missing step when the server says the packed photo is not saved", async () => {
    const { ApiError } = jest.requireActual<typeof import("@/lib/api")>("@/lib/api");
    api.confirmPickup.mockRejectedValue(new ApiError(409, { error: "packing_photo_required" }));
    await render(<HandoffSignatureScreen />);
    await screen.findByText("Supplier signs here");
    await fireEvent.press(screen.getByLabelText("test: sign"));
    await fireEvent.press(doneButton());

    await screen.findByText(/The packed photo is not saved for this check/);
    await fireEvent.press(screen.getByRole("button", { name: "Take the packed photo" }));
    expect(mockRouter.replace).toHaveBeenCalledWith({ pathname: "/trip/pack", params: { orderId: "ord_1" } });
  });
});
