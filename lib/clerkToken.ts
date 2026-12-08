/** Clerk's `getToken`, as `useAuth()` hands it over. */
export type ClerkGetToken = (options?: { skipCache?: boolean }) => Promise<string | null>;

/**
 * How long a cached token read may take before it is treated as stuck. A
 * cached read normally answers at once; it waits only on a mint in flight,
 * which takes about a second.
 */
export const CLERK_TOKEN_STALL_MS = 5_000;

/**
 * A re-mint older than this is no use to any read (each read gives up at its
 * 20 s deadline, `API_REQUEST_MS`), so only then may a stall replace one that
 * has not answered.
 */
export const CLERK_REMINT_GIVE_UP_MS = 20_000;

const STALLED = Symbol("stalled");

/**
 * The bearer `lib/api.ts` asks for. `skipCache` is the post-401 retry.
 *
 * Clerk caches a mint as its pending promise, with no timeout, and evicts it
 * only if it rejects; on Android nothing below it times out either. So one
 * token request lost on the wire made every later cached read wait on it, and
 * every GRIDGO request failed at its deadline until the app restarted — fixed
 * for the client in gridgo-client#572, the same code path here. A cached read
 * that has not answered within `stallMs` also mints again: Clerk replaces the
 * stuck entry with the new request, so later reads follow it, and the read
 * takes whichever of the two answers first — a slow token that would arrive
 * at 8 s is not held to the new one. Stalled reads share one mint. A mint
 * still unanswered is not replaced until it is older than a request's
 * deadline, so a slow but working token request is never churned into one
 * that never settles; once a re-mint has answered, the next stall may mint
 * again after `stallMs`.
 */
export function clerkTokenProvider(
  getToken: ClerkGetToken,
  stallMs: number = CLERK_TOKEN_STALL_MS,
  giveUpMs: number = CLERK_REMINT_GIVE_UP_MS,
): (options?: { skipCache?: boolean }) => Promise<string | null> {
  let remint: { at: number; answered: boolean; token: Promise<string | null> } | null = null;
  const unstick = () => {
    const age = remint ? Date.now() - remint.at : Infinity;
    if (!remint || age >= (remint.answered ? stallMs : giveUpMs)) {
      const next = { at: Date.now(), answered: false, token: getToken({ skipCache: true }) };
      const settle = () => {
        next.answered = true;
      };
      void next.token.then(settle, settle);
      remint = next;
    }
    return remint.token;
  };
  return async (options) => {
    if (options?.skipCache) return getToken({ skipCache: true });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stalled = new Promise<typeof STALLED>((resolve) => {
      timer = setTimeout(() => resolve(STALLED), stallMs);
    });
    const read = getToken();
    const cached = await Promise.race([read, stalled]);
    clearTimeout(timer);
    if (cached !== STALLED) return cached;
    const minted = unstick();
    return Promise.race([read.then((token) => token ?? minted), minted]);
  };
}
