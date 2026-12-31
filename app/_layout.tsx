import { useTripTracking } from "@/hooks/useTripTracking";
import { useOnlineKeepAlive } from "@/hooks/useOnlineKeepAlive";
import { useTripBubble } from "@/hooks/useTripBubble";
import { DesignPreview, riderPreview, useDesignPreview } from "@/hooks/useDesignPreview";
import { useAlertStream } from "@/hooks/useAlertStream";
import { useRiderApplyLoader } from "@/hooks/useApplyGate";
import { useIncomingCalls } from "@/hooks/useIncomingCalls";
import { useSupportChatUnread } from "@/hooks/useSupportChatUnread";
import "../global.css";

import { ClerkProvider } from "@clerk/expo";
import { tokenCache } from "@clerk/expo/token-cache";
import {
  DarkTheme,
  DefaultTheme,
  ThemeProvider,
  type Theme,
} from "expo-router/react-navigation";
import Constants from "expo-constants";
import { Stack, useSegments } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import * as SystemUI from "expo-system-ui";
import { useEffect, useState, type ReactNode } from "react";
import { Platform, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { KeyboardProvider } from "react-native-keyboard-controller";
import {
  SafeAreaProvider,
  initialWindowMetrics,
  useSafeAreaInsets,
} from "react-native-safe-area-context";

import { BrandIntro } from "@/components/BrandIntro";
import { OngoingCallBar } from "@/components/OngoingCallBar";
import { SessionShell } from "@/components/SessionShell";
import { PlayRestartNotice } from "@/components/PlayRestartNotice";
import { ShellOffer } from "@/components/ShellOffer";
import { UpdateBlockedContent, UpdateRequiredOverlay } from "@/components/UpdateRequired";
import { colors, type ThemeName, typography } from "@/constants/theme";
import { useAppFonts } from "@/hooks/useAppFonts";
import { useAppUpdateCheck } from "@/hooks/useAppUpdateCheck";
import { usePlayUpdateCheck } from "@/hooks/usePlayUpdateCheck";
import { useArrivalAlert } from "@/hooks/useArrivalAlert";
import { useAuthGate } from "@/hooks/useAuthGate";
import { useClerkSessionBridge } from "@/hooks/useClerkSessionBridge";
import { useLaunchReady } from "@/hooks/useLaunchReady";
import { useLegalGate } from "@/hooks/useLegalGate";
import { useMinimumBuildCheck, useUpdateBlock } from "@/hooks/useUpdateRequired";
import { offerAlertAtLaunch, usePushNotifications } from "@/hooks/usePushNotifications";
import { usePushPrompt } from "@/hooks/usePushPrompt";
import { useHydrateTheme, useThemeColors, useThemeName } from "@/hooks/useTheme";
import {
  applyStepScreenOptions,
  callScreenOptions,
  confirmSheetContentStyle,
  confirmSheetScreenOptions,
  fullBleedScreenOptions,
  multiOriginPushedScreenOptions,
} from "@/lib/navigationHeaders";
import { nativeHeaderInsetOptions } from "@/lib/nativeHeaderInsets";
import { resolveClerkPublishableKey } from "@/lib/clerkAuth";
import { rootStackOwner } from "@/lib/riderApproval";
import { bounceToIsolatedDevWebHost, GRIDGO_DEV_WEB_HOST } from "@/lib/devWebHost";
import { retireTesterProgram } from "@/lib/retireTesterProgram";
import { traceStartup } from "@/lib/startupTrace";
import { useLiveOffer } from "@/store/liveOffer";
import { isOpeningOffer, useOfferOpening } from "@/store/offerOpening";
import { bindApiUnauthorizedHandler, useSession } from "@/store/session";

// Nothing may throw out of the launch path, including this.
void SplashScreen.preventAutoHideAsync().catch(() => {});

/** React Navigation reads plain colours, so it gets them from the token file. */
function navigationTheme(scheme: ThemeName): Theme {
  const base = scheme === "dark" ? DarkTheme : DefaultTheme;
  const token = colors[scheme];

  return {
    ...base,
    dark: scheme === "dark",
    colors: {
      ...base.colors,
      background: token.canvas,
      card: token.surface,
      text: token.textPrimary,
      border: token.outline,
      primary: token.accent,
      notification: token.error,
    },
  };
}

/**
 * Session ↔ route binding lives here, not only in app/index.tsx.
 * Sign-out, 401, and expired tokens all clear the session; this gate
 * replace-navigates to welcome so (tabs) is not left on the back stack.
 */
function AuthGate({ children }: { children: ReactNode }) {
  useAuthGate();

  useEffect(() => {
    return bindApiUnauthorizedHandler();
  }, []);

  return <>{children}</>;
}

function AppShell() {
  const scheme = useThemeName();
  const token = useThemeColors();
  const fontsReady = useAppFonts();
  const preview = useSession((s) => !s.loading && riderPreview(s.user));
  const sessionHydrated = useSession((s) => s.hydrated);
  const hydrateSession = useSession((s) => s.hydrate);
  const identityReady = useClerkSessionBridge();
  const launchReady = useLaunchReady({ fontsReady, sessionHydrated, identityReady });
  useHydrateTheme();
  // Must sit above the launch-ready gate: hooks cannot be skipped on the
  // frames that still return null. It never raises the permission dialog —
  // only a tap on `PushEnableCard` or the `push-permission` sheet does that. Expo Go throws from the native module;
  // the hook wraps every call so that costs push, never the first frame.
  usePushNotifications();
  useAlertStream();
  useSupportChatUnread();
  // Whether GRIDGO has terms waiting for this rider, on every sign-in and
  // every return to the app. The launch and the auth gate read the answer.
  useLegalGate();
  // Where a pending rider's application stands (`lib/riderOnboarding.ts`).
  useRiderApplyLoader();
  // Same seat as push: arrival is about where the phone is, not which screen
  // is open, so the geofence lives here rather than on the Active tab.
  // Android's "You're online" service first: a job ending off screen hands
  // back to it before the trip's service stops (lib/onlineKeepAlive.ts).
  useOnlineKeepAlive();
  useTripTracking();
  // The grant itself, not `preview`: a session re-read must not lift the wait.
  // A failed one removes the grant, so the hook remembers the wait for the leg.
  const segments = useSegments();
  useArrivalAlert({
    preview: useSession((s) => riderPreview(s.user)),
    departing: segments.join("/") === "trip/start",
  });
  // The Android delivery bubble over the rider's map app (lib/tripBubble.ts).
  useTripBubble();
  // Whether this build is too old to carry a job: the published minimum,
  // read at launch and on foreground, and any 426 (lib/minimumBuild.ts).
  useMinimumBuildCheck();
  const updateBlock = useUpdateBlock();
  const blocked = updateBlock === "full";

  // Read the stored session here, not in the gate: the gate lives inside the
  // tree that this component refuses to render until hydration finishes.
  useEffect(() => {
    void hydrateSession();
  }, [hydrateSession]);

  useEffect(() => {
    void retireTesterProgram();
  }, []);

  // Keeps the window behind the navigator on canvas, so theme changes and
  // screen transitions never flash the wrong background.
  useEffect(() => {
    SystemUI.setBackgroundColorAsync(token.canvas);
  }, [token.canvas]);

  // The opening covers the session read. Hide the native splash on the first
  // frame so the GRIDGO overlay is what you see, matching the legacy app.
  // `launchReady` still gates the navigator so a signed-in rider is not shown
  // welcome underneath.
  useEffect(() => {
    void SplashScreen.hideAsync().catch(() => {});
  }, []);

  // The opening plays once per launch, over everything. This layout mounts
  // once, so the flag is the whole gate — no route, no back-stack entry, and
  // nothing about where the launch lands is decided here.
  //
  // Except a launch from a job-offer alert: that offer's countdown is
  // already running, so the intro never starts, and one tapped while it plays
  // (the launch response can arrive a beat after the first render) ends it.
  const [introPlaying, setIntroPlaying] = useState(() => {
    if (offerAlertAtLaunch() == null) return true;
    traceStartup("intro_skipped", { via: "launch" });
    return false;
  });
  const openingOffer = useOfferOpening((s) => isOpeningOffer(s.status));
  if (openingOffer && introPlaying) {
    traceStartup("intro_skipped", { via: "tap" });
    setIntroPlaying(false);
  }
  // Nor does it play over an offer the map is already drawing.
  const offerShown = useLiveOffer((s) => s.shownId != null || s.shellShownId != null);
  if (offerShown && introPlaying) {
    traceStartup("intro_skipped", { via: "offer" });
    setIntroPlaying(false);
  }
  usePlayUpdateCheck(!introPlaying && launchReady && !openingOffer);

  return (
    /*
      Insets synchronously, from the native module, on the very first frame.
      Without `initialWindowMetrics` the provider reports zero until it has
      measured, so every screen shell — and the tab bar's bottom padding —
      lays out once at the wrong size and again a frame later. On a phone that
      is a visible settle as content drops under the status bar. It costs
      nothing here and a browser never showed it.
    */
    /*
      Swipe gestures inside a screen — the Alerts list clears an alert by
      swiping it away — need a gesture root above them. Android does not fall
      back gracefully without one: the gesture simply never fires, which is a
      dead control rather than an error, and exactly the kind of thing a browser
      would never show.
    */
    /*
      The keyboard is a native surface, and on Android under edge-to-edge the
      window no longer resizes when it opens — `adjustResize` is what React
      Native's own `KeyboardAvoidingView` measures, so that component sat there
      doing nothing while the keyboard covered the field. This provider reads
      the IME inset frame by frame instead, which is what `FormScroll` and
      `StickyActionBar` are driven from.

      No `statusBarTranslucent` / `navigationBarTranslucent` here on purpose:
      the library detects Expo's edge-to-edge window at runtime and forces both
      on, and passing them explicitly only earns a dev warning that they were
      ignored. Nothing about the tab bar's geometry changes — the safe-area
      insets it measures are unaffected.
    */
    <GestureHandlerRootView style={{ flex: 1 }}>
      <KeyboardProvider>
      <SafeAreaProvider initialMetrics={initialWindowMetrics}>
        <ThemeProvider value={navigationTheme(scheme)}>
        <DesignPreview.Provider value={identityReady && preview}>
        {launchReady ? (
        <AuthGate>
          <UpdateBlockedContent blocked={blocked}>
            <RootStack />
            <CallWatcher />
            {/*
              A job offer on whatever screen the rider is on, not only the
              map; and the update and notifications sheets close for one
              (gridgo-rider#248, components/ShellOffer.tsx).
            */}
            <PlayRestartNotice />
            <ShellOffer />
          </UpdateBlockedContent>
          {/* Neither sheet is drawn over a job offer that is still opening. */}
          <AppUpdatePrompt ready={!introPlaying && !blocked && !openingOffer} />
          <PushPrompt ready={!introPlaying && !blocked && !openingOffer} />
          {/*
            Over the navigator, never instead of it: with no job in hand the
            whole app waits for the update, and nothing under it unmounts.
            Mid-trip only the custody steps close (UpdateRequiredStep).
          */}
          {blocked ? <UpdateRequiredOverlay /> : null}
        </AuthGate>
        ) : (
          <View style={{ flex: 1, backgroundColor: token.canvas }} />
        )}
          <StatusBar style={scheme === "dark" ? "light" : "dark"} />
          {introPlaying ? (
            <BrandIntro
              onDone={() => {
                traceStartup("intro_finished");
                setIntroPlaying(false);
              }}
            />
          ) : null}
        </DesignPreview.Provider>
        </ThemeProvider>
      </SafeAreaProvider>
      </KeyboardProvider>
    </GestureHandlerRootView>
  );
}

/**
 * Offers a newer GRIDGO, and says once when one has landed. Mounted with the
 * navigator it pushes onto, signed in or out, and held back until the opening
 * has played so the sheet is never drawn under it.
 */
function AppUpdatePrompt({ ready }: { ready: boolean }) {
  useAppUpdateCheck({ ready });
  return null;
}

/**
 * Rings for incoming calls and, while a call is going on another screen, draws
 * the bar back to it. Mounted with the navigator it pushes the call screen onto.
 */
function CallWatcher() {
  useIncomingCalls();
  return <OngoingCallBar />;
}

/**
 * Explains notifications to a signed-in rider, then lets the phone ask. Held
 * back like the update sheet, and behind it: see `hooks/usePushPrompt.ts`.
 */
function PushPrompt({ ready }: { ready: boolean }) {
  usePushPrompt({ ready });
  return null;
}

/** Reads insets below the measured provider, not from the host window. */
function RootStack() {
  const preview = useDesignPreview();
  const ownerId = useSession((s) => rootStackOwner(s.user));
  const token = useThemeColors();
  const { top } = useSafeAreaInsets();
  const sheetContent = confirmSheetContentStyle(Platform.OS, token.surface);

  return (
    <SessionShell>
    <Stack
      key={ownerId}
      screenOptions={{
        ...nativeHeaderInsetOptions(Platform.OS, top),
        headerStyle: { backgroundColor: token.surface },
        headerTintColor: token.textPrimary,
        headerTitleStyle: {
          fontSize: typography.h3.fontSize,
          fontFamily: typography.h3.fontFamily,
        },
        headerShadowVisible: false,
        contentStyle: { backgroundColor: token.canvas },
      }}
    >
      <Stack.Screen name="index" options={{ headerShown: false }} />
      <Stack.Screen
        name="sso-callback"
        options={{ headerShown: false, title: "Signing in" }}
      />
      <Stack.Screen name="(auth)/welcome" options={{ headerShown: false }} />
      {/*
        Rider sign-up and document onboarding (issue report 3D146B7C). The
        four steps draw their own round back control and progress bar, so they
        are headerless; the status screens and Approved are the application's
        own roots, with nothing behind them to go back to.
      */}
      <Stack.Screen name="apply/index" options={{ headerShown: false }} />
      <Stack.Screen name="apply/about" options={applyStepScreenOptions} />
      <Stack.Screen name="apply/vehicle" options={applyStepScreenOptions} />
      <Stack.Screen name="apply/documents" options={applyStepScreenOptions} />
      <Stack.Screen name="apply/payout" options={applyStepScreenOptions} />
      {/* The same payout screen from the Wallet; it draws its own Back. */}
      <Stack.Screen name="wallet/payout" options={applyStepScreenOptions} />
      <Stack.Screen name="apply/review" options={applyStepScreenOptions} />
      <Stack.Screen name="apply/status" options={{ headerShown: false, gestureEnabled: false }} />
      <Stack.Screen name="apply/approved" options={{ headerShown: false, gestureEnabled: false }} />
      <Stack.Screen
        name="(auth)/login"
        options={{ title: "Sign in", ...multiOriginPushedScreenOptions }}
      />
      <Stack.Screen
        name="(auth)/accept-invitation"
        options={{ title: "Invitation", ...multiOriginPushedScreenOptions }}
      />
      <Stack.Screen
        name="(auth)/reset-password"
        options={{ title: "Recover password", ...multiOriginPushedScreenOptions }}
      />
      <Stack.Screen
        name="onboarding"
        options={{
          headerShown: false,
          animation: "fade",
          contentStyle: { backgroundColor: token.canvas },
        }}
      />
      {/*
        The tab shell draws its own headers per tab, so its header is
        hidden — but it still needs a title. Screens pushed above it set
        their own back label (`multiOriginPushedScreenOptions`); this is
        the second line of defence, so that if one ever forgets, iOS
        labels the back control "GRIDGO" and never `(tabs)`.
      */}
      <Stack.Screen
        name="(tabs)"
        options={{ headerShown: false, title: "GRIDGO" }}
      />
      <Stack.Screen
        name="alerts"
        options={{ title: "Alerts", ...multiOriginPushedScreenOptions }}
      />
      <Stack.Screen
        name="chat/index"
        options={{ title: "Chat", ...multiOriginPushedScreenOptions }}
      />
      <Stack.Screen
        name="chat/[thread]"
        options={{ title: "Chat", ...multiOriginPushedScreenOptions }}
      />
      <Stack.Screen
        name="attention"
        options={{ title: "Needs your attention", ...multiOriginPushedScreenOptions }}
      />
      <Stack.Screen
        name="past-jobs"
        options={{ title: "Past jobs", ...multiOriginPushedScreenOptions }}
      />
      <Stack.Screen
        name="past-job"
        options={{ title: "Past job", ...multiOriginPushedScreenOptions }}
      />
      <Stack.Screen
        name="settings"
        options={{
          title: "Settings",
          ...multiOriginPushedScreenOptions,
        }}
      />
      {/*
        Becoming a Google Play tester, from the card on Active, the
        `play_optin` push or its Alerts row (`lib/playOptIn.ts`).
      */}
      <Stack.Screen
        name="play-optin"
        options={{ title: "Play tester", ...multiOriginPushedScreenOptions }}
      />
      <Stack.Screen
        name="rider-details"
        options={{
          title: "Your details",
          ...multiOriginPushedScreenOptions,
        }}
      />
      <Stack.Screen
        name="change-password"
        options={{
          title: "Password",
          ...multiOriginPushedScreenOptions,
        }}
      />
      {/*
        Reached from Your data and from Danger zone on Your details. It asks
        for the password (or an emailed code) before anything is sent.
      */}
      {/*
        Legal & Privacy (report 879B25FC). A document is public: the apply
        form links it before there is an account. The rest is signed in, and
        open even while terms wait to be agreed — see `LEGAL_OPEN_ROOTS`.
      */}
      <Stack.Screen
        name="legal/index"
        options={{ title: "Legal & Privacy", ...multiOriginPushedScreenOptions }}
      />
      <Stack.Screen
        name="legal/[versionId]"
        options={{ title: "Legal", ...multiOriginPushedScreenOptions }}
      />
      <Stack.Screen
        name="privacy/index"
        options={{ title: "Your data", ...multiOriginPushedScreenOptions }}
      />
      <Stack.Screen
        name="privacy/request"
        options={{ title: "Your data", ...multiOriginPushedScreenOptions }}
      />
      {/*
        Terms waiting to be agreed. While they are, the auth gate closes every
        ordinary screen behind this one, so it has nothing to go back to: no
        header, no swipe, and Sign out on the screen itself.
      */}
      <Stack.Screen
        name="legal/review"
        options={{ headerShown: false, title: "Terms", gestureEnabled: false }}
      />
      <Stack.Screen
        name="delete-account"
        options={{
          title: "Delete account",
          ...multiOriginPushedScreenOptions,
        }}
      />
      <Stack.Protected guard={__DEV__}>
        <Stack.Screen
          name="design-system"
          options={{
            title: "Design system",
            ...multiOriginPushedScreenOptions,
          }}
        />
      </Stack.Protected>
      {/*
        Each proof step is its own screen so it can carry one action.
        The titles name the step, which lets the screens themselves stay
        quiet under it.
      */}
      <Stack.Screen
        name="trip/details"
        options={{ title: "Trip details", ...multiOriginPushedScreenOptions }}
      />
      {/* Cash jobs (gridgo-api#360): the counter payment, the door's no-show wait, and a wallet top-up. */}
      <Stack.Screen
        name="trip/shop-payment"
        options={{ title: "Pay the shop", ...multiOriginPushedScreenOptions }}
      />
      <Stack.Screen
        name="trip/no-show"
        options={{ title: preview ? "Client is not here" : "Client not there", ...multiOriginPushedScreenOptions }}
      />
      <Stack.Screen
        name="wallet/topup"
        options={{ title: "Top up wallet", ...multiOriginPushedScreenOptions }}
      />
      <Stack.Screen
        name="trip/pickup"
        options={{ title: "Pickup checks", ...multiOriginPushedScreenOptions }}
      />
      <Stack.Screen
        name="trip/pack"
        options={{ title: "Packed photo", ...multiOriginPushedScreenOptions }}
      />
      <Stack.Screen
        name="trip/handoff"
        options={{ title: "Handoff signature", ...multiOriginPushedScreenOptions }}
      />
      <Stack.Screen
        name="trip/sign-off"
        options={{ title: "Quality checkpoint", ...multiOriginPushedScreenOptions }}
      />
      <Stack.Screen
        name="trip/delivery"
        options={{ title: "Delivery proof", ...multiOriginPushedScreenOptions }}
      />
      <Stack.Protected guard={preview}>
        <Stack.Screen
          name="trip/door-wait"
          options={{ title: "Client is not here", ...multiOriginPushedScreenOptions }}
        />
      </Stack.Protected>
      {/*
        The rider and the client, during one delivery (gridgo-client#198), and
        the rider and the shop, from acceptance (C2BE8E7A). Two threads, so the
        header names whose it is.
      */}
      <Stack.Screen
        name="trip/messages"
        options={{ title: "Client messages", ...multiOriginPushedScreenOptions }}
      />
      <Stack.Screen
        name="trip/shop-messages"
        options={{ title: "Shop messages", ...multiOriginPushedScreenOptions }}
      />
      {/*
        Confirmations are the platform's own sheet, not a drawn overlay —
        see `confirmSheetScreenOptions` for what that buys.
      */}
      {/*
        The map, full screen. A destination rather than a sheet: it is
        the same trip seen properly, and a rider reading a road wants the
        whole display and the back gesture, not a card they can dismiss
        by dragging in the direction they are trying to pan.
      */}
      <Stack.Screen name="trip/map" options={fullBleedScreenOptions} />
      {/*
        A voice call with the client or the shop (16B159C0): full screen,
        over every screen but a job offer, whether it was placed here or rang in.
      */}
      <Stack.Screen name="call" options={callScreenOptions} />
      <Stack.Screen name="trip/start" options={{ ...confirmSheetScreenOptions, contentStyle: sheetContent }} />
      <Stack.Screen name="trip/arrived-packed" options={{ ...confirmSheetScreenOptions, contentStyle: sheetContent }} />
      <Stack.Screen name="confirm" options={{ ...confirmSheetScreenOptions, contentStyle: sheetContent }} />
      <Stack.Screen name="app-update" options={{ ...confirmSheetScreenOptions, contentStyle: sheetContent }} />
      <Stack.Screen name="push-permission" options={{ ...confirmSheetScreenOptions, contentStyle: sheetContent }} />
    </Stack>
    </SessionShell>
  );
}

export default function RootLayout() {
  if (bounceToIsolatedDevWebHost(GRIDGO_DEV_WEB_HOST)) {
    return null;
  }

  const publishableKey = resolveClerkPublishableKey(
    Constants.expoConfig?.extra?.clerkPublishableKey,
    __DEV__,
  );

  return (
    <ClerkProvider publishableKey={publishableKey} tokenCache={tokenCache}>
      <AppShell />
    </ClerkProvider>
  );
}
