import { redelivery } from "@/test/redelivery";
import * as api from "@/lib/api";
import {
  acceptDispatchOffer,
  declineDispatchOffer,
  offerAnswerInFlight,
  resetOfferAnswersForTests,
  TRIP_UNCONFIRMED_LINE,
} from "@/lib/offerActions";
import { useActiveTrip } from "@/store/activeTrip";
import { useSession } from "@/store/session";

jest.mock("@/lib/api", () => ({
  ...jest.requireActual("@/lib/api"),
  acceptOffer: jest.fn(),
  declineOffer: jest.fn(),
  recordShopMilestone: jest.fn(),
  listOrders: jest.fn(),
}));
const mocked = api as jest.Mocked<typeof api>;

/**
 * One answer per offer at a time, held synchronously, whichever card or
 * button it came from (review of gridgo-rider#250). With the offer drawn by
 * both the map and the app shell, two mounted handlers can fire before
 * either re-renders.
 */
const offer = {
  id: "ord_offer",
  state: "ready_for_dispatch",
  fulfillmentMode: "pickup",
  dispatchOffer: { id: "dof_1", status: "offered" },
} as unknown as api.Order;

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  jest.clearAllMocks();
  resetOfferAnswersForTests();
  useSession.setState({ user: { id: "user_rider", role: "rider", verificationStatus: "approved" } } as never);
  // A trip read for this rider has answered and found no job.
  useActiveTrip.setState({
    order: null,
    loaded: true,
    loading: false,
    reconciling: false,
    acceptingOffer: false,
    error: null,
    reconciledRiderId: "user_rider",
  } as never);
});

const realRefresh = useActiveTrip.getState().refresh;
afterEach(() => useActiveTrip.setState({ refresh: realRefresh }));

it("never sends Accept after the latest trip read failed, even if an earlier one was empty (review of gridgo-rider#250)", async () => {
  // The real store and handler: one empty read…
  useActiveTrip.setState({
    order: null,
    loaded: false,
    loading: false,
    reconciling: false,
    acceptingOffer: false,
    error: null,
    reconciledRiderId: null,
  } as never);
  mocked.listOrders.mockResolvedValueOnce([]);
  await useActiveTrip.getState().refresh("user_rider", "refresh");
  // …then one failed refresh.
  mocked.listOrders.mockRejectedValueOnce(new TypeError("Network request failed"));
  await useActiveTrip.getState().refresh("user_rider", "refresh");
  expect(useActiveTrip.getState().error).not.toBeNull();

  mocked.listOrders.mockReturnValueOnce(new Promise(() => undefined));
  const calls = mocked.listOrders.mock.calls.length;
  await expect(acceptDispatchOffer(offer)).resolves.toEqual({ ok: false, closed: null, message: TRIP_UNCONFIRMED_LINE });
  expect(mocked.acceptOffer).not.toHaveBeenCalled();
  // The rider is told the app is checking, and it does: the trip is read again.
  expect(mocked.listOrders.mock.calls.length).toBe(calls + 1);
});

it("accepts only once a trip read for this rider has found no job (review of gridgo-rider#250)", async () => {
  mocked.acceptOffer.mockResolvedValue({ ...offer, riderId: "user_rider", state: "assigned" } as api.Order);
  for (const unresolved of [
    { loaded: false, loading: true, reconciledRiderId: null },
    { loaded: true, reconciling: true },
    { loaded: true, reconciledRiderId: "someone_else" },
    { order: { id: "ord_trip", riderId: "user_rider", state: "out_for_delivery" } },
    { error: "Your trip did not load." },
  ]) {
    useActiveTrip.setState({
      order: null,
      loaded: true,
      loading: false,
      reconciling: false,
      acceptingOffer: false,
      reconciledRiderId: "user_rider",
      error: null,
      refresh: jest.fn(async () => undefined),
      ...unresolved,
    } as never);
    await expect(acceptDispatchOffer(offer)).resolves.toEqual({ ok: false, closed: null, message: TRIP_UNCONFIRMED_LINE });
  }
  expect(mocked.acceptOffer).not.toHaveBeenCalled();
});

it("sends one accept for a double press", async () => {
  const answer = deferred<api.Order>();
  mocked.acceptOffer.mockReturnValue(answer.promise);
  const first = acceptDispatchOffer(offer);
  const second = await acceptDispatchOffer(offer);
  expect(second).toEqual({ ok: false, inFlight: true });
  expect(offerAnswerInFlight(offer)).toBe(true);
  answer.resolve({ ...offer, riderId: "user_rider", state: "assigned" } as api.Order);
  await expect(first).resolves.toEqual({ ok: true });
  expect(mocked.acceptOffer).toHaveBeenCalledTimes(1);
  expect(offerAnswerInFlight(offer)).toBe(false);
});

it("sends one decline for a double press", async () => {
  const answer = deferred<void>();
  mocked.declineOffer.mockReturnValue(answer.promise as never);
  const first = declineDispatchOffer(offer);
  expect(await declineDispatchOffer(offer)).toEqual({ ok: false, inFlight: true });
  answer.resolve();
  await first;
  expect(mocked.declineOffer).toHaveBeenCalledTimes(1);
});

it("sends no decline while an accept for the same offer is on its way", async () => {
  const answer = deferred<api.Order>();
  mocked.acceptOffer.mockReturnValue(answer.promise);
  const accepting = acceptDispatchOffer(offer);
  expect(await declineDispatchOffer(offer)).toEqual({ ok: false, inFlight: true });
  expect(mocked.declineOffer).not.toHaveBeenCalled();
  answer.resolve({ ...offer, riderId: "user_rider", state: "assigned" } as api.Order);
  await accepting;
});

it("lets the rider try again once a refused accept has settled", async () => {
  mocked.acceptOffer.mockRejectedValueOnce(new TypeError("Network request failed"));
  const refused = await acceptDispatchOffer(offer);
  expect(refused).toMatchObject({ ok: false, message: "Check this phone's connection, then try again." });
  mocked.acceptOffer.mockResolvedValueOnce({ ...offer, riderId: "user_rider", state: "assigned" } as api.Order);
  await expect(acceptDispatchOffer(offer)).resolves.toEqual({ ok: true });
  expect(mocked.acceptOffer).toHaveBeenCalledTimes(2);
});

it("ignores a late heading notification response after the same order has a new leg", async () => {
  const accepted: api.Order = { ...offer, riderId: "user_rider", state: "rider_assigned", fulfillmentMode: "delivery" };
  const reply = deferred<api.Order>();
  mocked.acceptOffer.mockResolvedValueOnce(accepted);
  mocked.recordShopMilestone.mockReturnValueOnce(reply.promise);
  await acceptDispatchOffer(offer);
  expect(mocked.recordShopMilestone).toHaveBeenCalledWith(accepted.id, "heading_to_shop");
  const next = { ...accepted, ...redelivery };
  useActiveTrip.getState().setOrder(next);
  reply.resolve(accepted);
  await reply.promise;
  expect(useActiveTrip.getState().order).toBe(next);
});
