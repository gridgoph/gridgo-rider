// Reanimated 4 / Worklets 0.10 load a native TurboModule at import time.
// Jest has no UI runtime, so the Worklets mock must stand in before Reanimated
// calls setUpTests — otherwise every suite dies on `loadUnpackers`.
jest.mock("react-native-worklets", () =>
  require("react-native-worklets/src/mock"),
);

// Reanimated ships its own Jest harness. Without this, useAnimatedStyle and
// useSharedValue throw when the worklet runtime is absent.
require("react-native-reanimated").setUpTests();

// Screen reads insets from the provider. A test that renders a route
// without wrapping one used to throw; fall back to zero so those tests
// still exercise the screen. Tests that wrap a provider (Screen itself)
// keep the seeded metrics.
jest.mock("react-native-safe-area-context", () => {
  const React = require("react");
  const actual = jest.requireActual("react-native-safe-area-context");
  return {
    ...actual,
    useSafeAreaInsets: () => {
      const insets = React.useContext(actual.SafeAreaInsetsContext);
      return insets ?? { top: 0, right: 0, bottom: 0, left: 0 };
    },
  };
});

// Gesture Handler installs itself through a native module the JS-only test
// runtime does not have, and `GestureHandlerRootView` — which the root layout
// now renders — throws outright without it. Its own harness stands the module
// in, so a root render is a render rather than a crash.
require("react-native-gesture-handler/jestSetup");

// Clerk restores its session through native SecureStore in the app. Unit tests
// exercise our bridge and routing around a deterministic signed-out client;
// the SDK's own storage/network implementation is outside this JS runtime.
process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY ||= "pk_test_jest-only";
jest.mock("@clerk/expo", () => {
  const signOut = jest.fn(async () => undefined);
  const signIn = {
    status: "needs_identifier",
    existingSession: null,
    supportedSecondFactors: [],
    password: jest.fn(async () => ({ error: null })),
    create: jest.fn(async () => ({ error: null })),
    finalize: jest.fn(async () => ({ error: null })),
    mfa: {
      sendEmailCode: jest.fn(async () => ({ error: null })),
      verifyEmailCode: jest.fn(async () => ({ error: null })),
      sendPhoneCode: jest.fn(async () => ({ error: null })),
      verifyPhoneCode: jest.fn(async () => ({ error: null })),
      verifyTOTP: jest.fn(async () => ({ error: null })),
      verifyBackupCode: jest.fn(async () => ({ error: null })),
    },
    resetPasswordEmailCode: {
      sendCode: jest.fn(async () => ({ error: null })),
      verifyCode: jest.fn(async () => ({ error: null })),
      submitPassword: jest.fn(async () => ({ error: null })),
    },
  };
  const signUp = {
    status: "missing_requirements",
    ticket: jest.fn(async () => ({ error: null })),
    password: jest.fn(async () => ({ error: null })),
    finalize: jest.fn(async () => ({ error: null })),
  };
  return {
    ClerkProvider: ({ children }) => children,
    useAuth: () => ({
      isLoaded: true,
      isSignedIn: false,
      getToken: jest.fn(async () => null),
      sessionClaims: null,
    }),
    useUser: () => ({ isLoaded: true, isSignedIn: false, user: null }),
    useClerk: () => ({ signOut, setActive: jest.fn(async () => undefined) }),
    useSignIn: () => ({ isLoaded: true, signIn }),
    useSignUp: () => ({ isLoaded: true, signUp }),
  };
});
jest.mock("@clerk/expo/experimental", () => ({
  useSSO: () => ({
    startSSOFlow: jest.fn(async () => ({
      createdSessionId: null,
      authSessionResult: { type: "cancel" },
    })),
  }),
}));
jest.mock("@clerk/expo/token-cache", () => ({ tokenCache: undefined }));

// Keyboard handling is native too. The library ships its own harness, which
// stands `KeyboardAwareScrollView` in as a plain `ScrollView` and
// `KeyboardStickyView` as a `View` — so a form renders in tests, and the parts
// only a real keyboard can prove stay honestly out of scope here.
jest.mock("react-native-keyboard-controller", () =>
  require("react-native-keyboard-controller/jest"),
);

// Push is FCM through a native module, so there is nothing to exercise in Jest:
// the module's own surface is mocked to inert, and every rule the app applies to
// it lives in lib/push.ts and is unit-tested there directly. Permission is
// reported undetermined, which is the state a fresh phone is in — so a screen
// rendering PushEnableCard renders the ask, and no test accidentally asserts
// against a granted phone it never granted.
// Location is native. Arrival and the trip map read it; tests supply a fix
// only when they are about that. Default is "no permission asked yet, no fix".
jest.mock("expo-location", () => ({
  Accuracy: { Balanced: 3, High: 4 },
  ActivityType: { OtherNavigation: 4 },
  PermissionStatus: { GRANTED: "granted", DENIED: "denied", UNDETERMINED: "undetermined" },
  getForegroundPermissionsAsync: jest.fn(async () => ({ status: "undetermined" })),
  requestForegroundPermissionsAsync: jest.fn(async () => ({ status: "denied" })),
  getLastKnownPositionAsync: jest.fn(async () => null),
  watchPositionAsync: jest.fn(async () => ({ remove: jest.fn() })),
  hasServicesEnabledAsync: jest.fn(async () => true),
  enableNetworkProviderAsync: jest.fn(async () => undefined),
  hasStartedLocationUpdatesAsync: jest.fn(async () => false),
  startLocationUpdatesAsync: jest.fn(async () => undefined),
  stopLocationUpdatesAsync: jest.fn(async () => undefined),
}));

