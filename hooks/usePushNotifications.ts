import { installChannel } from "@/lib/buildDistribution";
import { openReleaseDestination, releaseNoticeDestination } from "@/lib/releasePush";
import { accountHold } from "@/lib/accountHold";
import * as api from "@/lib/api";
import { invalidate, liveGeneration, subscribeLive } from "@/lib/live";
import { useRouter, useRootNavigationState, type Href } from "expo-router";
import { useEffect, useLayoutEffect, useRef } from "react";
import { AppState, Linking } from "react-native";

import { CHAT_LIST_ROUTE } from "@/lib/chatThreads";
import { loadExpoNotifications } from "@/lib/expoNotifications";
import { currentOffer, serverClockOffsetMs } from "@/lib/dispatchOffer";
import { readDispatchOffers } from "@/lib/offerRead";
import { offerAlertOrderId, parsePushData, PUSH_FOREGROUND_BEHAVIOR, pushTargetRoute } from "@/lib/push";
import { approvalPresentation } from "@/lib/riderApproval";
import { traceStartup } from "@/lib/startupTrace";
import { useNotifications } from "@/store/notifications";
import { useOfferOpening } from "@/store/offerOpening";
import { subscribePushTokenRotation, usePush } from "@/store/push";
import { isSignedIn, useSession } from "@/store/session";

const Notifications = loadExpoNotifications();

/**
 * Push, wired to the app: registration, token rotation, and opening the right
 * screen when a rider taps an alert.
 *
 * Mounted once, from the root layout. Everything it decides comes from
 * `lib/push.ts`; everything it stores goes through `store/push.ts`.
 * Taps wait for a ready navigator and settled sign-in, then verify the referenced
 * notification or order through the API. Missing inbox rows and revoked access
 * go to Alerts; offline taps stay pending for a live refresh retry. Changing
 * accounts drops taps captured for the previous owner. Approval is not required
 * to open Alerts.
 *
 * A support reply opens its exact conversation. The push carries no thread ID
 * (by contract), so the tap marks the notification read with
 * `PATCH /notifications/:id`, which returns the owner's `threadId`; a deleted
 * notification or a missing thread lands on the chat history instead of a
 * guessed thread. Each notification opens its screen once, however many times
 * the platform reports the same tap (`notificationId`, else the response id).
 *
 * A **job-offer alert** has a 30-second clock running while the app starts, so
 * it skips the inbox: the rider's own `GET /dispatch/offers` is the ownership
 * check (it lists only offers reserved for them), and the map adopts that same
 * read (`lib/offerRead.ts`) rather than making its own. Only when the offer is
 * not in it does the tap fall back to the inbox, to tell an offer that has
 * gone ("no longer available") from an alert that was never an offer.
 * `store/offerOpening.ts` carries the tap to the map, which says "Opening your
 * job offer…" meanwhile.
 */

/**
 * Every call into `expo-notifications` from this file, wrapped.
 *
 * The module reaches native eagerly and **throws** where the native module is
 * absent — Expo Go on Android has had no remote push since SDK 53, and a build
 * whose autolinking missed the package behaves identically. Unwrapped, that
 * throw happens at module scope or inside the root layout's effect, which takes
 * down the whole app on a screen nobody can get past: observed on the emulator,
 * as `Cannot find native module 'ExpoPushTokenManager'` followed by
 * `Cannot read property 'ErrorBoundary' of undefined`.
 *
 * `store/push.ts` already wraps its own calls for this reason. This is the
 * other half, and it must stay: push failing is a feature not working, and it
 * must never be an app that will not open.
 */
/** A rejected promise from the module is the same non-event as a throw. */
function noop(): void {}

function withoutNativeModule<T>(call: () => T): T | null {
  try {
    return call();
  } catch {
    return null;
  }
}

/**
 * What a push does while the app is open and in front of the person.
 *
 * Nothing visible — see `PUSH_FOREGROUND_BEHAVIOR`. Set at module scope
 * deliberately: this must be in place before the first notification can arrive,
 * and a handler installed inside an effect races the notification that woke the
 * app. It runs only in the foreground, so a closed or backgrounded app is
 * untouched and Android draws the server's own title and body.
 */
if (Notifications) {
  withoutNativeModule(() =>
    Notifications.setNotificationHandler({
      handleNotification: async () => ({ ...PUSH_FOREGROUND_BEHAVIOR }),
    }),
  );
}

/**
 * The job an offer alert names, when that alert is what launched the app.
 *
 * Synchronous, so the root layout can decide on its very first render that
 * the brand intro does not play over a 30-second offer. Never throws, never
 * waits: without the native module, or on a plain launch, it is null.
 */
export function offerAlertAtLaunch(): string | null {
  const response = withoutNativeModule(() => Notifications?.getLastNotificationResponse?.() ?? null);
  if (!response) return null;
  return offerAlertOrderId(parsePushData(response.notification?.request?.content?.data));
}

