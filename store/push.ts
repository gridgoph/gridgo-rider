import { Platform } from "react-native";
import { create } from "zustand";

import * as api from "@/lib/api";
import { installChannel } from "@/lib/buildDistribution";
import { loadExpoNotifications } from "@/lib/expoNotifications";
import { getFirebaseMessaging } from "@/lib/firebaseMessaging";
import { openPhoneSettings } from "@/lib/phoneSettings";
import {
  channelAudibility,
  devicePlatform,
  PUSH_CHANNEL,
  PUSH_CHANNEL_ID,
  readPushPermission,
  type ChannelAudibility,
  type PushPermission,
  type PushTokenProvider,
} from "@/lib/push";

const Notifications = loadExpoNotifications();

type PushToken = { token: string; provider: PushTokenProvider };

/**
 * The one place `expo-notifications` is spoken to.
 *
 * Every rule this store applies lives in `lib/push.ts` and is unit-tested
 * without a native runtime; what is here is the plumbing that cannot be — the
 * channel, the permission dialog, the push token, and keeping the server's idea
 * of this phone in step with the phone's.
 *
 * Ported from `gridgo-supplier` unchanged apart from the error mapper, which is
 * this app's (`apiErrorMessage`). Nothing in this file names a rider concept:
 * the app-specific parts of push are the routes in `pushTargetRoute` and where
 * the enable card is drawn.
 *
 * Three things that look like bugs and are not:
 *
 * - Registration happens only once permission is **granted**. A token from a
 *   phone that will not display a notification is a registration the server
 *   would send to and nothing would come of, and it would make sign-out's
 *   unregister asymmetric.
 * - Registration does **not** wait for a session. A rider that installs GRIDGO
 *   and never signs in is still a phone that has to hear "there is a new
 *   version, update your app", so a granted phone registers at launch with no
 *   bearer and the registration is *unclaimed*; signing in claims it. See
 *   `api.registerDeviceUnclaimed` — that route is provisional, so a deployment
 *   without it is a third outcome and not a failure anyone is shown.
 * - Every native call is wrapped. `getDevicePushTokenAsync` **throws** in Expo
 *   Go on Android — Expo removed remote push from Expo Go in SDK 53 — and this
 *   store is constructed at launch there too. A throw must cost push, never the
 *   app.
 */

/**
 * Where push can work at all.
 *
 * Web is deliberately out: the contract accepts a `web` platform, but browser
 * push needs a service worker and a VAPID key that this MVP does not ship, and
 * an enable card that leads nowhere is worse than no card. `lib/push.ts` keeps
 * the `web` value so a later build can turn this on without touching the
 * contract.
 */
export function pushSupported(os: string = Platform.OS): boolean {
  return os === "android" || os === "ios";
}

type PushState = {
  supported: boolean;
  permission: PushPermission;
  /**
   * Whether the installed Android channel makes a sound. Read back after every
   * create, because a rider's own channel settings outlive any re-create.
   */
  channel: ChannelAudibility;
  /** The push token this installation currently holds. */
  token: string | null;
  /**
   * Whether the last registration named the signed-in rider.
   *
   * False after an unclaimed launch registration, and again after sign-out. It
   * is what makes signing in re-register rather than trust a token that is on
   * the server under nobody's name.
   */
  claimed: boolean;
  /** A permission ask or a registration call is in flight. */
  busy: boolean;
  error: string | null;
  /** Read the OS's answer without asking for anything. */
  syncPermission: () => Promise<PushPermission>;
  /**
   * Raise the system dialog, then register. Only ever called from a tap — on
   * `PushEnableCard` or on the explainer sheet that has already said what
   * will arrive.
   */
  /**
   * `onAnswered` runs the moment the OS dialog returns, before the device is
   * registered: a sheet that asked can close then, and registration carries
   * on without holding the screen (review of gridgo-rider#250).
   */
  enable: (options?: { onAnswered?: () => void }) => Promise<boolean>;
  /** Launch, sign-in and token rotation all land here. No dialog is raised. */
  registerIfGranted: (refreshedToken?: PushToken) => Promise<void>;
  /**
   * GRIDGO came back to the front. The rider may have just allowed
   * notifications in the phone's settings (or turned them off), so the
   * permission is read fresh before registering. No dialog is raised.
   */
  resume: () => Promise<void>;
  /** The provider reissued the token while the app was running. */
  adoptToken: (issued: PushToken) => Promise<void>;
  /** The channel's own settings screen: sound, importance, on/off. */
  openChannelSettings: () => Promise<void>;
  /**
   * Sign-out has already unregistered the token with the sign-out call. Forget
   * the claim, then put this phone back on the unclaimed list so GRIDGO can
   * still announce a new version to it.
   */
  release: () => Promise<void>;
};

