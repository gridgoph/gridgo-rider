import { sessionWaitHold } from "@/lib/sessionWait";
import { cancelDeviceRegistrations, serializeDeviceMutation, usePush } from "@/store/push";
import { useActiveTrip } from "@/store/activeTrip";
import { useNotifications } from "@/store/notifications";
import { usePlayOptIn } from "@/store/playOptIn";
import { forgetAppleRevocation } from "@/store/accountDeletion";
import { invalidate, setLiveOwner } from "@/lib/live";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";

import { ApiError, type User, type RiderEnrollment } from "@/lib/api";
import * as api from "@/lib/api";
import { SESSION_READ_TIMEOUT_MS } from "@/lib/launchGate";
import {
  isLegalRefusal,
  isLegalVersionChanged,
  LEGAL_VERSION_CHANGED,
  SIGNUP_CONSENT_REFUSED,
} from "@/lib/legal";
import { CLERK_JOIN_TIMEOUT_MS } from "@/lib/authGate";
import {
  parseStoredSession,
  serialiseSession,
  withoutPreview,
  SESSION_STORAGE_KEY,
  type StoredSession,
} from "@/lib/sessionStorage";

/** Survives the Android process death between Google's browser and return. */
const GOOGLE_JOIN_KEY = "gridgo.rider.google-join.v1";

function persistGoogleJoin(on: boolean): void {
  const write = on
    ? AsyncStorage.setItem(GOOGLE_JOIN_KEY, "1")
    : AsyncStorage.removeItem(GOOGLE_JOIN_KEY);
  void write.catch(() => undefined);
}

/** Hung /auth/logout must not keep the rider on Account. */
export const LOGOUT_API_TIMEOUT_MS = 2500;
/** Hung Clerk sign-out must not keep the rider on Account. */
export const LOGOUT_CLERK_TIMEOUT_MS = 4000;

/** Expected role for this binary — mismatched login is rejected. */
export const APP_ROLE = "rider" as const;

/** Whether a stored user is a signed-in session. Used by push and the auth gate. */
export function isSignedIn(user: User | null | undefined): boolean {
  return user != null;
}

/** Outcome of a password login against the domain API. */
export type PasswordLoginResult = "signed_in" | "invalid_credentials" | "failed";

/**
 * What happened when a live Clerk identity was offered to the domain API.
 *
 * `unassigned` is the case that matters: Clerk knows who this is, GRIDGO does
 * not know them as a rider yet. That is the normal state of someone who has
 * just verified their email and has not filed their application, so it is not
 * a failure and must not end the Clerk session — the application is filed
 * against exactly that session.
 */
export type ClerkAdoption = "adopted" | "unassigned" | "rejected";

/** Map login failures to rider-facing copy (network vs bad credentials). */
export function loginErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) {
      return "Wrong email or password.";
    }
    return api.apiErrorMessage(error, "Sign in did not go through. Try again.");
  }
  // fetch() network failures (offline host, wrong base URL, CORS on web, etc.)
  const base = api.getApiBase();
  return `Cannot reach GRIDGO at ${base}. Check the phone's connection, then try again.`;
}

/** Map signup failures to rider-facing copy. */
export function signupErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    return api.apiErrorMessage(
      error,
      "The application did not go through. Check your details and try again.",
    );
  }
  if (error instanceof Error && error.message && !api.isInternalCode(error.message)) {
    return error.message;
  }
  const base = api.getApiBase();
  return `Cannot reach GRIDGO at ${base}. Check the phone's connection, then try again.`;
}