/** Reconcile from the authorized inbox rather than trusting push payload counts. */
async function refreshUnread(): Promise<void> {
  await useNotifications.getState().refreshUnread();
}

export function usePushNotifications(): void {
  const router = useRouter();
  const navigationReady = Boolean(useRootNavigationState()?.key);
  const ready = useRef(navigationReady);
  useLayoutEffect(() => { ready.current = navigationReady; }, [navigationReady]);
  const user = useSession((s) => s.user);
  const signedIn = isSignedIn(user);
  const held = accountHold(user) != null;
  const loading = useSession((s) => s.loading);
  const sessionWait = useSession((s) => s.sessionWait);

  /**
   * A tap that arrived before there was anywhere to send it.
   *
   * An alert tapped from a cold start opens the app on the sign-in screen
   * only when no stored session comes back. Routing to Offers or Active then
   * would bounce off the auth gate, so the target waits here and is spent
   * when a session appears. This app persists the session, so the usual
   * cold-start path already has a user by the time the layout mounts.
   */
  const pending = useRef<{identifier:string; data:unknown; owner:string|null} | null>(null);
  /** Notifications (or response ids) already routed, so a tap opens its screen once. */
  const routed = useRef(new Set<string>());

  /** One spend at a time: a live refresh during a slow read only queues another. */
  const spending = useRef<Promise<void> | null>(null);
  const spendAgain = useRef(false);

  function spendPending(): Promise<void> {
    if (spending.current) {
      spendAgain.current = true;
      return spending.current;
    }
    const run = spendOnce().finally(() => {
      spending.current = null;
      if (spendAgain.current) {
        spendAgain.current = false;
        if (pending.current) void spend.current();
      }
    });
    spending.current = run;
    return run;
  }

  async function spendOnce(): Promise<void> {
    const target = pending.current;
    const session = useSession.getState().user;
    if (!target || !isSignedIn(session) || !ready.current || useSession.getState().loading || useSession.getState().sessionWait) return;
    if (target.owner && target.owner !== session?.id) { pending.current = null; return; }
    const generation = liveGeneration();
    const data = parsePushData(target.data);
    const support = data.type === "support_message";
    const offerId = offerAlertOrderId(data);
    const opening = useOfferOpening.getState();
    // Approval decides whether there is an offer read at all: every dispatch
    // route answers 403 before it, so an unapproved rider takes the inbox path.
    const offerRead = offerId != null && approvalPresentation(session).canWork;
    if (offerId && !offerRead && opening.orderId === offerId) opening.clear();
    if (offerRead && (opening.orderId !== offerId || opening.status !== "opening")) opening.begin(offerId);
    let threadId: string | null = null;
    try {
      if (offerRead) {
        const read = await readDispatchOffers(session?.id ?? null, { join: true });
        if (generation !== liveGeneration() || pending.current !== target || !ready.current) return;
        const serverNow = Date.now() + serverClockOffsetMs(read.serverTime, (read.sentAt + read.receivedAt) / 2);
        const live = read.offers.length > 0 && currentOffer(read.offers, session?.id ?? null, serverNow)?.id === offerId;
        if (live) {
          pending.current = null;
          traceStartup("push_spent", { via: "offer" });
          router.push(pushTargetRoute(data) as Href);
          withoutNativeModule(() => Notifications?.clearLastNotificationResponseAsync().catch(noop));
          return;
        }
      }
      // A device may carry an old owner's push. Never trust its orderId as access.
      if (data.notificationId && support) {
        // Only the owner's own notification names the thread. Reading it is
        // also what the rider just did, so it is marked read in the same call.
        const owned = await api.readNotification(data.notificationId);
        data.orderId = owned.orderId ?? null;
        data.type = owned.type ?? data.type;
        threadId = owned.threadId ?? null;
        void refreshUnread();
      } else if (data.notificationId) {
        const items = await api.listNotifications();
        const owned = items.find((item) => item.id === data.notificationId);
        // Older notifications may be outside the inbox page. The authorized inbox is a safe fallback.
        data.orderId = owned?.orderId ?? null;
        data.type = owned?.type ?? null;
        threadId = owned?.threadId ?? null;
      } else if (data.orderId) {
        await api.getOrder(data.orderId);
      }
      if (generation !== liveGeneration() || pending.current !== target || !ready.current) return;
      pending.current = null;
      if (offerRead) {
        // Not in the rider's own offers. The inbox says whether it was one.
        if (offerAlertOrderId(data)) useOfferOpening.getState().settle("gone");
        else useOfferOpening.getState().clear();
      }
      traceStartup("push_spent", { via: offerRead && offerAlertOrderId(data) ? "gone" : data.notificationId ? "inbox" : "order" });
      invalidate("*");
      const destination =
        offerRead && offerAlertOrderId(data) ? "/(tabs)/map" : pushTargetRoute(data, threadId);
      router.push(destination as Href);
      withoutNativeModule(() => Notifications?.clearLastNotificationResponseAsync().catch(noop));
    } catch (error) {
      // Offline taps stay pending until reconnect. Explicit revocation goes to
      // the inbox, or for a support reply to the chat history, never a guess.
      const revoked = error instanceof api.ApiError && (error.status === 403 || error.status === 404);
      if (offerRead && generation === liveGeneration() && pending.current === target) {
        if (revoked) useOfferOpening.getState().clear();
        else useOfferOpening.getState().settle("failed");
      }
      if (generation === liveGeneration() && pending.current === target && revoked) {
        pending.current = null;
        router.push(support ? CHAT_LIST_ROUTE : "/alerts");
        // Spent: a cold start must not replay a tap that already landed.
        withoutNativeModule(() => Notifications?.clearLastNotificationResponseAsync().catch(noop));
      }
    }
  }
  const spend = useRef(spendPending);
  useLayoutEffect(() => { spend.current = spendPending; });

  useEffect(() => {
    // Register on **every launch**, signed in or not, and again whenever the
    // account changes. The contract calls this idempotent and cheap and asks
    // apps to do exactly that — a token Firebase has quietly reissued is the
    // common way push stops arriving with nothing visibly wrong.
    //
    // Not gated on a session: a phone with permission granted and nobody
    // signed in registers unclaimed, which is what lets GRIDGO tell a rider
    // that installed the app and stopped there to update it. Signing in
    // re-runs this with a bearer and claims the same token — see
    // `store/push.ts`.
    //
    // Not gated on approval either: a rider waiting on accreditation is
    // exactly the rider whose approval they most want to hear about while
    // the app is closed.
    if (held) return;
    void usePush.getState().registerIfGranted();
  }, [signedIn, user?.id, held]);

  useEffect(() => {
    // And on every return to the front. The permission is re-read first:
    // a rider sent to the phone's settings by the card or the explainer comes
    // back here, and a phone that just allowed notifications has to register
    // now rather than on the next cold launch.
    const sub = AppState.addEventListener("change", (next) => {
      if (next === "active") void usePush.getState().resume();
    });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    const route = (identifier: string, data: unknown, title?: string | null) => {
      // The same notification can arrive as a background tap and again as
      // the launch response; it opens once.
      const key = parsePushData(data).notificationId ?? `response:${identifier}`;
      if (routed.current.has(key)) return;
      routed.current.add(key);
      const release = releaseNoticeDestination(data, title, installChannel());
      if (release) {
        pending.current = null;
        // An update is public and can rescue a signed-out install too. A Play
        // or TestFlight install opens its store, never the side-load APK.
        void openReleaseDestination(release, (url) => Linking.openURL(url));
        void Notifications?.clearLastNotificationResponseAsync?.().catch(() => undefined);
        return;
      }
      const owner = useSession.getState().user?.id ?? null;
      pending.current = {identifier, data, owner};
      const offerId = offerAlertOrderId(parsePushData(data));
      traceStartup("push_captured", { via: offerId ? "offer" : "inbox" });
      // Says "Opening your job offer…" and lets the intro step aside at once.
      if (offerId) useOfferOpening.getState().begin(offerId);
      // Defer capture; spending separately requires navigator and session readiness.
      setTimeout(() => { void spend.current(); }, 0);
    };

    if (!Notifications) {
      return () => {};
    }

    // A tap while the app is running or backgrounded.
    const tap = withoutNativeModule(() =>
      Notifications.addNotificationResponseReceivedListener((response) => {
        route(
          response.notification.request.identifier,
          response.notification.request.content.data,
          response.notification.request.content.title,
        );
      }),
    );

    // A tap that launched the app. The listener above does not replay it.
    withoutNativeModule(() =>
      Notifications.getLastNotificationResponseAsync().then((response) => {
        if (!response) return;
        route(
          response.notification.request.identifier,
          response.notification.request.content.data,
          response.notification.request.content.title,
        );
      }, noop),
    );

    // A push landing in the foreground shows nothing (see the handler above);
    // it invalidates live resources and reconciles the unread badge.
    const received = withoutNativeModule(() =>
      Notifications.addNotificationReceivedListener(() => {
        invalidate("*");
        void refreshUnread();
      }),
    );

    // Firebase can reissue a token while the app is running. A stale one stops
    // delivering silently, which is the failure nobody reports.
    const unsubscribeRotation = withoutNativeModule(() =>
      subscribePushTokenRotation((token) => {
        void usePush.getState().adoptToken(token);
      }),
    );

    return () => {
      tap?.remove();
      received?.remove();
      unsubscribeRotation?.();
    };
  }, [router]);

  useEffect(() => subscribeLive(() => { if (pending.current) void spend.current(); }), []);

  useEffect(() => {
    const pendingOwner = pending.current?.owner;
    if (pendingOwner && pendingOwner !== user?.id) {
      pending.current = null;
      useOfferOpening.getState().clear();
    }
    if (!signedIn || !pending.current) return;
    const timer = setTimeout(() => { void spend.current(); }, 0);
    return () => clearTimeout(timer);
  }, [signedIn, user?.id, navigationReady, loading, sessionWait, router]);
}
