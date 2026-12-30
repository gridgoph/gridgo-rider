import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { Profiler } from "react";

import type { Order } from "@/lib/api";
import { useActiveTrip } from "@/store/activeTrip";
import { useSession } from "@/store/session";
import { useTripProof } from "@/store/tripProof";

/*
  6 Dec end-to-end test: typing the shop's piece count dropped keystrokes, the
  same report as the delivery step's receiver name (gridgo-rider#249). Each
  digit is state on the pickup screen, so each one re-renders it, and with it
  used to go the job header, the contact bar, the specification and artwork
  panels, all six check rows and every count field. This counts that work per
  keystroke: the digit may redraw its own row and field, nothing around them.
*/

const mockRenders = { commits: 0, ms: 0, header: 0, artwork: 0, specs: 0, contact: 0, rows: 0, fields: 0 };

/**
 * Stands in for a component and counts its mockRenders, memoised exactly when the
 * real one is: what is measured is whether the screen would redraw it.
 */
function mockCounting<P extends object>(actual: unknown, key: keyof typeof mockRenders, draw?: (props: P) => unknown) {
  const React = jest.requireActual<typeof import("react")>("react");
  const inner = ((actual as { type?: unknown }).type ?? actual) as (props: P) => unknown;
  const Counter = (props: P) => {
    mockRenders[key] += 1;
    return (draw ? draw(props) : null) as ReturnType<typeof React.createElement> | null;
  };
  const memoised = (actual as { $$typeof?: symbol }).$$typeof === Symbol.for("react.memo");
  return { Component: memoised ? React.memo(Counter) : Counter, inner };
}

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

jest.mock("@/hooks/useProofEvidence", () => {
  const value = {
    evidence: null,
    upload: { phase: "idle" },
    stored: {},
    captureError: null,
    cameraBlocked: false,
    takePhoto: () => undefined,
    attachSignature: () => undefined,
    retry: () => undefined,
    clear: () => undefined,
  };
  return { useProofEvidence: () => value };
});

// Panels that draw the job, its files and images: counted, not drawn.
jest.mock("@/components/TripStepHeader", () => ({
  TripStepHeader: mockCounting(jest.requireActual("@/components/TripStepHeader").TripStepHeader, "header").Component,
}));
jest.mock("@/components/ArtworkPanel", () => ({
  ArtworkPanel: mockCounting(jest.requireActual("@/components/ArtworkPanel").ArtworkPanel, "artwork").Component,
}));
jest.mock("@/components/ProductionSpecifications", () => ({
  ProductionSpecifications: mockCounting(
    jest.requireActual("@/components/ProductionSpecifications").ProductionSpecifications,
    "specs",
  ).Component,
}));
jest.mock("@/components/ContactBar", () => ({
  ContactBar: mockCounting(jest.requireActual("@/components/ContactBar").ContactBar, "contact").Component,
}));
// The check rows and the count fields are drawn for real, and counted.
jest.mock("@/components/PickupCheckRow", () => {
  const actual = jest.requireActual("@/components/PickupCheckRow").PickupCheckRow;
  const { inner } = mockCounting(actual, "rows");
  return { PickupCheckRow: mockCounting(actual, "rows", inner).Component };
});
jest.mock("@/components/PickupCountField", () => {
  const actual = jest.requireActual("@/components/PickupCountField").PickupCountField;
  const { inner } = mockCounting(actual, "fields");
  return { PickupCountField: mockCounting(actual, "fields", inner).Component };
});

// eslint-disable-next-line import/first
import PickupChecklistScreen from "@/app/trip/pickup";

const api = jest.requireMock("@/lib/api") as { getOrder: jest.Mock };

const atShop = {
  id: "ord_1",
  clientId: "user_client",
  supplierId: "user_supplier",
  riderId: "user_rider",
  state: "rider_assigned",
  title: "Print bundle",
  quantity: 2,
  address: "Bajada, Davao City",
  zone: "davao_central",
  deliveryFeeMinor: 6_000,
  pickup: { lat: 7.06, lng: 125.6, label: "PrintRight, Matina" },
  dropoff: { lat: 7.07, lng: 125.61, label: "Bajada" },
  supplierContact: { shopName: "PrintRight Davao", contactName: "Ana Reyes" },
  pickupChecklist: null,
  pickupCountItems: [
    { lineItemId: "cline_cards", itemName: "Business cards", expectedQuantity: 1200 },
    { lineItemId: "cline_flyers", itemName: "A5 flyers", expectedQuantity: 50 },
  ],
  timeline: [],
} as unknown as Order;

const cardsField = () => screen.getByLabelText("Pieces counted of Business cards, expected 1,200");

function reset() {
  for (const key of Object.keys(mockRenders) as (keyof typeof mockRenders)[]) mockRenders[key] = 0;
}

function Measured() {
  return (
    <Profiler
      id="pickup"
      onRender={(_id, _phase, actualMs) => {
        mockRenders.commits += 1;
        mockRenders.ms += actualMs;
      }}
    >
      <PickupChecklistScreen />
    </Profiler>
  );
}

async function settle() {
  await act(async () => {
    await Promise.resolve();
  });
}

beforeEach(() => {
  useSession.setState({ user: { id: "user_rider", role: "rider" } } as never);
  jest.clearAllMocks();
  api.getOrder.mockResolvedValue(atShop);
  useActiveTrip.setState({ order: atShop, loaded: true, loading: false, error: null });
  useTripProof.setState({ hydrated: true, checklists: {} });
});

it("types a four-digit count without redrawing the screen around the field", async () => {
  await render(<Measured />);
  await screen.findByText("Business cards");
  await settle();
  reset();

  for (const text of ["1", "12", "120", "1200"]) {
    await fireEvent.changeText(cardsField(), text);
  }
  await settle();

  // Every digit is kept, and the verdict follows the last one.
  expect(cardsField().props.value).toBe("1200");
  expect(screen.getByText("Matches")).toBeTruthy();

  // One commit per digit, and in it only the count's own row and field: the
  // header, contact bar, specification and artwork panels and the five other
  // check rows have nothing new to draw. Before: each of those four times,
  // and 24 row and 8 field renders.
  expect(mockRenders.commits).toBe(4);
  expect(mockRenders.header).toBe(0);
  expect(mockRenders.contact).toBe(0);
  expect(mockRenders.specs).toBe(0);
  expect(mockRenders.artwork).toBe(0);
  expect(mockRenders.rows).toBe(4);
  expect(mockRenders.fields).toBe(4);
});