type SessionState = {
  user: User | null;
  /** Which identity system owns the active bearer during the migration. */
  authSource: "legacy" | "clerk" | null;
  /**
   * Whether the stored session has been read back from the phone yet.
   * The auth gate waits for this — see `canGateNavigate`.
   */
  hydrated: boolean;
  loading: boolean;
  error: string | null;
  /** A Clerk callback failure that must be surfaced by the login screen. */
  showErrorOnLogin: boolean;
  /**
   * Clerk has authenticated someone GRIDGO holds no rider record for. They are
   * signed in and can only do one thing: apply. The gate routes them there.
   */
  needsApplication: boolean;
  sessionWait: "in" | "out" | null;
  beginSessionWait: (tone: "in" | "out") => void;
  clearSessionWait: () => void;
  login: (email: string, password: string) => Promise<PasswordLoginResult>;
  /**
   * File a rider application against a live Clerk session. The caller owns
   * creating that session and installing the token provider first.
   */
  enrollRider: (
    request: RiderEnrollment,
    idempotencyKey: string,
  ) => Promise<boolean>;
  logout: () => Promise<void>;
  /** Re-read the account so an approval decision lands without signing out. */
  refreshUser: () => Promise<void>;
  /** Read the persisted session at launch. Safe to call more than once. */
  hydrate: () => Promise<void>;
  /**
   * Wipe local session without calling the API.
   * Used when a 401 proves the bearer is already dead, and by tests.
   */
  clearSession: () => void;
  /** Adopt the API projection after Clerk has authenticated a rider. */
  adoptClerkSession: () => Promise<ClerkAdoption>;
  /** Supersede an older demo session as soon as Clerk reports a session. */
  beginClerkSession: () => void;
  /** Show an auth-door error without creating a local session. */
  rejectClerkSession: (message: string) => void;
  clearError: () => void;
  /** Leave the apply hold and let the rider reach Sign in. */
  leaveApplication: () => void;
};

/**
 * Set once the rider's session has been decided some other way — a login, a
 * sign-out, or a 401. A storage read that lands after that must not resurrect
 * the record it happened to capture before the change.
 */
let sessionDecisionVersion = 0;
let identityRequest = 0;
let clerkOwnsSession = false;
let clerkSignOut: (() => Promise<unknown>) | null = null;
/**
 * After an explicit sign-out, the Clerk session can still be alive for a
 * moment. Re-adopting it then reading `/auth/me` as 401 used to mean "this
 * person has never applied" and pin the rider on Sign up.
 */
let clerkAdoptionBlocked = false;

/** True while a sign-out is still killing the Clerk session. */
export function isClerkAdoptionBlocked(): boolean {
  return clerkAdoptionBlocked;
}

/** Clerk is gone; a later sign-in may be adopted again. */
export function releaseClerkAdoptionBlock(): void {
  clerkAdoptionBlocked = false;
}

/** Bind Clerk sign-out without importing a React hook into the Zustand store. */
export function bindClerkSignOut(signOut: (() => Promise<unknown>) | null): () => void {
  clerkSignOut = signOut;
  return () => {
    if (clerkSignOut === signOut) clerkSignOut = null;
  };
}

/** Read the stored session back, treating anything unreadable as no session. */
function readStoredSession(): Promise<StoredSession | null> {
  return AsyncStorage.getItem(SESSION_STORAGE_KEY)
    .then(parseStoredSession)
    .catch(() => null);
}

/** Resolve with `work`, or with "timeout" if it has not answered within `ms`. */
function raceDeadline<T>(work: Promise<T>, ms: number): Promise<T | "timeout"> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve("timeout"), ms);
    void work.then((value) => {
      clearTimeout(timer);
      resolve(value);
    });
  });
}

/** Persist or clear the stored session; never blocks the caller. */
function persist(session: { token: string; user: User } | null): void {
  const write = session
    ? AsyncStorage.setItem(SESSION_STORAGE_KEY, serialiseSession(session))
    : AsyncStorage.removeItem(SESSION_STORAGE_KEY);
  void write.catch(() => {
    // The session still works for this launch if the write fails.
  });
}

