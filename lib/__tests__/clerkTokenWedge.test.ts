import { listDispatchOffers, setToken, setTokenProvider } from "@/lib/api";
import { CLERK_TOKEN_STALL_MS, clerkTokenProvider, type ClerkGetToken } from "@/lib/clerkToken";

/**
 * Ported from gridgo-client#572. The shop app on production (8 Dec, about
 * 05:06Z) showed "Cannot reach GRIDGO" until restarted while the phone's
 * network worked: the same shape. The rider's `request()` also waits on
 * Clerk's cached `getToken()` inside its 20 s deadline and mints with
 * `skipCache` only after a 401, which a request that never leaves the phone
 * never gets.
 *
 * Clerk's session token cache as @clerk/clerk-js 6.29 (`clerk.native.js`)
 * runs it: a mint is cached as its *pending* promise, a cached read awaits
 * that promise, only a rejection evicts it, and `skipCache` mints again and
 * replaces the entry. Clerk's token request carries no timeout, and on
 * Android React Native's OkHttp client has none either, so one request that
 * never answers stays in the cache until the app restarts.
 */
function clerkLikeGetToken(fapi: () => Promise<string>): ClerkGetToken & { mints: () => number } {
  let entry: Promise<string> | null = null;
  let mints = 0;
  const getToken = (async (options?: { skipCache?: boolean }) => {
    if (!options?.skipCache && entry) return entry;
    mints += 1;
    const mint = fapi();
    entry = mint;
    mint.catch(() => {
      if (entry === mint) entry = null;
    });
    return mint;
  }) as ClerkGetToken & { mints: () => number };
  getToken.mints = () => mints;
  return getToken;
}

const OFFERS = { offers: [], serverTime: null };
const answer = (body: unknown) => ({ ok: true, status: 200, headers: { get: () => null }, text: async () => JSON.stringify(body) }) as unknown as Response;

afterEach(() => {
  jest.useRealTimers();
  setTokenProvider(null);
});

function setUp(fapi: () => Promise<string>) {
  jest.useFakeTimers();
  setToken(null);
  const getToken = clerkLikeGetToken(fapi);
  setTokenProvider(clerkTokenProvider(getToken));
  global.fetch = jest.fn(async () => answer({ offers: [] })) as typeof fetch;
  return getToken;
}

/** The read's outcome without letting a rejection go unhandled while timers run. */
const outcome = (read: Promise<unknown>) => read.then((value) => ({ value }), (error: unknown) => ({ error }));

it("a Clerk token request that never answers does not cost the rider GRIDGO until restart", async () => {
  // The first token request is lost on the wire; every later one answers.
  let calls = 0;
  const getToken = setUp(() => (++calls === 1 ? new Promise<string>(() => {}) : Promise.resolve("jwt")));

  // The read that meets the lost token request still reaches GRIDGO, after
  // CLERK_TOKEN_STALL_MS rather than failing at its 20 s deadline.
  const first = outcome(listDispatchOffers());
  await jest.advanceTimersByTimeAsync(CLERK_TOKEN_STALL_MS);
  expect(await first).toEqual({ value: OFFERS });

  // Every later read reaches GRIDGO at once on the token that answered.
  const again = outcome(listDispatchOffers());
  await jest.advanceTimersByTimeAsync(0);
  expect(await again).toEqual({ value: OFFERS });
  expect(global.fetch).toHaveBeenCalledTimes(2);
  expect(getToken.mints()).toBe(2);
});

it("Try again mints again when the replacement token request is lost too", async () => {
  let calls = 0;
  const getToken = setUp(() => (++calls <= 2 ? new Promise<string>(() => {}) : Promise.resolve("jwt")));

  const first = outcome(listDispatchOffers());
  await jest.advanceTimersByTimeAsync(20_000);
  // The read that meets both lost token requests fails at its deadline, as before.
  expect(await first).toEqual({ error: expect.objectContaining({ message: expect.stringMatching(/did not answer in time/) }) });

  const again = outcome(listDispatchOffers());
  await jest.advanceTimersByTimeAsync(CLERK_TOKEN_STALL_MS);
  expect(await again).toEqual({ value: OFFERS });
  expect(getToken.mints()).toBe(3);
});

it("reads that stall together share one replacement token request", async () => {
  let calls = 0;
  const getToken = setUp(() => (++calls === 1 ? new Promise<string>(() => {}) : Promise.resolve("jwt")));

  const reads = [listDispatchOffers(), listDispatchOffers(), listDispatchOffers()].map(outcome);
  await jest.advanceTimersByTimeAsync(CLERK_TOKEN_STALL_MS);
  expect(await Promise.all(reads)).toEqual([{ value: OFFERS }, { value: OFFERS }, { value: OFFERS }]);
  expect(getToken.mints()).toBe(2);
});

it("leaves the working path as it was: a cached token, no mint, no wait", async () => {
  const getToken = setUp(() => Promise.resolve("jwt"));
  await expect(getToken()).resolves.toBe("jwt");
  expect(getToken.mints()).toBe(1);

  const read = outcome(listDispatchOffers());
  await jest.advanceTimersByTimeAsync(0);
  expect(await read).toEqual({ value: OFFERS });
  expect(getToken.mints()).toBe(1);
  expect(global.fetch).toHaveBeenCalledTimes(1);
  expect(jest.getTimerCount()).toBe(0);
});

it.each([
  [8_000, 13_000],
  [16_000, 21_000],
])("a slow but working token request (%i ms) is not churned: two token requests, no timeouts", async (tokenMs, settledAt) => {
  const getToken = setUp(() => new Promise<string>((resolve) => setTimeout(() => resolve("jwt"), tokenMs)));
  const start = Date.now();
  const reads: { startedAt: number; result: Promise<{ value?: unknown; error?: unknown; at: number }> }[] = [];
  for (let at = 0; at < 40_000; at += 2_000) {
    const startedAt = Date.now() - start;
    reads.push({
      startedAt,
      result: listDispatchOffers().then(
        (value) => ({ value, at: Date.now() - start }),
        (error: unknown) => ({ error, at: Date.now() - start }),
      ),
    });
    await jest.advanceTimersByTimeAsync(2_000);
  }
  await jest.advanceTimersByTimeAsync(20_000);

  const results = await Promise.all(reads.map(async (read) => ({ startedAt: read.startedAt, ...(await read.result) })));
  expect(results.filter((read) => "error" in read)).toEqual([]);
  expect(getToken.mints()).toBe(2);
  // Once the re-mint has answered, every read is instant.
  for (const read of results.filter((read) => read.startedAt >= settledAt)) expect(read.at).toBe(read.startedAt);
});
