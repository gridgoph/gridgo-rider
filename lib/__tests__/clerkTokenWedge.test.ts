import { listDispatchOffers, setToken, setTokenProvider } from "@/lib/api";
import {
  CLERK_REMINT_ABANDON_MS,
  CLERK_REMINT_MAX_UNANSWERED,
  CLERK_TOKEN_STALL_MS,
  clerkTokenProvider,
  type ClerkGetToken,
} from "@/lib/clerkToken";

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

/** Every token request hangs until rejected: a dead connection to Clerk's host. */
function deadClerk() {
  const hung: ((reason: Error) => void)[] = [];
  const state = { dead: true, hung };
  const getToken = setUp(() =>
    state.dead ? new Promise<string>((_, reject) => hung.push(reject)) : Promise.resolve("jwt"),
  );
  return { state, getToken };
}

// Ported from gridgo-client#624.
it("many stalled reads leave at most one re-mint and one replacement unanswered, then recover once they settle", async () => {
  // Clerk's request has no abort, so each one the provider starts holds a slot
  // in Android's per-host queue (five) until that connection fails.
  const { state, getToken } = deadClerk();

  // Ten reads and Try agains, 5 s apart, every one stalled; all of it well
  // inside CLERK_REMINT_ABANDON_MS, so only a settled re-mint frees the cap.
  const reads = [];
  for (let tap = 0; tap < 10; tap++) {
    reads.push(outcome(listDispatchOffers()));
    await jest.advanceTimersByTimeAsync(5_000);
  }
  await jest.advanceTimersByTimeAsync(20_000);
  for (const read of reads) {
    expect(await read).toEqual({ error: expect.objectContaining({ message: expect.stringMatching(/did not answer in time/) }) });
  }
  // The cached read's own mint, plus the provider's capped re-mints.
  expect(CLERK_REMINT_MAX_UNANSWERED).toBe(2);
  expect(getToken.mints()).toBe(1 + CLERK_REMINT_MAX_UNANSWERED);

  // The connection fails (Android's ping) and the re-mints end. A cached
  // token request is still pending, so the next read stalls again and must
  // start a new re-mint, which only a released cap allows.
  for (const reject of state.hung.slice(1)) reject(new Error("connection failed"));
  await jest.advanceTimersByTimeAsync(0);
  void getToken();
  state.dead = false;
  const before = getToken.mints();
  const after = outcome(listDispatchOffers());
  await jest.advanceTimersByTimeAsync(CLERK_TOKEN_STALL_MS);
  expect(await after).toEqual({ value: OFFERS });
  expect(getToken.mints()).toBe(before + 1);
});

it("a re-mint unanswered for two minutes no longer holds the cap", async () => {
  const { getToken } = deadClerk();
  // Re-mints at 5 s and 35 s fill the cap; the read at 60 s starts none.
  for (let tap = 0; tap < 3; tap++) {
    const read = outcome(listDispatchOffers());
    await jest.advanceTimersByTimeAsync(30_000);
    await read;
  }
  expect(getToken.mints()).toBe(1 + CLERK_REMINT_MAX_UNANSWERED);

  // Past CLERK_REMINT_ABANDON_MS from the first re-mint, a stall may mint again.
  await jest.advanceTimersByTimeAsync(CLERK_REMINT_ABANDON_MS - 90_000 + 5_000);
  const read = outcome(listDispatchOffers());
  await jest.advanceTimersByTimeAsync(20_000);
  await read;
  expect(getToken.mints()).toBe(2 + CLERK_REMINT_MAX_UNANSWERED);
});
