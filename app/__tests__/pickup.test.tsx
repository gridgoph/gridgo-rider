import { redelivery } from "@/test/redelivery";
import { DesignPreview } from "@/hooks/useDesignPreview";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";

import { spacing } from "@/constants/theme";
import type { Order, PickupCheckCode } from "@/lib/api";
import { useActiveTrip } from "@/store/activeTrip";
import { invalidate } from "@/lib/live";
import { useSession } from "@/store/session";
import { pickupDraftKey, useTripProof } from "@/store/tripProof";

const mockRouter = { back: jest.fn(), replace: jest.fn(), push: jest.fn() };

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
}));

/** Evidence the server has already confirmed, switchable per test. */
const mockEvidence = { stored: {} as Record<string, string> };
jest.mock("@/hooks/useProofEvidence", () => ({
  useProofEvidence: () => ({
    evidence: null,
    upload: { phase: "idle" },
    stored: mockEvidence.stored,
    captureError: null,
    cameraBlocked: false,
    takePhoto: jest.fn(),
    attachSignature: jest.fn(),
    retry: jest.fn(),
    clear: jest.fn(),
  }),
}));

// Panels that fetch files of their own; not what this screen is tested for.
jest.mock("@/components/ArtworkPanel", () => ({ ArtworkPanel: () => null }));
jest.mock("@/components/ProductionSpecifications", () => ({
  ProductionSpecifications: () => null,
}));
jest.mock("@/components/EvidenceCapture", () => {
  const RN = jest.requireActual<typeof import("react-native")>("react-native");
  return { EvidenceCapture: (props: { title: string }) => <RN.Text>{props.title}</RN.Text> };
});

// eslint-disable-next-line import/first
import PickupChecklistScreen from "@/app/trip/pickup";

const api = jest.requireMock("@/lib/api") as {
  getOrder: jest.Mock;
  submitPickupChecklist: jest.Mock;
};

const atShop: Order = {
  id: "ord_1",
  clientId: "user_client",
  supplierId: "user_supplier",
  riderId: "user_rider",
  state: "rider_assigned",
  productId: "prod",
  title: "Print bundle",
  quantity: 2,
  size: "",
  material: "",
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
  createdAt: "2026-09-27T05:00:00.000Z",
  updatedAt: "2026-09-27T06:00:00.000Z",
  pickup: { lat: 7.06, lng: 125.6, label: "PrintRight, Matina" },
  dropoff: { lat: 7.07, lng: 125.61, label: "Bajada" },
  supplierContact: { shopName: "PrintRight Davao", contactName: "Ana Reyes" },
  pickupChecklist: null,
  pickupCountItems: [
    { lineItemId: "cline_cards", itemName: "Business cards", expectedQuantity: 200 },
    { lineItemId: "cline_flyers", itemName: "A5 flyers", expectedQuantity: 50 },
  ],
  timeline: [],
};

const OTHER_FIVE: PickupCheckCode[] = [
  "specification_match",
  "visible_defects",
  "packaging_integrity",
  "documentation",
  "supplier_sign_off",
];

// The same five in the order the four groups put them on screen (`pickupCheckGroups`).
const ON_SCREEN: PickupCheckCode[] = [
  "specification_match",
  "documentation",
  "visible_defects",
  "packaging_integrity",
  "supplier_sign_off",
];

const cardsField = () => screen.getByLabelText("Pieces counted of Business cards, expected 200");
const flyersField = () => screen.getByLabelText("Pieces counted of A5 flyers, expected 50");
const actionButton = () =>
  screen.getByRole("button", { name: /confirm all six|supplier signs next|do not transport|recording/i });

/**
 * Answer the five hand-answered checks, Pass unless overridden. In count mode
 * they are the only Pass/Problem pairs on screen, in checklist order; against
 * an API without counts the quantity pair comes first and is left alone.
 */
async function answerOthers(overrides: Partial<Record<PickupCheckCode, boolean>> = {}) {
  const passes = screen.getAllByRole("radio", { name: "Pass" });
  const problems = screen.getAllByRole("radio", { name: "Problem" });
  const offset = passes.length - ON_SCREEN.length;
  for (const [index, code] of ON_SCREEN.entries()) {
    const passed = overrides[code] ?? true;
    await fireEvent.press((passed ? passes : problems)[index + offset]);
  }
}