// The trip's background location service. Tests that drive it reach the
// defined task through `defineTask.mock.calls`.
jest.mock("expo-task-manager", () => ({
  defineTask: jest.fn(),
}));

// Battery switches the location card reads. Default: nothing in the way.
jest.mock("expo-battery", () => ({
  isBatteryOptimizationEnabledAsync: jest.fn(async () => false),
  isLowPowerModeEnabledAsync: jest.fn(async () => false),
}));

jest.mock("expo-notifications", () => ({
  __esModule: true,
  AndroidImportance: { NONE: 2, LOW: 4, DEFAULT: 5, HIGH: 6 },
  setNotificationHandler: jest.fn(),
  setNotificationChannelAsync: jest.fn(async () => undefined),
  getNotificationChannelAsync: jest.fn(async () => null),
  getPermissionsAsync: jest.fn(async () => ({
    status: "undetermined",
    granted: false,
    canAskAgain: true,
  })),
  requestPermissionsAsync: jest.fn(async () => ({
    status: "undetermined",
    granted: false,
    canAskAgain: true,
  })),
  getDevicePushTokenAsync: jest.fn(async () => ({ type: "android", data: "test-fcm-token" })),
  getAllScheduledNotificationsAsync: jest.fn(async () => []),
  cancelScheduledNotificationAsync: jest.fn(async () => undefined),
  scheduleNotificationAsync: jest.fn(async () => "arrival-test"),
  getLastNotificationResponseAsync: jest.fn(async () => null),
  getLastNotificationResponse: jest.fn(() => null),
  addNotificationReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
  addNotificationResponseReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
  addPushTokenListener: jest.fn(() => ({ remove: jest.fn() })),
}));

// iPhone push asks Firebase for its token (lib/firebaseMessaging.ios.ts, which
// Jest resolves because the preset runs as iOS). No configured Firebase app is
// the default: a build without GoogleService-Info.plist, where push falls back
// to expo-notifications. Tests of the Firebase path mock it themselves.
jest.mock("@react-native-firebase/app", () => ({ getApps: jest.fn(() => []) }));

// Sign in with Apple (components/AppleButton.ios.tsx). Apple's system button
// is native, so it is a labelled Pressable here, and Clerk's flow answers
// "closed the sheet" unless a test says otherwise. So does `signInAsync`, the
// sheet Delete account opens directly (lib/appleReauthorize.ios.ts).
jest.mock("expo-apple-authentication", () => {
  const React = require("react");
  const { Pressable, Text } = require("react-native");
  const AppleAuthenticationButton = ({ onPress }) =>
    React.createElement(
      Pressable,
      { accessibilityRole: "button", accessibilityLabel: "Continue with Apple", onPress },
      React.createElement(Text, null, "Continue with Apple"),
    );
  return {
    __esModule: true,
    AppleAuthenticationButton,
    AppleAuthenticationButtonType: { SIGN_IN: 0, CONTINUE: 1, SIGN_UP: 2 },
    AppleAuthenticationButtonStyle: { WHITE: 0, WHITE_OUTLINE: 1, BLACK: 2 },
    signInAsync: jest.fn(async () => {
      throw Object.assign(new Error("The user canceled the authorization attempt"), {
        code: "ERR_REQUEST_CANCELED",
      });
    }),
  };
});
jest.mock("@clerk/expo/apple", () => ({
  useSignInWithApple: () => ({
    startAppleAuthenticationFlow: jest.fn(async () => ({ createdSessionId: null })),
  }),
}));

// AsyncStorage is native; theme preference persistence uses an in-memory map in tests.
jest.mock("@react-native-async-storage/async-storage", () => {
  const store = new Map();
  return {
    __esModule: true,
    default: {
      getItem: jest.fn(async (key) => (store.has(key) ? store.get(key) : null)),
      setItem: jest.fn(async (key, value) => {
        store.set(key, value);
      }),
      removeItem: jest.fn(async (key) => {
        store.delete(key);
      }),
      clear: jest.fn(async () => {
        store.clear();
      }),
    },
  };
});

// Expo installs `fetch` lazily, on first read, through a getter that also
// requires expo-modules-core. A state update that lands after a test file has
// finished (a store settling a permission read, say) makes React look at the
// global for the first time, the install logs a warning into a console Jest
// has already frozen, and the whole run exits 1 with every test green. Reading
// it once here installs it while the Expo globals still exist.
void globalThis.fetch;
