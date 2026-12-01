import * as api from "@/lib/api";
import { forgetOfferRead, readDispatchOffers, REUSE_MS } from "@/lib/offerRead";

jest.mock("@/lib/api", () => ({ ...jest.requireActual("@/lib/api"), listDispatchOffers: jest.fn() }));
const list = api.listDispatchOffers as jest.Mock;

beforeEach(() => {
  jest.useFakeTimers({ now: 1_000_000 });
  list.mockReset();
  list.mockResolvedValue({ offers: [], serverTime: null });
  forgetOfferRead();
});
afterEach(() => jest.useRealTimers());

it("shares one request between an alert's read and the map's focus read", async () => {
  const a = readDispatchOffers("rider", { join: true });
  const b = readDispatchOffers("rider", { join: true });
  await Promise.all([a, b]);
  expect(list).toHaveBeenCalledTimes(1);
});

it("hands a finished read to exactly one late joiner, and only briefly", async () => {
  await readDispatchOffers("rider", { join: true });
  await readDispatchOffers("rider", { join: true });
  expect(list).toHaveBeenCalledTimes(1);
  await readDispatchOffers("rider", { join: true });
  expect(list).toHaveBeenCalledTimes(2);
  jest.advanceTimersByTime(REUSE_MS + 1);
  await readDispatchOffers("rider", { join: true });
  expect(list).toHaveBeenCalledTimes(3);
});

it("never joins for a change, for another account, or after the rider acted", async () => {
  const first = readDispatchOffers("rider", { join: true });
  await readDispatchOffers("rider");
  await readDispatchOffers("someone-else", { join: true });
  await first;
  forgetOfferRead();
  await readDispatchOffers("rider", { join: true });
  expect(list).toHaveBeenCalledTimes(4);
});

it("does not hold a failed read for anyone", async () => {
  list.mockRejectedValueOnce(new Error("offline"));
  await expect(readDispatchOffers("rider", { join: true })).rejects.toThrow("offline");
  await readDispatchOffers("rider", { join: true });
  expect(list).toHaveBeenCalledTimes(2);
});

it("carries when the request left and its answer arrived, for the server clock", async () => {
  const read = await readDispatchOffers("rider");
  expect(read.sentAt).toBe(1_000_000);
  expect(read.receivedAt).toBeGreaterThanOrEqual(read.sentAt);
});
