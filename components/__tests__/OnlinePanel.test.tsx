import { render, screen } from "@testing-library/react-native";

import { OnlinePanel } from "@/components/OnlinePanel";
import { KEEP_ALIVE_REFUSED_LINE } from "@/lib/onlineKeepAlive";

const props = {
  canWork: true,
  offerWaiting: false,
  closedLine: null,
  lastOutcome: null,
  loadError: null,
  onToggle: () => {},
};

it("says, with an icon, that jobs may arrive late when the phone would not keep GRIDGO running", async () => {
  await render(<OnlinePanel {...props} online keepAliveLine={KEEP_ALIVE_REFUSED_LINE} />);
  expect(screen.getByTestId("keep-alive-line")).toBeTruthy();
  expect(screen.getByText(KEEP_ALIVE_REFUSED_LINE)).toBeTruthy();
  // The waiting line still says what to expect.
  expect(screen.getByText(/Waiting for an offer/)).toBeTruthy();
});

it("keeps the line off while offline, where it is not true", async () => {
  await render(<OnlinePanel {...props} online={false} keepAliveLine={KEEP_ALIVE_REFUSED_LINE} />);
  expect(screen.queryByTestId("keep-alive-line")).toBeNull();
});