export const useSession = create<SessionState>((set, get) => ({
  user: null,
  authSource: null,
  hydrated: false,
  loading: false,
  error: null,
  showErrorOnLogin: false,
  needsApplication: false,
  sessionWait: null,
  beginSessionWait: (tone) => {
    if (tone === "in" && (clerkAdoptionBlocked || (clerkOwnsSession && !get().loading))) {
      if (get().sessionWait !== "out") get().clearSessionWait();
      return;
    }
    persistGoogleJoin(tone === "in");
    set({ sessionWait: tone });
  },
  clearSessionWait: () => {
    persistGoogleJoin(false);
    set({ sessionWait: null });
  },
  clearError: () => set({ error: null, showErrorOnLogin: false }),
  clearSession: () => {
    sessionDecisionVersion += 1;
    clerkOwnsSession = false;
    api.setToken(null);
    api.setTokenProvider(null);
    persist(null);
    const wasClerk = get().authSource === "clerk";
    set({
      user: null,
      authSource: null,
      error: null,
      showErrorOnLogin: false,
      needsApplication: false,
      loading: false,
      sessionWait: null,
    });
    if (wasClerk) void clerkSignOut?.().catch(() => {});
  },
  /**
   * Drop the apply hold so the rider can sign in as someone else.
   * The gate otherwise sends every unsigned route back to Sign up.
   */
  leaveApplication: () => {
    sessionDecisionVersion += 1;
    clerkAdoptionBlocked = true;
    clerkOwnsSession = false;
    api.setToken(null);
    api.setTokenProvider(null);
    persist(null);
    set({
      user: null,
      authSource: null,
      error: null,
      showErrorOnLogin: false,
      needsApplication: false,
      loading: false,
    });
  },
  rejectClerkSession: (message) => {
    sessionDecisionVersion += 1;
    clerkAdoptionBlocked = true;
    const identity = clerkSignOut;
    clerkOwnsSession = true;
    api.setToken(null);
    api.setTokenProvider(null);
    persist(null);
    set({
      user: null,
      authSource: null,
      loading: false,
      error: message,
      showErrorOnLogin: true,
      needsApplication: false,
      sessionWait: null,
    });
    persistGoogleJoin(false);
    void identity?.().catch(() => {});
  },
  beginClerkSession: () => {
    sessionDecisionVersion += 1;
    clerkAdoptionBlocked = false;
    clerkOwnsSession = true;
    api.setToken(null);
    api.setTokenProvider(null);
    persist(null);
    persistGoogleJoin(true);
    set({
      user: null,
      authSource: null,
      loading: true,
      error: null,
      showErrorOnLogin: false,
      needsApplication: false,
      sessionWait: "in",
    });
  },
  /*
    Read the stored session back — on a deadline.

    `hydrated` is what the auth gate, `app/index.tsx`, and the root layout all
    wait on, so a read that never answers used to hold the entire app on a
    blank screen. It now gives up after `SESSION_READ_TIMEOUT_MS` and lets the
    rider reach login, which is recoverable in a way that a black rectangle is
    not.

    Giving up on the gate is not giving up on the session: a late answer is
    still adopted, and because the auth gate re-evaluates continuously, a rider
    sitting on login is carried into the tab shell the moment their session
    arrives.
  */
  hydrate: async () => {
    if (get().hydrated) return;
    const decisionAtStart = sessionDecisionVersion;

    const read = readStoredSession();

    /** A stored session is only usable if nothing has decided otherwise since. */
    const usable = (stored: StoredSession | null) =>
      stored &&
      decisionAtStart === sessionDecisionVersion &&
      !clerkOwnsSession &&
      !get().user
        ? stored
        : null;

    const joining = AsyncStorage.getItem(GOOGLE_JOIN_KEY)
      .then((value) => value === "1")
      .catch(() => false);

    const outcome = await raceDeadline(read, SESSION_READ_TIMEOUT_MS);
    const googleJoin = await joining.catch(() => false);
    const sessionWait =
      googleJoin && decisionAtStart === sessionDecisionVersion &&
      !clerkOwnsSession && !get().user && get().sessionWait !== "out"
        ? "in"
        : get().sessionWait;

    if (outcome === "timeout") {
      if (__DEV__) {
        console.warn(
          `[GRIDGO launch] the stored session did not read back within ` +
            `${SESSION_READ_TIMEOUT_MS}ms. Continuing as signed out rather than ` +
            "holding the app on a blank screen.",
        );
      }
      // Stopped waiting, still listening: the gate opens now, and the auth gate
      // carries the rider off login if this ever answers.
      void read.then((stored) => {
        const session = usable(stored);
        if (!session) return;
        api.setToken(session.token);
        set({ user: session.user, authSource: "legacy" });
      });
      set({ hydrated: true, sessionWait });
      return;
    }

    const session = usable(outcome);
    if (session) api.setToken(session.token);
    // One commit, so a signed-in rider never renders a frame as signed out.
    set(
      session
        ? { user: session.user, authSource: "legacy", hydrated: true, sessionWait: null }
        : { hydrated: true, sessionWait },
    );
  },
  login: async (email, password) => {
    sessionDecisionVersion += 1;
    clerkAdoptionBlocked = false;
    clerkOwnsSession = false;
    api.setTokenProvider(null);
    set({ loading: true, error: null, showErrorOnLogin: false });
    try {
      const login = await api.login(email, password);
      const token = login.token;
      const user = withoutPreview(login.user);
      if (user.role !== APP_ROLE) {
        await api.logout();
        set({
          user: null,
          loading: false,
          error: `This is a ${roleLabel(user.role)} account. Open the GRIDGO ${roleLabel(user.role)} app to sign in.`,
        });
        return "failed";
      }
      persist({ token, user });
      persistGoogleJoin(false);
      set({ user, authSource: "legacy", loading: false, sessionWait: null });
      return "signed_in";
    } catch (e) {
      const invalid = e instanceof ApiError && e.status === 401;
      set({
        loading: false,
        error: loginErrorMessage(e),
      });
      return invalid ? "invalid_credentials" : "failed";
    }
  },
  enrollRider: async (request, idempotencyKey) => {
    sessionDecisionVersion += 1;
    const decisionAtStart = sessionDecisionVersion;
    // Clerk already owns this session; the screen installed its token provider
    // before calling, so nothing here may clear it or persist a local bearer.
    clerkOwnsSession = true;
    api.setToken(null);
    persist(null);
    set({ loading: true, error: null, showErrorOnLogin: false });
    try {
      const user = await api.enrollRider(request, idempotencyKey);
      if (decisionAtStart !== sessionDecisionVersion) return false;
      if (user.role !== APP_ROLE) {
        set({
          user: null,
          authSource: null,
          loading: false,
          error: `This is a ${roleLabel(user.role)} account. Open the GRIDGO ${roleLabel(user.role)} app to sign in.`,
          showErrorOnLogin: true,
        });
        return false;
      }
      set({ user, authSource: "clerk", loading: false, needsApplication: false, sessionWait: null });
      return true;
    } catch (e) {
      if (decisionAtStart !== sessionDecisionVersion) return false;
      /*
        "You already applied" is not a refusal, it is the answer the rider
        wanted. It happens whenever the application landed but the reply did
        not — a dropped response, a retry, a second tap — and reporting it as a
        failure would leave a rider who has finished staring at the form that
        no longer has anything to send. So re-read the account instead: if
        GRIDGO now knows this rider, let them in.
      */
      if (api.apiErrorCode(e) === "application_already_exists") {
        const adoption = await get().adoptClerkSession();
        if (adoption === "adopted") return true;
      }
      set({
        loading: false,
        error: isLegalRefusal(e)
          ? isLegalVersionChanged(e)
            ? LEGAL_VERSION_CHANGED
            : SIGNUP_CONSENT_REFUSED
          : signupErrorMessage(e),
      });
      return false;
    }
  },
  adoptClerkSession: async () => {
    if (clerkAdoptionBlocked) {
      set({ loading: false, needsApplication: false });
      return "rejected";
    }
    sessionDecisionVersion += 1;
    const decisionAtStart = sessionDecisionVersion;
    clerkOwnsSession = true;
    api.setToken(null);
    persist(null);
    set({ loading: true, error: null, showErrorOnLogin: false, needsApplication: false });
    const timer = setTimeout(() => {
      if (decisionAtStart !== sessionDecisionVersion) return;
      get().rejectClerkSession(
        `Cannot reach GRIDGO at ${api.getApiBase()}. Check the phone's connection, then try again.`,
      );
    }, CLERK_JOIN_TIMEOUT_MS);
    try {
      // Probed, not spent: a 401 here is an answer about the account, not proof
      // that the bearer is dead, so it must not trip the session-wiping handler.
      const user = await api.me({ ignoreUnauthorized: true });
      // A sign-out or an enrollment may have moved the session on while this
      // was in flight; that decision wins over an older answer.
      if (decisionAtStart !== sessionDecisionVersion) {
        if (get().user) return "adopted";
        if (clerkAdoptionBlocked) return "rejected";
        set({ loading: false });
        return "unassigned";
      }
      if (user.role !== APP_ROLE) {
        set({
          user: null,
          authSource: null,
          loading: false,
          error: `This is a ${roleLabel(user.role)} account. Open the GRIDGO ${roleLabel(user.role)} app to sign in.`,
          showErrorOnLogin: true,
          sessionWait: null,
        });
        return "rejected";
      }
      persistGoogleJoin(false);
      set({ user, authSource: "clerk", loading: false, needsApplication: false, sessionWait: null });
      return "adopted";
    } catch (error) {
      /*
        GRIDGO does not know this identity as a rider yet.

        This is the state every new rider passes through: Clerk has just
        created the account and verified the email, and the application that
        creates the rider record is the very next step. Treating it as a failed
        sign-in used to end the Clerk session the application needed, drop the
        rider back to the sign-in screen, and blame their password for it.

        So it is reported as its own outcome and the Clerk session is left
        standing. The apply screen files against it; a rider who arrived here by
        signing in is routed to that screen instead of a dead end.
      */
      /*
        The application can land while this probe is still in flight — the
        rider files it from the same Clerk session, seconds after the code.
        `enrollRider` moves the decision on, and a "GRIDGO has never heard of
        you" answer that arrives after that is stale: acting on it would erase
        the rider record that had just been created.
      */
      if (decisionAtStart !== sessionDecisionVersion) {
        if (get().user) return "adopted";
        if (clerkAdoptionBlocked) return "rejected";
        set({ loading: false });
        return "unassigned";
      }
      if (clerkAdoptionBlocked) {
        set({ loading: false, needsApplication: false });
        return "rejected";
      }
      const unassigned =
        error instanceof ApiError && (error.status === 401 || error.status === 403 || error.status === 404);
      if (unassigned) {
        set({
          user: null,
          authSource: null,
          loading: false,
          error: null,
          showErrorOnLogin: false,
          needsApplication: true,
          sessionWait: null,
        });
        return "unassigned";
      }
      set({
        user: null,
        authSource: null,
        loading: false,
        error: loginErrorMessage(error),
        showErrorOnLogin: true,
        sessionWait: null,
      });
      return "rejected";
    } finally {
      clearTimeout(timer);
    }
  },
  refreshUser: async () => {
    const owner = get().user;
    if (!owner) return;
    const session = sessionDecisionVersion;
    const request = ++identityRequest;
    const current = () => session === sessionDecisionVersion &&
      request === identityRequest && owner.id === get().user?.id;
    try {
      const user = await api.me();
      if (!current()) return;
      if (!user || user.id !== owner.id) {
        set({ user: withoutPreview(owner) });
        return;
      }
      if (user.role !== APP_ROLE) {
        get().rejectClerkSession("This account no longer has rider access. Sign in with a rider account.");
      } else set({ user });
    } catch (error) {
      if (!current()) return;
      if (owner.designPreview) set({ user: withoutPreview(owner) });
      if (error instanceof api.ApiError && error.status === 403) get().rejectClerkSession("This account no longer has rider access.");
      // A 401 already clears the session through the unauthorized handler;
      // anything else is a bad moment on the network, not a decision.
    }
  },
  logout: async () => {
    sessionDecisionVersion += 1;
    clerkAdoptionBlocked = true;
    const startedAt = Date.now();
    set({ sessionWait: "out" });
    // Leave the signed-in area first. Waiting on `/auth/logout` or Clerk used
    // to keep Account up when the API was slow, and a leftover Clerk session
    // could then be adopted as whoever signed in last.
    //
    // The device token rides along with the sign-out rather than being
    // unregistered separately: afterwards the bearer token is dead, so a phone
    // that signed out first could no longer authenticate the unregister and
    // would keep waking up for the previous rider's job offers. The server
    // accepts a sign-out with no token exactly as before, so a phone that never
    // got one is unaffected.
    //
    // Afterwards the phone goes back on the unclaimed list rather than off it
    // entirely: a rider that signs out has not uninstalled GRIDGO, and "there
    // is a new version" still has to reach it.
    const deviceToken = usePush.getState().token;
    const identity = clerkSignOut;
    const logoutBearer = api.captureLogoutBearer();
    cancelDeviceRegistrations();
    const serverLogout = serializeDeviceMutation(() => api.logout(deviceToken, logoutBearer));
    api.setToken(null);
    api.setTokenProvider(null);
    persist(null);
    clerkOwnsSession = false;
    set({
      user: null,
      authSource: null,
      error: null,
      showErrorOnLogin: false,
      needsApplication: false,
      loading: false,
      sessionWait: "out",
    });
    useActiveTrip.getState().clear();
    void usePush.getState().release();
    await Promise.all([
      raceDeadline(serverLogout.catch(() => undefined), LOGOUT_API_TIMEOUT_MS),
      raceDeadline(
        identity
          ? raceDeadline(serverLogout.catch(() => undefined), LOGOUT_API_TIMEOUT_MS)
              .then(() => identity()).catch(() => undefined)
          : Promise.resolve(),
        LOGOUT_CLERK_TIMEOUT_MS,
      ),
    ]);
    await sessionWaitHold(startedAt);
    set({ sessionWait: null });
  },
}));

