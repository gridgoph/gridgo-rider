/**
 * The iPhone build's Firebase token source (`lib/firebaseMessaging.ios.ts`).
 *
 * What it must never do is throw: Expo Go has no Firebase, and a build made
 * without GoogleService-Info.plist has the module but no configured app. Both
 * must read as "no Firebase", so push falls back to what it did before.
 */

type Loaded = typeof import("../firebaseMessaging.ios");

const getApps = jest.fn<unknown[], []>(() => []);
const messagingInstance = { name: "messaging" };
const native = {
  getMessaging: jest.fn(() => messagingInstance),
  isDeviceRegisteredForRemoteMessages: jest.fn(() => false),
  registerDeviceForRemoteMessages: jest.fn(async () => undefined),
  getAPNSToken: jest.fn<Promise<string | null>, []>(),
  setAPNSToken: jest.fn<Promise<void>, [typeof messagingInstance, string]>(),
  getToken: jest.fn(async () => "fcm-ios-token"),
  onTokenRefresh: jest.fn(() => () => undefined),
};

function load(): Loaded {
  let loaded: Loaded | undefined;
  jest.isolateModules(() => {
    jest.doMock("@react-native-firebase/app", () => ({ getApps }));
    jest.doMock("@react-native-firebase/messaging", () => native);
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- Loaded inside isolateModules on purpose.
    loaded = require("../firebaseMessaging.ios") as Loaded;
  });
  return loaded!;
}

beforeEach(() => {
  jest.clearAllMocks();
  native.getAPNSToken.mockReset();
  getApps.mockReturnValue([]);
});

it("is absent when the build has no configured Firebase app", () => {
  expect(load().getFirebaseMessaging()).toBeNull();
  expect(native.getMessaging).not.toHaveBeenCalled();
});

it("is absent, not thrown, when the native module will not load", () => {
  getApps.mockImplementation(() => {
    throw new Error("Native module RNFBAppModule not found");
  });
  expect(load().getFirebaseMessaging()).toBeNull();
});

it("waits for Firebase to receive this launch's APNs token before asking for FCM", async () => {
  getApps.mockReturnValue([{ name: "[DEFAULT]" }]);
  native.isDeviceRegisteredForRemoteMessages.mockReturnValue(true);
  native.getAPNSToken.mockResolvedValueOnce(null);
  const apnsToken = "a".repeat(64);
  let firebaseToken: string | null = null;
  native.setAPNSToken.mockImplementationOnce(async (_messaging, token) => {
    await Promise.resolve();
    firebaseToken = token;
  });
  native.getToken.mockImplementationOnce(async () => {
    if (firebaseToken !== apnsToken) {
      throw new Error("No APNS token specified before fetching FCM Token");
    }
    return "fcm-ios-token";
  });

  const firebase = load().getFirebaseMessaging();
  await expect(firebase?.getToken(async () => apnsToken)).resolves.toBe("fcm-ios-token");
  expect(native.getAPNSToken).toHaveBeenCalledWith(messagingInstance);
});

it("uses Firebase's APNs token when it already has one", async () => {
  getApps.mockReturnValue([{ name: "[DEFAULT]" }]);
  native.isDeviceRegisteredForRemoteMessages.mockReturnValue(true);
  native.getAPNSToken.mockResolvedValueOnce("b".repeat(64));
  const readApnsToken = jest.fn(async () => "c".repeat(64));

  await expect(load().getFirebaseMessaging()?.getToken(readApnsToken)).resolves.toBe("fcm-ios-token");
  expect(readApnsToken).not.toHaveBeenCalled();
  expect(native.setAPNSToken).not.toHaveBeenCalled();
});

it("passes Apple's registration refusal through unchanged", async () => {
  getApps.mockReturnValue([{ name: "[DEFAULT]" }]);
  native.isDeviceRegisteredForRemoteMessages.mockReturnValue(false);
  native.getAPNSToken.mockRejectedValueOnce(new Error("unregistered"));
  const refusal = new Error("no valid aps-environment entitlement string found for application");
  native.registerDeviceForRemoteMessages.mockRejectedValueOnce(new Error("Firebase registration failed"));

  await expect(load().getFirebaseMessaging()?.getToken(async () => { throw refusal; })).rejects.toBe(refusal);
  expect(native.setAPNSToken).not.toHaveBeenCalled();
  expect(native.getToken).not.toHaveBeenCalled();
});

it("passes token refreshes through", () => {
  getApps.mockReturnValue([{ name: "[DEFAULT]" }]);
  const listener = jest.fn();
  load().getFirebaseMessaging()?.onTokenRefresh(listener);
  expect(native.onTokenRefresh).toHaveBeenCalledWith(messagingInstance, listener);
});