function escalatedFrom(order: Order, counted: number): Order {
  return {
    ...order,
    pickupChecklist: {
      status: "failed_escalated",
      checks: [
        { code: "quantity_match", passed: false },
        ...OTHER_FIVE.map((code) => ({ code, passed: true })),
      ],
      counts: [
        { lineItemId: "cline_cards", expectedQuantity: 200, countedQuantity: counted },
        { lineItemId: "cline_flyers", expectedQuantity: 50, countedQuantity: 50 },
      ],
      evidenceFileIds: ["fil_photo"],
      failureNote: "Twenty cards missing from the second box",
      completedAt: "2026-09-27T07:00:00.000Z",
      completedBy: "user_rider",
      escalationId: "esc_1",
      signOffPrompt: null,
      handoffSignature: null,
    },
  };
}

beforeEach(() => {
  useSession.setState({ user: { id: "user_rider", role: "rider" } } as never);
});

describe("the count and six checks at the counter", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockEvidence.stored = {};
    api.getOrder.mockResolvedValue(atShop);
    useActiveTrip.setState({ order: atShop, loaded: true, loading: false, error: null });
    useTripProof.setState({ hydrated: true, checklists: {} });
  });

  it.each([true, false])("requires fresh physical counts and checks for each office pickup, preview %s", async (preview) => {
    const job: Order = { ...atShop, handoverFlow: "rider_packs" };
    api.getOrder.mockResolvedValue(job);
    const open = () => render(<DesignPreview.Provider value={preview}><PickupChecklistScreen /></DesignPreview.Provider>);
    await open();
    await screen.findByText("Business cards");
    await fireEvent.changeText(cardsField(), "200");
    await fireEvent.changeText(flyersField(), "50");
    await answerOthers();

    api.getOrder.mockResolvedValue({ ...job, ...redelivery });
    await act(async () => { invalidate("orders", job.id); });
    const next = () => screen.getByRole("button", { name: /Confirm all six checks|Next, office staff pack/ });
    await screen.findByText(/This reports the original shop/);
    expect(next()).toBeDisabled();
    expect(cardsField().props.value).toBe("");
    expect(flyersField().props.value).toBe("");
    await fireEvent.press(next());
    expect(api.submitPickupChecklist).not.toHaveBeenCalled();
    await fireEvent.changeText(cardsField(), "200");
    await fireEvent.changeText(flyersField(), "50");
    expect(next()).toBeDisabled();
    await answerOthers();
    expect(next()).toBeEnabled();
    await screen.unmount();

    api.getOrder.mockResolvedValue({ ...job, ...redelivery, activeTrip: { ...redelivery.activeTrip, id: "next" } });
    await open();
    await screen.findByText(/This reports the original shop/);
    expect(next()).toBeDisabled();
    expect(cardsField().props.value).toBe("");
    await screen.unmount();

    const officeJob = { ...job, ...redelivery };
    api.getOrder.mockResolvedValue(officeJob);
    api.submitPickupChecklist.mockResolvedValueOnce({
      order: { ...officeJob, pickupChecklist: { ...escalatedFrom(job, 200).pickupChecklist!, status: "inspected" } },
    });
    await open();
    await screen.findByText("Next, office staff pack");
    await fireEvent.press(next());
    expect(api.submitPickupChecklist).toHaveBeenCalledTimes(1);
    expect(api.submitPickupChecklist).toHaveBeenCalledWith(job.id, expect.any(Array), [
      { lineItemId: "cline_cards", countedQuantity: 200 },
      { lineItemId: "cline_flyers", countedQuantity: 50 },
    ], undefined);
    await screen.unmount();

    api.getOrder.mockResolvedValue(job);
    await open();
    await screen.findByText("Business cards");
    expect(cardsField().props.value).toBe("200");
    expect(flyersField().props.value).toBe("50");
  });

  it("keeps a different rider's counts out of a reassigned job", async () => {
    await render(<PickupChecklistScreen />);
    await screen.findByText("Business cards");
    await fireEvent.changeText(cardsField(), "193");
    await act(async () => {
      useSession.setState({ user: { id: "next_rider", role: "rider" } } as never);
    });
    expect(screen.getByText("Check your assigned job on the map.")).toBeTruthy();
    expect(screen.queryByText("Business cards")).toBeNull();
    await screen.unmount();
    api.getOrder.mockResolvedValue({ ...atShop, riderId: "next_rider" });
    await render(<PickupChecklistScreen />);
    await screen.findByText("Business cards");
    expect(cardsField().props.value).toBe("");
  });

  it.each([true, false])("keeps the office counter and original reporting responsibility separate, preview %s", async (preview) => {
    api.getOrder.mockResolvedValue({
      ...atShop, ...redelivery, handoverFlow: "rider_packs", pickupCountItems: atShop.pickupCountItems!.slice(0, 1),
    });
    await render(<DesignPreview.Provider value={preview}><PickupChecklistScreen /></DesignPreview.Provider>);
    await screen.findByText("Count the pieces with office staff and type the number.");
    expect(screen.getByText(/This reports the original shop/)).toBeTruthy();
    expect(screen.queryByText("Pay the shop first")).toBeNull();
    await fireEvent.changeText(cardsField(), "200");
    await answerOthers();
    expect(screen.getByRole("button", { name: "Next, office staff pack" })).toBeEnabled();
    expect(screen.getByText(/GRIDGO records the check. Watch office staff/)).toBeTruthy();
  });

  it("preview still needs every count, and a short count requires escalation", async () => {
    await render(<DesignPreview.Provider value><PickupChecklistScreen /></DesignPreview.Provider>);
    await screen.findByText("Business cards");
    await answerOthers();
    expect(actionButton()).toBeDisabled();
    await fireEvent.changeText(cardsField(), "199");
    await fireEvent.changeText(flyersField(), "50");
    expect(screen.getByText("Do not transport this package")).toBeTruthy();
    expect(actionButton()).toBeDisabled();
    expect(api.submitPickupChecklist).not.toHaveBeenCalled();
  });

  it("shows one empty count per line, with the item and what is expected", async () => {
    await render(<PickupChecklistScreen />);
    await screen.findByText("Business cards");

    expect(screen.getByText("Expected 200")).toBeTruthy();
    expect(screen.getByText("Expected 50")).toBeTruthy();
    // Never prefilled: an expected number in the box is a count nobody made.
    expect(cardsField().props.value).toBe("");
    expect(flyersField().props.value).toBe("");
    // The quantity check has no Pass button to tap past the count.
    expect(screen.getByText("Count the pieces")).toBeTruthy();
    expect(screen.getAllByRole("radio", { name: "Pass" })).toHaveLength(5);

    await answerOthers();
    expect(actionButton().props.accessibilityState.disabled).toBe(true);
    expect(screen.getByText("2 lines left to count.")).toBeTruthy();
  });

  it("goes on to the supplier's signature when every line matches, sending nothing yet", async () => {
    await render(<PickupChecklistScreen />);
    await screen.findByText("Business cards");

    await fireEvent.changeText(cardsField(), "200");
    await fireEvent.changeText(flyersField(), "50");
    await answerOthers();

    expect(screen.getAllByText("Matches")).toHaveLength(2);
    expect(actionButton().props.accessibilityState.disabled).toBe(false);
    await fireEvent.press(actionButton());

    expect(api.submitPickupChecklist).not.toHaveBeenCalled();
    expect(mockRouter.replace).toHaveBeenCalledWith({
      pathname: "/trip/handoff",
      params: { orderId: "ord_1" },
    });
    const draft = useTripProof.getState().getChecklist(pickupDraftKey(atShop, atShop.riderId)!);
    expect(draft?.counts).toEqual({ cline_cards: 200, cline_flyers: 50 });
    expect(draft?.completedAt).toEqual(expect.any(String));
  });

  it("blocks a short count until there is a photo and a note, then shows the pickup blocked", async () => {
    await render(<PickupChecklistScreen />);
    await screen.findByText("Business cards");

    await fireEvent.changeText(cardsField(), "180");
    await fireEvent.changeText(flyersField(), "50");
    await answerOthers();

    expect(screen.getByText("20 short")).toBeTruthy();
    expect(screen.getByText("Do not transport this package")).toBeTruthy();
    expect(actionButton().props.accessibilityState.disabled).toBe(true);
    expect(screen.getByText(/photograph the problem/i)).toBeTruthy();

    mockEvidence.stored = { delivery_photo: "fil_photo" };
    await fireEvent.changeText(
      screen.getByLabelText("What is wrong with this package"),
      "Twenty cards missing from the second box",
    );
    expect(actionButton().props.accessibilityState.disabled).toBe(false);
    // The rider reads the number they typed back before committing.
    expect(screen.getByText(/the count is 20 short on Business cards/)).toBeTruthy();

    api.submitPickupChecklist.mockResolvedValue({
      order: escalatedFrom(atShop, 180),
      escalation: { id: "esc_1", status: "open" },
    });
    await fireEvent.press(actionButton());

    await waitFor(() => expect(api.submitPickupChecklist).toHaveBeenCalledTimes(1));
    expect(api.submitPickupChecklist).toHaveBeenCalledWith(
      "ord_1",
      [
        { code: "quantity_match", passed: false },
        ...OTHER_FIVE.map((code) => ({ code, passed: true })),
      ],
      [
        { lineItemId: "cline_cards", countedQuantity: 180 },
        { lineItemId: "cline_flyers", countedQuantity: 50 },
      ],
      {
        failure: {
          failureNote: "Twenty cards missing from the second box",
          evidenceFileIds: ["fil_photo"],
        },
      },
    );

    // A 200 that leaves the package at the shop is not a pickup.
    await screen.findByText("Pickup blocked. Operations has been alerted.");
    expect(screen.getByText("Counted 180 of 200")).toBeTruthy();
    expect(screen.getByText("Twenty cards missing from the second box")).toBeTruthy();
    expect(mockRouter.back).not.toHaveBeenCalled();
    expect(useActiveTrip.getState().order?.pickupChecklist?.status).toBe("failed_escalated");
    expect(useTripProof.getState().getChecklist(pickupDraftKey(atShop, atShop.riderId)!)).toBeNull();
    expect(screen.queryByLabelText(/pieces counted of/i)).toBeNull();
  });

  it("escalates a failed check even when the count matches", async () => {
    mockEvidence.stored = { delivery_photo: "fil_photo" };
    await render(<PickupChecklistScreen />);
    await screen.findByText("Business cards");

    await fireEvent.changeText(cardsField(), "200");
    await fireEvent.changeText(flyersField(), "50");
    await answerOthers({ visible_defects: false });
    await fireEvent.changeText(
      screen.getByLabelText("What is wrong with this package"),
      "First forty cards are smudged",
    );
    api.submitPickupChecklist.mockResolvedValue({
      order: { ...escalatedFrom(atShop, 200) },
      escalation: { id: "esc_1", status: "open" },
    });

    await fireEvent.press(actionButton());
    await waitFor(() => expect(api.submitPickupChecklist).toHaveBeenCalledTimes(1));
    const [, checks, counts] = api.submitPickupChecklist.mock.calls[0];
    expect(checks).toContainEqual({ code: "quantity_match", passed: true });
    expect(checks).toContainEqual({ code: "visible_defects", passed: false });
    expect(counts).toEqual([
      { lineItemId: "cline_cards", countedQuantity: 200 },
      { lineItemId: "cline_flyers", countedQuantity: 50 },
    ]);
  });

  it("opens straight onto the blocked receipt while the escalation is open", async () => {
    api.getOrder.mockResolvedValue(escalatedFrom(atShop, 180));
    await render(<PickupChecklistScreen />);

    await screen.findByText("Pickup blocked. Operations has been alerted.");
    expect(screen.getByText("20 short")).toBeTruthy();
    expect(screen.queryByLabelText(/pieces counted of/i)).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Back to the trip" }));
    expect(mockRouter.back).toHaveBeenCalled();
  });

  it("asks for a fresh count once Operations has answered", async () => {
    api.getOrder.mockResolvedValue({
      ...atShop,
      pickupChecklist: { ...escalatedFrom(atShop, 180).pickupChecklist!, status: "escalation_resolved" },
    });
    await render(<PickupChecklistScreen />);

    await screen.findByText("Operations has answered");
    expect(cardsField().props.value).toBe("");
  });

  it("stops the pickup when the order has no number to count against", async () => {
    api.getOrder.mockResolvedValue({ ...atShop, pickupCountItems: null });
    await render(<PickupChecklistScreen />);

    await screen.findByText("No count to check against");
    await answerOthers();
    expect(actionButton().props.accessibilityState.disabled).toBe(true);
    expect(screen.getByText(/call operations before you take anything/i)).toBeTruthy();
  });

  it("keeps working against an API older than counting", async () => {
    const { pickupCountItems: _omit, ...legacy } = atShop;
    api.getOrder.mockResolvedValue(legacy);
    mockEvidence.stored = { delivery_photo: "fil_photo" };
    await render(<PickupChecklistScreen />);
    await screen.findByText("Quantity matches");

    expect(screen.queryByLabelText(/pieces counted of/i)).toBeNull();
    expect(screen.getAllByRole("radio", { name: "Pass" })).toHaveLength(6);
    await fireEvent.press(screen.getAllByRole("radio", { name: "Pass" })[0]);
    await answerOthers({ specification_match: false });
    await fireEvent.changeText(
      screen.getByLabelText("What is wrong with this package"),
      "Wrong material on every piece",
    );
    api.submitPickupChecklist.mockResolvedValue({
      order: { ...legacy, pickupChecklist: { ...escalatedFrom(atShop, 200).pickupChecklist!, counts: undefined } },
    });
    await fireEvent.press(actionButton());

    await waitFor(() => expect(api.submitPickupChecklist).toHaveBeenCalledTimes(1));
    expect(api.submitPickupChecklist.mock.calls[0][2]).toBeNull();
  });

  it("reloads the job when the server refuses the counts", async () => {
    const { ApiError } = jest.requireActual<typeof import("@/lib/api")>("@/lib/api");
    mockEvidence.stored = { delivery_photo: "fil_photo" };
    await render(<PickupChecklistScreen />);
    await screen.findByText("Business cards");
    await fireEvent.changeText(cardsField(), "180");
    await fireEvent.changeText(flyersField(), "50");
    await answerOthers();
    await fireEvent.changeText(
      screen.getByLabelText("What is wrong with this package"),
      "Twenty cards missing from the second box",
    );
    api.submitPickupChecklist.mockRejectedValue(
      new ApiError(400, { error: "invalid_pickup_counts" }),
    );
    api.getOrder.mockClear();

    await fireEvent.press(actionButton());

    await screen.findByText("Checks not recorded");
    expect(screen.getByText(/count every line again/i)).toBeTruthy();
    expect(screen.queryByText(/invalid_pickup_counts/)).toBeNull();
    await waitFor(() => expect(api.getOrder).toHaveBeenCalled());
  });
});

