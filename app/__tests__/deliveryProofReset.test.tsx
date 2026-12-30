import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";

import { DesignPreview } from "@/hooks/useDesignPreview";
import { useSession } from "@/store/session";
import type { Order } from "@/lib/api";

let mockOrderId = "ord_1";
let mockFocused = true;

const mockRouter = { back: jest.fn(), replace: jest.fn(), push: jest.fn() };

jest.mock("expo-router", () => ({
  useFocusEffect: (callback: () => void) => {
    const focused = mockFocused;
    jest.requireActual<typeof import("react")>("react").useEffect(() => focused ? callback() : undefined, [callback, focused]);
  },
  useLocalSearchParams: () => ({ orderId: mockOrderId }),
  useRouter: () => mockRouter,
}));

jest.mock("@/lib/api", () => ({
  ...jest.requireActual("@/lib/api"),
  getOrder: jest.fn(),
  health: jest.fn(),
  storageStatus: () => "available",
  recordDelivery: jest.fn(),
  // No handover code on these jobs: the receipt is the subject here.
  getHandover: jest.fn(() => Promise.resolve(null)),
}));

jest.mock("@/lib/proofPhoto", () => ({
  ...jest.requireActual("@/lib/proofPhoto"),
  captureProofPhoto: jest.fn(() => Promise.resolve({
    ok: true,
    evidence: {
      kind: "photo", uri: "file:///cache/door.jpg", fileName: "door.jpg",
      mimeType: "image/jpeg", capturedAt: "2026-10-08T09:00:00.000Z", sizeBytes: 2048,
    },
  })),
}));

jest.mock("@/lib/attachments", () => ({
  ...jest.requireActual("@/lib/attachments"),
  uploadEvidence: jest.fn(({ orderId, onPhase }) => {
    const fileId = `fil_${orderId}`;
    onPhase({ phase: "stored", fileId });
    return { cancel: jest.fn(), result: Promise.resolve({ delivery_photo: fileId }) };
  }),
}));

// The screen is imported after its native pieces are mocked above.
// eslint-disable-next-line import/first
import DeliveryProofScreen from "@/app/trip/delivery";

const api = jest.requireMock("@/lib/api") as {
  getOrder: jest.Mock;
  health: jest.Mock;
  recordDelivery: jest.Mock;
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
} as unknown as Order;

const confirm = () => screen.getByRole("button", { name: /confirm delivery/i });
const reminded = () => screen.getByRole("checkbox", { name: "I reminded the client" });

it("clears saved proof when the same delivery screen switches orders", async () => {
  api.health.mockResolvedValue({});
  api.getOrder.mockImplementation((id: string) => Promise.resolve({ ...atDoor, id }));
  api.recordDelivery.mockResolvedValue({ ...atDoor, id: "ord_2", state: "issue_window_open" });
  const view = await render(<DeliveryProofScreen />);
  await screen.findByText("No evidence yet");
  await fireEvent.press(screen.getByRole("button", { name: "Open the camera" }));
  await screen.findByText("Saved on the server");
  expect(confirm()).toBeDisabled();
  await fireEvent.press(reminded());
  expect(confirm()).toBeEnabled();

  mockOrderId = "ord_2";
  await view.rerender(<DeliveryProofScreen />);
  await screen.findByText("No evidence yet");
  expect(screen.queryByText("Saved on the server")).toBeNull();
  expect(screen.queryByLabelText("The proof photo you captured")).toBeNull();
  expect(confirm()).toBeDisabled();
  await fireEvent.press(confirm());
  expect(api.recordDelivery).not.toHaveBeenCalled();

  await fireEvent.press(screen.getByRole("button", { name: "Open the camera" }));
  await screen.findByText("Saved on the server");
  // The previous job's tick does not carry over to this client.
  expect(reminded()).not.toBeChecked();
  await fireEvent.press(reminded());
  await fireEvent.press(confirm());
  await waitFor(() => expect(api.recordDelivery).toHaveBeenCalledWith("ord_2", {
    evidenceFileId: "fil_ord_2", evidenceType: "photo",
    handoffReminderVersion: 1, remindedClient: true, clientAgreedToPhoto: false,
  }));
});

describe("native Back from the preview wait", () => {
  // Legacy paper proof has no receipt read on focus. The wait must still
  // recheck the job before the saved photo and confirmation become usable.
  const original = { ...atDoor, riderAssignedAt: "2026-12-30T01:00:00Z" };
  const proof = () => <DesignPreview.Provider value><DeliveryProofScreen /></DesignPreview.Provider>;

  beforeEach(async () => {
    jest.clearAllMocks();
    mockOrderId = original.id;
    mockFocused = true;
    useSession.setState({ user: {
      id: "user_rider", name: "Rider", role: "rider", email: "", designPreview: { enabled: true },
    } });
    api.health.mockResolvedValue({});
    api.getOrder.mockResolvedValue(original);
    await render(proof());
    await fireEvent.press(await screen.findByRole("button", { name: "Photo at the door" }));
    await screen.findByText("Saved on the server");
    await fireEvent.press(reminded());
    expect(confirm()).toBeEnabled();
    await fireEvent.press(screen.getByText("Client is not here"));
    mockFocused = false;
    await screen.rerender(proof());
  });

  async function nativeBack() {
    mockFocused = true;
    await screen.rerender(proof());
  }

  it.each([
    { state: "cancelled" }, { state: "issue_window_open" }, { state: "completed" },
    { riderId: "other" }, { riderId: null }, { deliveryEvidence: { recordedAt: "2026-12-30T01:01:00Z" } },
  ])("never reopens saved proof for a closed or reassigned delivery %#", async (change) => {
    let resolve!: (value: unknown) => void;
    api.getOrder.mockReturnValueOnce(new Promise((done) => { resolve = done; }));
    await nativeBack();
    expect(screen.queryByText("Saved on the server")).toBeNull();
    expect(screen.queryByText("Confirm delivery")).toBeNull();
    await act(async () => resolve({ ...original, ...change }));
    expect(screen.getByText("This delivery is no longer available")).toBeTruthy();
    expect(screen.queryByText("Confirm delivery")).toBeNull();
    expect(api.recordDelivery).not.toHaveBeenCalled();
  });

  it("clears proof on a new assignment to the same rider and order", async () => {
    api.getOrder.mockResolvedValue({ ...original, riderAssignedAt: "2026-12-30T01:01:00Z" });
    await nativeBack();
    await screen.findByText("Photo at the door");
    expect(screen.queryByText("Saved on the server")).toBeNull();
    expect(confirm()).toBeDisabled();
    await fireEvent.press(screen.getByRole("button", { name: "Photo at the door" }));
    expect(reminded()).not.toBeChecked();
    expect(api.recordDelivery).not.toHaveBeenCalled();
  });

  it("hides proof while offline and keeps the same assignment's photo and tick on retry", async () => {
    api.getOrder.mockRejectedValueOnce(new Error("Offline"));
    await nativeBack();
    expect(screen.queryByText("Saved on the server")).toBeNull();
    expect(screen.queryByText("Confirm delivery")).toBeNull();
    await fireEvent.press(await screen.findByText("Check again"));
    await screen.findByText("Saved on the server");
    expect(reminded()).toBeChecked();
    expect(confirm()).toBeEnabled();
    expect(api.recordDelivery).not.toHaveBeenCalled();
  });
});
