import { act, render } from "@testing-library/react-native";
import { StackRouter } from "expo-router/react-navigation";
import { Text } from "react-native";

import ConfirmSheet from "@/app/confirm";
import { useSheetExit } from "@/hooks/useSheetExit";
import { resetLiveOfferForTests, useLiveOffer } from "@/store/liveOffer";
import { askConfirm, useSheets } from "@/store/sheets";

/**
 * A sheet that steps aside for a job offer closes its own route, once, and
 * nothing else (review of gridgo-rider#250). A blind `router.back()` raced an
 * offer alert's tap: with the map pushed above the sheet, back popped the
 * map — the offer's own destination — and left the sheet up.
 */
const mockNavigation = {
  getState: jest.fn(),
  dispatch: jest.fn(),
};
jest.mock("expo-router", () => ({
  router: { push: jest.fn(), back: jest.fn() },
  useNavigation: () => mockNavigation,
  useRoute: () => ({ key: "sheet-route" }),
}));

beforeEach(() => {
  jest.clearAllMocks();
  resetLiveOfferForTests();
  useSheets.setState({ confirm: null });
  mockNavigation.getState.mockReturnValue({ key: "root-stack", routes: [{ key: "tabs" }, { key: "sheet-route" }] });
});

function Probe({ onReady }: { onReady: (exit: ReturnType<typeof useSheetExit>) => void }) {
  onReady(useSheetExit());
  return <Text>sheet</Text>;
}

it("removes exactly the sheet, even when an offer tap has pushed the map above it", () => {
  // The action the hook sends, through the stack's real router.
  const router = StackRouter({});
  const state = {
    stale: false as const,
    type: "stack" as const,
    key: "root-stack",
    index: 2,
    routeNames: ["(tabs)", "app-update", "map"],
    routes: [
      { key: "tabs", name: "(tabs)" },
      { key: "sheet-route", name: "app-update" },
      { key: "map-route", name: "map" },
    ],
    preloadedRoutes: [],
  };
  const next = router.getStateForAction(
    state as never,
    { type: "POP", payload: { count: 1 }, source: "sheet-route", target: "root-stack" },
    { routeNames: state.routeNames, routeParamList: {}, routeGetIdList: {} } as never,
  ) as { routes: { key: string }[] };
  expect(next.routes.map((route) => route.key)).toEqual(["tabs", "map-route"]);
});

it("dismisses once, and not at all once the sheet has gone", async () => {
  let exit!: ReturnType<typeof useSheetExit>;
  const view = await render(<Probe onReady={(value) => (exit = value)} />);
  exit.dismiss();
  exit.dismiss();
  expect(mockNavigation.dispatch).toHaveBeenCalledTimes(1);

  jest.clearAllMocks();
  let second!: ReturnType<typeof useSheetExit>;
  await view.rerender(<Probe key="again" onReady={(value) => (second = value)} />);
  // Swiped away by the rider before anything answered: a late dismiss sends nothing.
  mockNavigation.getState.mockReturnValue({ key: "root-stack", routes: [{ key: "tabs" }] });
  second.dismiss();
  expect(mockNavigation.dispatch).not.toHaveBeenCalled();
});

it("a confirmation steps aside for an offer, answered the safe way", async () => {
  const answer = askConfirm({
    question: "Sign out of GRIDGO on this phone?",
    consequence: "You will need to sign in again.",
    confirmLabel: "Sign out",
    cancelLabel: "Stay signed in",
    destructive: true,
  });
  await render(<ConfirmSheet />);
  await act(async () => {
    useLiveOffer.setState({
      covered: { orderId: "ord_offer", expiresAt: null, readSentAt: Date.now(), holdMs: 30_000 },
    });
  });
  await expect(answer).resolves.toBe(false);
  expect(mockNavigation.dispatch).toHaveBeenCalledTimes(1);
  expect(mockNavigation.dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: "POP", source: "sheet-route" }));
});
