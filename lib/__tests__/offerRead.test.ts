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

describe("the answer that found an offer (gridgo-rider#248)", () => {
  const offer = { id: "ord_offer", state: "ready_for_dispatch" } as api.Order;

  it("is handed to a joiner at once while a newer read is still pending", async () => {
    list.mockResolvedValueOnce({ offers: [offer], serverTime: null });
    const hit = await readDispatchOffers("rider");
    // A hint queued during the hit starts a newer read that never answers.
    list.mockReturnValueOnce(new Promise(() => undefined));
    void readDispatchOffers("rider");
    const joined = await readDispatchOffers("rider", { join: true });
    expect(joined).toBe(hit);
    expect(joined.offers).toEqual([offer]);
  });

  it("is handed over even when the newer read fails", async () => {
    list.mockResolvedValueOnce({ offers: [offer], serverTime: null });
    const hit = await readDispatchOffers("rider");
    list.mockRejectedValueOnce(new Error("offline"));
    await expect(readDispatchOffers("rider")).rejects.toThrow("offline");
    await expect(readDispatchOffers("rider", { join: true })).resolves.toBe(hit);
  });

  it("gives way to a newer answer that has settled, to another account, to an answer, and to time", async () => {
    list.mockResolvedValueOnce({ offers: [offer], serverTime: null });
    await readDispatchOffers("rider");
    jest.advanceTimersByTime(1);
    // A newer, empty answer: the offer has gone.
    await readDispatchOffers("rider");
    const calls = list.mock.calls.length;
    await readDispatchOffers("rider", { join: true });
    expect(list.mock.calls.length).toBe(calls);

    list.mockResolvedValueOnce({ offers: [offer], serverTime: null });
    await readDispatchOffers("rider");
    await readDispatchOffers("someone-else", { join: true });
    forgetOfferRead();
    const before = list.mock.calls.length;
    await readDispatchOffers("rider", { join: true });
    expect(list.mock.calls.length).toBe(before + 1);

    list.mockResolvedValueOnce({ offers: [offer], serverTime: null });
    const hit = await readDispatchOffers("rider");
    jest.advanceTimersByTime(REUSE_MS + 1);
    await expect(readDispatchOffers("rider", { join: true })).resolves.not.toBe(hit);
  });
});