/**
 * A deployment that has not opened unauthenticated registration yet.
 *
 * `401`/`403` is the answer today — `POST /devices` requires a bearer — and
 * `404`/`405` would be the answer if the route moves. None of them is something
 * a rider did, or can do anything about, so none reaches a screen: the phone
 * simply registers for real the moment somebody signs in.
 */
function isUnclaimedRouteAbsent(error: unknown): boolean {
  return (
    error instanceof api.ApiError &&
    (error.status === 401 || error.status === 403 || error.status === 404 || error.status === 405)
  );
}

/**
 * Create the channel the server's messages name.
 *
 * Android 8+ downgrades or drops a message whose `channel_id` it does not know,
 * and Android 13's permission dialog does not appear until at least one channel
 * exists — so this runs before the first permission read, not before the first
 * notification.
 */
async function ensureChannel(): Promise<ChannelAudibility> {
  if (!Notifications || Platform.OS !== "android") return "unknown";
  const levels = {
    none: Notifications.AndroidImportance.NONE,
    default: Notifications.AndroidImportance.DEFAULT,
  };
  const created = await Notifications.setNotificationChannelAsync(PUSH_CHANNEL_ID, {
    name: PUSH_CHANNEL.name,
    description: PUSH_CHANNEL.description,
    // These are expiring job offers, messages and a rider waiting at a
    // counter: worth a sound and a heads-up banner, which is also what the
    // server's `priority: high` asks for. `sound` is left out on purpose —
    // the module reads an absent key as the phone's default notification
    // sound, while `null` would mean silence.
    importance: Notifications.AndroidImportance.HIGH,
    enableVibrate: true,
  });
  // Android keeps the rider's own choices on an existing channel, so what was
  // asked for above is not necessarily what is installed. Read it back.
  const installed = (await Notifications.getNotificationChannelAsync?.(PUSH_CHANNEL_ID)) ?? created;
  return channelAudibility(installed, levels);
}

/**
 * This installation's token and its issuer, or null if it cannot be had.
 *
 * On Android expo-notifications returns an FCM token. On iOS it returns the
 * raw APNs token, which FCM cannot address,
 * so an iPhone build with Firebase asks Firebase for an FCM token instead
 * (`lib/firebaseMessaging.ios.ts`) and is registered exactly like Android.
 * Without Firebase, iOS registers its native token explicitly as APNs.
 */
async function fetchToken(): Promise<PushToken | null> {
  const notifications = Notifications;
  if (!notifications) return null;
  const firebase = getFirebaseMessaging();
  if (firebase) {
    const token = await firebase.getToken(async () => {
      const { type, data } = await notifications.getDevicePushTokenAsync();
      if (type !== "ios" || typeof data !== "string" || !data) {
        throw new Error("This phone did not return an APNs token.");
      }
      return data;
    });
    return token ? { token, provider: "fcm" } : null;
  }
  const { type, data } = await notifications.getDevicePushTokenAsync();
  return typeof data === "string" && data
    ? { token: data, provider: type === "ios" ? "apns" : "fcm" }
    : null;
}

/**
 * Hear about a token the issuer replaced while the app was running.
 *
 * Firebase's own refresh on an iPhone build with Firebase. Otherwise
 * expo-notifications' listener — and only there, because on such an iPhone
 * that listener reports the APNs token, which is not what the API was given.
 */
export function subscribePushTokenRotation(onToken: (issued: PushToken) => void): () => void {
  const adopt = (token: unknown, provider: PushTokenProvider) => {
    if (typeof token === "string" && token) onToken({ token, provider });
  };
  const firebase = getFirebaseMessaging();
  if (firebase) return firebase.onTokenRefresh((token) => adopt(token, "fcm"));
  if (!Notifications) return () => undefined;
  const subscription = Notifications.addPushTokenListener((token) =>
    adopt(token.data, token.type === "ios" ? "apns" : "fcm"),
  );
  return () => subscription.remove();
}

let registrationQueue: Promise<void> = Promise.resolve();
const registrations = new Set<AbortController>();
// Registration crosses native token/auth calls before POST /devices. A shorter
// deadline than ordinary API requests aborts healthy mobile connections and
// leaves permission granted without a confirmed registration. Keep it bounded
// by the same allowance as the rest of the app; sign-out still cancels it early.
export const DEVICE_REGISTRATION_TIMEOUT_MS = api.API_REQUEST_MS;

export function cancelDeviceRegistrations(): void {
  for (const controller of registrations) controller.abort();
}

/** Claims and authenticated release must reach the server in this order. */
export function serializeDeviceMutation(action: () => Promise<void>): Promise<void> {
  registrationQueue = registrationQueue.catch(() => {}).then(action);
  return registrationQueue;
}

