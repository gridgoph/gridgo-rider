import { render, waitFor } from "@testing-library/react-native";
import { Text } from "react-native";

import { useCashNoShowRecord } from "@/hooks/useCashNoShowRecord";
import type { Order, OrderCashDetail } from "@/lib/api";
import { useCashNoShow } from "@/store/cashNoShow";
import { useSession } from "@/store/session";

const order = {
  id: "ord_1",
  riderId: "user_rider",
  state: "out_for_delivery",
  cash: { method: "cash", version: 3, status: "due", noShowWaitSeconds: 60 },
} as unknown as Order;

const read = (version: number, patch: Partial<OrderCashDetail> = {}): OrderCashDetail => ({
  version,
  status: "due",
  amountDueMinor: 10_350,
  shopPaidAt: "2026-11-18T00:20:00.000Z",
  collectedAt: null,
  noShowApprovedAt: null,
  repaymentConfirmedAt: null,
  noShowStartedAt: null,
  noShowReportedAt: null,
  ...patch,
});

const STARTED = "2026-11-18T08:18:15.804Z";
const rendered = jest.fn();

function Probe({ detail, label }: { detail: OrderCashDetail; label: string }) {
  rendered();
  const record = useCashNoShowRecord("ord_1", order, detail);
  return <Text testID={label}>{record ? String(record.startedAtMs) : "none"}</Text>;
}

beforeEach(() => {
  rendered.mockClear();
  useSession.setState({
    user: { id: "user_rider", email: "rider@example.test", name: "Rider", role: "rider", verificationStatus: "approved" },
  } as never);
  useCashNoShow.setState({ byOrder: {}, hydrated: true, serverVersion: {}, waits: {} });
});

/*
  Found in the end-to-end run against gridgo-api#401: the delivery screen stays
  mounted under the no-show screen, each with its own read of the cash record.
  The older read (no wait yet) cleared what the newer one (wait started)
  adopted, and React stopped them with "Maximum update depth exceeded".
*/
it("two screens with reads of different ages settle on the newer one", async () => {
  const screen = await render(
    <>
      <Probe detail={read(2)} label="delivery" />
      <Probe detail={read(3, { noShowStartedAt: STARTED })} label="no-show" />
    </>,
  );
  await waitFor(() => expect(useCashNoShow.getState().byOrder.ord_1?.startedAtMs).toBe(Date.parse(STARTED)));
  expect(screen.getByTestId("no-show").props.children).toBe(String(Date.parse(STARTED)));
  expect(useCashNoShow.getState().serverVersion.ord_1).toBe(3);
  expect(rendered.mock.calls.length).toBeLessThan(20);
});

it("a start the server just accepted survives a read from before it", async () => {
  useCashNoShow.getState().started("ord_1", "call", 1_000, 3);
  await render(<Probe detail={read(2)} label="delivery" />);
  expect(useCashNoShow.getState().byOrder.ord_1?.startedAtMs).toBe(1_000);
});

it("a newer read still overrides: the server's start time replaces the phone's", async () => {
  useCashNoShow.getState().started("ord_1", "call", 1_000, 3);
  await render(<Probe detail={read(3, { noShowStartedAt: STARTED })} label="no-show" />);
  await waitFor(() => expect(useCashNoShow.getState().byOrder.ord_1?.startedAtMs).toBe(Date.parse(STARTED)));
  expect(useCashNoShow.getState().byOrder.ord_1?.contactMethod).toBe("call");
});

it("ignores late start and report replies once the next wait is underway", () => {
  const store = useCashNoShow.getState();
  store.replace("ord_1", { startedAtMs: 100, reportedAtMs: null, contactMethod: "call" }, 8);
  store.started("ord_1", "message", 10, 5);
  store.reported("ord_1", 20, 6);
  expect(useCashNoShow.getState().byOrder.ord_1).toEqual({ startedAtMs: 100, reportedAtMs: null, contactMethod: "call" });
  expect(useCashNoShow.getState().serverVersion.ord_1).toBe(8);
});

it("keeps proof for a reconciled start and successful collection, even after a late start reply", async () => {
  const store = useCashNoShow.getState();
  store.started("ord_1", "call", 1_000, 4);
  const view = await render(<Probe detail={read(4, { noShowStartedAt: STARTED })} label="no-show" />);
  store.started("ord_1", "call", 2_000, 4);
  expect(useCashNoShow.getState().byOrder.ord_1.startedAtMs).toBe(Date.parse(STARTED));
  expect(useCashNoShow.getState().waits.ord_1.proofRevision).toBe(0);
  await view.rerender(<Probe detail={read(5, { collectedAt: "2026-11-18T08:21:00.000Z" })} label="no-show" />);
  expect(useCashNoShow.getState().byOrder.ord_1).toBeUndefined();
  expect(useCashNoShow.getState().waits.ord_1.proofRevision).toBe(0);
});

it("invalidates proof once when a new server wait replaces a confirmed one without an intervening read", async () => {
  const store = useCashNoShow.getState();
  store.started("ord_1", "call", Date.parse(STARTED), 4);
  const view = await render(<Probe detail={read(4, { noShowStartedAt: STARTED })} label="no-show" />);
  const replacement = { noShowStartedAt: "2026-11-18T08:30:00.000Z" };
  await view.rerender(<Probe detail={read(7, replacement)} label="no-show" />);
  expect(useCashNoShow.getState().waits.ord_1.proofRevision).toBe(7);
  await view.rerender(<Probe detail={read(8, replacement)} label="no-show" />);
  expect(useCashNoShow.getState().waits.ord_1.proofRevision).toBe(7);
});
