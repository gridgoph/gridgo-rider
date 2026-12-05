import * as api from "@/lib/api";
import { forgetOfferRead, readDispatchOffers, readShowsLiveOffer, REUSE_MS } from "@/lib/offerRead";
import { beginOfferCheck, noteOfferAnswered, resetLiveOfferForTests, useLiveOffer } from "@/store/liveOffer";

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

describe("the answer that found an offer (gridgo-rider#248, review of #250)", () => {
  const NOW = 1_000_000;
  const at = (ms: number) => new Date(ms).toISOString();
  function offered(id: string, expiresInMs: number): api.Order {
    return {
      id,
      state: "ready_for_dispatch",
      riderId: null,
      updatedAt: at(NOW),
      dispatchOffer: { id: `off_${id}`, status: "offered", expiresAt: at(NOW + expiresInMs), timeoutSeconds: 30 },
    } as unknown as api.Order;
  }
  const answer = (offers: api.Order[]) => ({ offers, serverTime: at(Date.now()) });

  beforeEach(() => resetLiveOfferForTests());

  it("is handed to a joiner that names it, at once, while a newer read is still pending", async () => {
    list.mockResolvedValueOnce(answer([offered("ord_a", 20_000)]));
    await readDispatchOffers("rider");
    // A hint queued during the hit starts a newer read that never answers.
    list.mockReturnValueOnce(new Promise(() => undefined));
    void readDispatchOffers("rider");
    const joined = await readDispatchOffers("rider", { join: true, want: "ord_a" });
    expect(joined.offers.map((o) => o.id)).toEqual(["ord_a"]);
    expect(list).toHaveBeenCalledTimes(2);
  });

  it("is handed over even when the newer read fails", async () => {
    list.mockResolvedValueOnce(answer([offered("ord_a", 20_000)]));
    await readDispatchOffers("rider");
    list.mockRejectedValueOnce(new Error("offline"));
    await expect(readDispatchOffers("rider")).rejects.toThrow("offline");
    const joined = await readDispatchOffers("rider", { join: true, want: "ord_a" });
    expect(joined.offers.map((o) => o.id)).toEqual(["ord_a"]);
  });

  it("an alert's tap for offer B is never served the answer that held A", async () => {
    // A was found, and has since run out.
    list.mockResolvedValueOnce(answer([offered("ord_a", 2_000)]));
    const first = await readDispatchOffers("rider");
    jest.advanceTimersByTime(3_000);
    // B's read is on its way.
    let answerB!: (value: unknown) => void;
    list.mockReturnValueOnce(new Promise((resolve) => { answerB = resolve; }));
    const pending = readDispatchOffers("rider");
    const tap = readDispatchOffers("rider", { join: true, want: "ord_b" });
    answerB(answer([offered("ord_b", 25_000)]));
    const read = await tap;
    await pending;
    expect(readShowsLiveOffer(read, "rider", "ord_b")).toBe(true);
    expect(readShowsLiveOffer(first, "rider", "ord_a")).toBe(false);
  });

  it("a joined answer that cannot confirm the named offer gets a current read", async () => {
    // An in-flight read started before B was offered answers with nothing.
    let early!: (value: unknown) => void;
    list.mockReturnValueOnce(new Promise((resolve) => { early = resolve; }));
    void readDispatchOffers("rider", { join: true });
    list.mockResolvedValueOnce(answer([offered("ord_b", 25_000)]));
    const tap = readDispatchOffers("rider", { join: true, want: "ord_b" });
    early(answer([]));
    const read = await tap;
    expect(readShowsLiveOffer(read, "rider", "ord_b")).toBe(true);
    expect(list).toHaveBeenCalledTimes(2);
  });

  it("an answer to a read that left before the rider answered cannot put the offer back", async () => {
    let late!: (value: unknown) => void;
    list.mockReturnValueOnce(new Promise((resolve) => { late = resolve; }));
    const before = readDispatchOffers("rider");
    // The rider declines: the offer is answered and the cache dropped.
    const offer = offered("ord_a", 20_000);
    noteOfferAnswered(offer);
    forgetOfferRead();
    late(answer([offer]));
    // Whoever was waiting on it sees it without the answered offer…
    expect((await before).offers).toEqual([]);
    // …and the cache was not refilled: a named join makes a new read.
    list.mockResolvedValueOnce(answer([]));
    await readDispatchOffers("rider", { join: true, want: "ord_a" });
    expect(list).toHaveBeenCalledTimes(2);
  });

  it("gives way to a newer empty answer, another account, and time", async () => {
    list.mockResolvedValueOnce(answer([offered("ord_a", 25_000)]));
    await readDispatchOffers("rider");
    jest.advanceTimersByTime(1);
    // A newer, empty answer: the offer has gone.
    await readDispatchOffers("rider");
    let calls = list.mock.calls.length;
    await readDispatchOffers("rider", { join: true, want: "ord_a" });
    expect(list.mock.calls.length).toBe(calls + 1);

    list.mockResolvedValueOnce(answer([offered("ord_a", 25_000)]));
    await readDispatchOffers("rider");
    calls = list.mock.calls.length;
    await readDispatchOffers("someone-else", { join: true, want: "ord_a" });
    expect(list.mock.calls.length).toBe(calls + 1);

    list.mockResolvedValueOnce(answer([offered("ord_a", 60_000)]));
    await readDispatchOffers("rider");
    jest.advanceTimersByTime(REUSE_MS + 1);
    calls = list.mock.calls.length;
    await readDispatchOffers("rider", { join: true, want: "ord_a" });
    expect(list.mock.calls.length).toBe(calls + 1);
  });
});

describe("the first-read hold (review of gridgo-rider#250)", () => {
  beforeEach(() => resetLiveOfferForTests());

  it("is ended only by a read that left after the launch or resume, for the same rider", async () => {
    let early!: (value: unknown) => void;
    list.mockReturnValueOnce(new Promise((resolve) => { early = resolve; }));
    const before = readDispatchOffers("rider");
    beginOfferCheck("rider");
    early({ offers: [], serverTime: null });
    await before;
    expect(useLiveOffer.getState().checking).toBe(true);

    await readDispatchOffers("someone-else");
    expect(useLiveOffer.getState().checking).toBe(true);

    await readDispatchOffers("rider");
    expect(useLiveOffer.getState().checking).toBe(false);
  });
});