describe("the step's action stays at the bottom in every state (gridgo-rider#117)", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useTripProof.setState({ hydrated: true, checklists: {} });
  });

  it("holds the slot while the job loads, without a button to tap", async () => {
    api.getOrder.mockReturnValue(new Promise(() => undefined));
    await render(<PickupChecklistScreen />);
    expect(screen.getByLabelText("Loading the pickup checks")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("offers one way back, in the bar, when the job does not load", async () => {
    const { ApiError } = jest.requireActual<typeof import("@/lib/api")>("@/lib/api");
    api.getOrder.mockRejectedValue(new ApiError(404, { error: "not_found" }));
    await render(<PickupChecklistScreen />);
    await screen.findByText("This job did not load");

    expect(screen.getAllByRole("button", { name: "Back to the trip" })).toHaveLength(1);
    await fireEvent.press(screen.getByRole("button", { name: "Back to the trip" }));
    expect(mockRouter.back).toHaveBeenCalledTimes(1);
  });

  it("says what the button still needs above it, not below", async () => {
    api.getOrder.mockResolvedValue(atShop);
    await render(<PickupChecklistScreen />);
    await screen.findByText("Business cards");

    const bar = actionButton().parent!;
    const order = (bar.children as { props: { children?: unknown } }[]).map((child) =>
      child === actionButton() ? "button" : child.props.children,
    );
    expect(order).toEqual(["2 lines left to count.", "button"]);
  });
});

describe("a rider_packs job: the items are checked unpacked", () => {
  const packsJob: Order = {
    ...atShop,
    handoverFlow: "rider_packs",
    riderAssignedAt: "2026-09-27T06:00:00.000Z",
    shopHandover: {},
  };
  const packButton = () => screen.getByRole("button", { name: /shop packs next|confirm all six/i });

  beforeEach(() => {
    jest.clearAllMocks();
    mockEvidence.stored = {};
    api.getOrder.mockResolvedValue(packsJob);
    useActiveTrip.setState({ order: packsJob, loaded: true, loading: false, error: null });
    useTripProof.setState({ hydrated: true, checklists: {} });
  });

  it("words the checks for unpacked items and offers to record a packed arrival", async () => {
    await render(<PickupChecklistScreen />);
    await screen.findByText("Business cards");

    expect(screen.getByText("Box and wrap ready")).toBeTruthy();
    expect(screen.getByText("Checked together")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "The shop packed it already" }));
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: "/trip/arrived-packed",
      params: { orderId: "ord_1" },
    });
  });

  it("records the inspection with the counts and no signature, then opens the packing step", async () => {
    const inspected: Order = {
      ...packsJob,
      pickupChecklist: {
        status: "inspected",
        inspectionId: "inspection_1",
        checks: [],
        counts: [],
        evidenceFileIds: [],
        failureNote: null,
        completedAt: "2026-09-27T07:00:00.000Z",
        completedBy: "user_rider",
        escalationId: null,
        signOffPrompt: null,
        handoffSignature: null,
      },
    };
    api.submitPickupChecklist.mockResolvedValue({ order: inspected });
    await render(<PickupChecklistScreen />);
    await screen.findByText("Business cards");

    await fireEvent.changeText(cardsField(), "200");
    await fireEvent.changeText(flyersField(), "50");
    await answerOthers();
    expect(packButton().props.accessibilityState.disabled).toBe(false);
    await fireEvent.press(packButton());

    await waitFor(() => expect(api.submitPickupChecklist).toHaveBeenCalledTimes(1));
    const [orderId, checks, counts, outcome] = api.submitPickupChecklist.mock.calls[0];
    expect(orderId).toBe("ord_1");
    expect(checks).toHaveLength(6);
    expect(counts).toEqual([
      { lineItemId: "cline_cards", countedQuantity: 200 },
      { lineItemId: "cline_flyers", countedQuantity: 50 },
    ]);
    expect(outcome).toBeUndefined();
    expect(mockRouter.replace).toHaveBeenCalledWith({
      pathname: "/trip/pack",
      params: { orderId: "ord_1" },
    });
    expect(useTripProof.getState().getChecklist(pickupDraftKey(packsJob, packsJob.riderId)!)).toBeNull();
  });

  it("says when the packed arrival is already recorded, and stops offering it", async () => {
    api.getOrder.mockResolvedValue({
      ...packsJob,
      shopHandover: {
        arrivedPacked: [
          { at: "2026-09-27T06:30:00.000Z", riderId: "user_rider", supplierId: "user_supplier", assignedAt: "2026-09-27T06:00:00.000Z" },
        ],
      },
    });
    await render(<PickupChecklistScreen />);
    await screen.findByText("Recorded: packed before your check");
    expect(screen.queryByRole("button", { name: "The shop packed it already" })).toBeNull();
  });
});

