import { act, fireEvent, render, screen } from "@testing-library/react-native";

import { PlayRestartNotice } from "@/components/PlayRestartNotice";
import { resetLiveOfferForTests, setShellShownOffer, setShownOffer } from "@/store/liveOffer";
import { presentPlayRestart, resetPlayRestartForTests, usePlayRestart } from "@/store/playRestart";

/**
 * Play's "Update ready" question, in the app so it can step aside for a job
 * offer (review of gridgo-rider#250). A native alert could not: the rider had
 * to dismiss it to reach the offer under it.
 */
jest.mock("react-native-safe-area-context", () => ({
  ...jest.requireActual("react-native-safe-area-context"),
  useSafeAreaInsets: () => ({ top: 47, right: 0, bottom: 34, left: 0 }),
}));

const restart = jest.fn();

beforeEach(() => {
  jest.clearAllMocks();
  resetLiveOfferForTests();
  resetPlayRestartForTests();
});

function ask() {
  presentPlayRestart("Update ready", "Restart to finish updating.", [
    { text: "Later", style: "cancel" },
    { text: "Restart now", onPress: restart },
  ]);
}

it("asks in the app and restarts only from its own button", async () => {
  ask();
  await render(<PlayRestartNotice />);
  expect(screen.getByTestId("play-restart-notice")).toBeTruthy();
  await act(async () => fireEvent.press(screen.getByText("Restart now")));
  expect(restart).toHaveBeenCalledTimes(1);
  expect(usePlayRestart.getState().prompt).toBeNull();
});

it("alert first: steps aside when an offer arrives, and comes back unanswered after", async () => {
  ask();
  await render(<PlayRestartNotice />);
  await act(async () => setShellShownOffer("ord_offer"));
  expect(screen.queryByTestId("play-restart-notice")).toBeNull();
  expect(restart).not.toHaveBeenCalled();
  await act(async () => setShellShownOffer(null));
  expect(screen.getByTestId("play-restart-notice")).toBeTruthy();
});

it("offer first: is never drawn over an offer the map is showing", async () => {
  setShownOffer("ord_offer");
  ask();
  await render(<PlayRestartNotice />);
  expect(screen.queryByTestId("play-restart-notice")).toBeNull();
});

it("Later closes it without restarting", async () => {
  ask();
  await render(<PlayRestartNotice />);
  await act(async () => fireEvent.press(screen.getByText("Later")));
  expect(screen.queryByTestId("play-restart-notice")).toBeNull();
  expect(restart).not.toHaveBeenCalled();
});
