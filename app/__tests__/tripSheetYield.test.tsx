import { act, fireEvent, render, screen } from "@testing-library/react-native";

import type { Order } from "@/lib/api";
import { offerArrivedWhileCovered, resetLiveOfferForTests } from "@/store/liveOffer";
import { useSheets } from "@/store/sheets";

/*
  The Set off and Already packed sheets are native sheets: an offer's banner
  was drawn under them while its 30 seconds ran (review of gridgo-rider#250,
  tracked as gg-rider-trip-sheets-cover-offer). Like every other sheet, they
  now count as covering the screen and close, unanswered, when an offer comes.
*/

const mockNavigation = {
  getState: jest.fn(() => ({ key: "stack", routes: [{ key: "trip" }, { key: "sheet" }] })),
  dispatch: jest.fn(),
};
jest.mock("expo-router", () => ({
  useLocalSearchParams: () => ({ orderId: "ord_1" }),
  useNavigation: () => mockNavigation,
  useRoute: () => ({ key: "sheet" }),
}));

const mockTrip: { order: Order | null } = { order: null };
jest.mock("@/hooks/useTripOrder", () => ({
  useTripOrder: () => ({ order: mockTrip.order, loading: false, error: null }),
}));

const mockTransition = jest.fn();
jest.mock("@/lib/api", () => ({
  ...jest.requireActual("@/lib/api"),
  transitionOrder: (...args: unknown[]) => mockTransition(...args),
}));

// eslint-disable-next-line import/first
import StartDeliverySheet from "@/app/trip/start";

const atShop = {
  id: "ord_1",
  state: "picked_up",
  dropoff: { lat: 7.07, lng: 125.61, label: "Bajada" },
  address: "Bajada, Davao City",
} as unknown as Order;

const POP = { type: "POP", payload: { count: 1 }, source: "sheet", target: "stack" };

async function offerArrives() {
  await act(async () => {
    offerArrivedWhileCovered({ orderId: "ord_2", expiresAt: null, readSentAt: 1, holdMs: 30_000 });
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  resetLiveOfferForTests();
  mockTrip.order = atShop;
});

it("counts as a sheet over the screen while it is up", async () => {
  const view = await render(<StartDeliverySheet />);
  expect(useSheets.getState().tripSheet).toBe(true);
  await view.unmount();
  expect(useSheets.getState().tripSheet).toBe(false);
});

it("closes, unanswered, when a job offer arrives", async () => {
  await render(<StartDeliverySheet />);
  expect(screen.getByText("Set off for the client?")).toBeTruthy();

  await offerArrives();

  expect(mockNavigation.dispatch).toHaveBeenCalledTimes(1);
  expect(mockNavigation.dispatch).toHaveBeenCalledWith(POP);
  expect(mockTransition).not.toHaveBeenCalled();
});

it("waits for its own request, then closes once", async () => {
  let answer: (order: Order) => void = () => undefined;
  mockTransition.mockImplementation(() => new Promise<Order>((resolve) => (answer = resolve)));
  await render(<StartDeliverySheet />);

  await fireEvent.press(screen.getByText("Yes, I am leaving now"));
  await offerArrives();
  expect(mockNavigation.dispatch).not.toHaveBeenCalled();

  await act(async () => {
    answer({ ...atShop, state: "out_for_delivery" } as Order);
  });
  expect(mockNavigation.dispatch).toHaveBeenCalledTimes(1);
});