// QA on rider 71f6d09 (Android 16, 360 dp): after focus and refocus the Count field sat under
// the fixed "Confirm all six checks" bar, and "1 over" was readable only with the keyboard
// dismissed. The bar rides the keyboard, so the focused field must clear the keyboard *and*
// the bar: the scroll's caret clearance includes the bar's measured height.
describe("the Count field stays above the bar while typing", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockEvidence.stored = {};
    api.getOrder.mockResolvedValue(atShop);
    useActiveTrip.setState({ order: atShop, loaded: true, loading: false, error: null });
    useTripProof.setState({ hydrated: true, checklists: {} });
  });

  type Node = { props: Record<string, unknown>; parent: Node | null };
  const up = (from: unknown, test: (node: Node) => boolean) => {
    let node = from as Node | null;
    while (node && !test(node)) node = node.parent;
    return node;
  };

  it("clears the keyboard plus the measured bar, and keeps the verdict in view", async () => {
    await render(<PickupChecklistScreen />);
    await screen.findByText("Business cards");

    const bar = up(actionButton(), (node) => typeof node.props.onLayout === "function" && String(node.props.className ?? "").includes("border-t"));
    expect(bar).toBeTruthy();
    await fireEvent(bar as never, "layout", { nativeEvent: { layout: { x: 0, y: 0, width: 360, height: 132 } } });

    const scroll = up(cardsField(), (node) => node.props.bottomOffset != null);
    expect(scroll?.props.bottomOffset).toBe(spacing.xl + 132);
    expect(scroll?.props.extraKeyboardSpace).toBe(132);

    // Typed over the expected number, the verdict is drawn above the field it belongs to.
    await fireEvent.changeText(cardsField(), "201");
    expect(screen.getByText("1 over")).toBeTruthy();
  });
});