/** Plain-language name for a platform role. Never show the raw enum. */
export function roleLabel(role: string): string {
  switch (role) {
    case "client":
      return "client";
    case "supplier":
      return "supplier";
    case "rider":
      return "rider";
    case "ops_admin":
      return "Operations";
    case "super_admin":
      return "admin";
    default:
      return "different";
  }
}

/**
 * Wire the API client so any 401 (expired/invalid token) clears the session.
 * Call once from the root layout. The auth gate then replace-navigates to welcome.
 */
export function bindApiUnauthorizedHandler(): () => void {
  return api.setUnauthorizedHandler(() => {
    useSession.getState().clearSession();
  });
}

useSession.subscribe((state, previous) => {
  const next = state.user?.id ?? null;
  const status = state.user?.verificationStatus;
  const uncertain = !state.hydrated || state.loading || state.sessionWait !== null;
  const wasUncertain = !previous.hydrated || previous.loading || previous.sessionWait !== null;
  const readinessChanged = uncertain !== wasUncertain || state.authSource !== previous.authSource;
  // Revoke both on entering and leaving uncertainty: a read begun during
  // adoption must not authorize a restart after the same rider returns.
  if (readinessChanged) useActiveTrip.getState().invalidateReconciliation();
  if (next === (previous.user?.id ?? null) && status === previous.user?.verificationStatus) {
    if (readinessChanged && !uncertain && next) invalidate("orders");
    return;
  }
  if (next !== (previous.user?.id ?? null)) {
    cancelDeviceRegistrations();
    forgetAppleRevocation();
    // The Play opt-in answer is one account's; the next is asked afresh.
    usePlayOptIn.getState().reset();
  }
  setLiveOwner(next ? `${next}:${status ?? "approved"}` : null);
  useNotifications.getState().bindOwner(next);
  useActiveTrip.getState().clear();
});