export const usePush = create<PushState>((set, get) => ({
  supported: pushSupported(),
  permission: "unknown",
  channel: "unknown",
  token: null,
  claimed: false,
  busy: false,
  error: null,

  syncPermission: async () => {
    if (!Notifications || !get().supported) return "unknown";
    try {
      const channel = await ensureChannel();
      const permission = readPushPermission(await Notifications.getPermissionsAsync());
      set({ permission, channel });
      return permission;
    } catch {
      // Expo Go on Android, or a build with no Firebase config. Push is simply
      // unavailable; the Alerts list is unaffected and no card is drawn.
      set({ permission: "unknown" });
      return "unknown";
    }
  },

  enable: async ({ onAnswered } = {}) => {
    if (!Notifications || !get().supported || get().busy) return false;
    set({ busy: true, error: null });
    try {
      set({ channel: await ensureChannel() });
      // The dialog. Android 13+ shows it twice at most and then a refusal is
      // permanent, which is why nothing calls this except an explicit tap on a
      // card or sheet that has already said what will arrive.
      const permission = readPushPermission(await Notifications.requestPermissionsAsync());
      set({ permission });
      onAnswered?.();
      if (permission !== "granted") {
        set({ busy: false });
        return false;
      }
    } catch (e) {
      set({ busy: false, error: Platform.OS === "ios" ? null : errorText(e) });
      return false;
    }
    set({ busy: false });
    await get().registerIfGranted();
    return get().permission === "granted";
  },

  registerIfGranted: (refreshedToken) => {
    const controller = new AbortController();
    const isCurrent = () => !controller.signal.aborted;
    let startedRegistration = false;
    registrations.add(controller);
    const run = async () => {
      if (!isCurrent()) return;
      const state = get();
      if (!Notifications || !state.supported) return;
      const platform = devicePlatform();
      if (!platform) return;
      const permission = state.permission === "unknown" ? await get().syncPermission() : state.permission;
      if (!isCurrent() || permission !== "granted") return;
      startedRegistration = true;
      // Keep a previous iOS failure visible until the new attempt finishes.
      if (platform === "ios") set({ busy: true });
      const signedIn = await api.sessionBearerPresent();
      if (!isCurrent()) return;
      if (platform !== "ios") set({ busy: true, error: null });
      try {
        const issued = refreshedToken ?? await fetchToken();
        if (!isCurrent()) return;
        if (!issued) {
          set({ busy: false, error: "This phone did not return a notification token." });
          return;
        }
        const { token, provider } = issued;
        if (signedIn) set({ token });
        const channel = installChannel();
        if (signedIn) await api.registerDevice(token, platform, provider, channel, controller.signal);
        else await api.registerDeviceUnclaimed(token, platform, provider, channel, controller.signal);
        if (isCurrent()) set({ token, claimed: signedIn, busy: false, error: null });
      } catch (e) {
        if (!isCurrent()) return;
        set({ busy: false, error: !signedIn && isUnclaimedRouteAbsent(e) ? null : errorText(e) });
      }
    };
    return serializeDeviceMutation(async () => {
      if (!isCurrent()) {
        registrations.delete(controller);
        return;
      }
      let finish: () => void = () => {};
      const cancelled = new Promise<void>((resolve) => { finish = resolve; });
      controller.signal.addEventListener("abort", finish, { once: true });
      const timer = setTimeout(() => {
        if (!isCurrent()) return;
        if (Platform.OS !== "ios" || startedRegistration) {
          set({ error: errorText(null) });
        }
        controller.abort();
      }, DEVICE_REGISTRATION_TIMEOUT_MS);
      try {
        await Promise.race([run(), cancelled]);
      } finally {
        clearTimeout(timer);
        controller.signal.removeEventListener("abort", finish);
        registrations.delete(controller);
        set({ busy: false });
      }
    });
  },

  resume: async () => {
    if (!Notifications || !get().supported) return;
    await get().syncPermission();
    await get().registerIfGranted();
  },

  adoptToken: async (issued) => {
    const { token } = issued;
    if (token === get().token) return;
    set({ token });
    await get().registerIfGranted(issued);
  },

  openChannelSettings: async () => {
    await openPhoneSettings("channel", { channelId: PUSH_CHANNEL_ID });
  },

  release: async () => {
    set({ token: null, claimed: false, busy: false, error: null });
    // The bearer is already gone, so this re-registers the phone unclaimed —
    // it stops receiving the previous rider's job offers and stays reachable
    // for an announcement. Silent either way; nobody signing out is waiting
    // on it.
    await get().registerIfGranted();
  },
}));

/**
 * Never a raw error code.
 *
 * `device_token_too_long` tells a rider nothing, and this text can reach the
 * card. Codes go through the same mapping every other screen uses.
 */
function errorText(e: unknown): string {
  return api.apiErrorMessage(
    e,
    "Could not turn on alerts for this phone. Your alerts still arrive in the app.",
  );
}
