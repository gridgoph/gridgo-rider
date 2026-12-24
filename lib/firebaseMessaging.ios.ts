/**
 * Firebase Cloud Messaging on iPhone.
 *
 * gridgo-api supports both FCM HTTP v1 and direct APNs, while gridgo-rider
 * currently registers FCM tokens on both platforms. On Android that already
 * reaches the phone, because expo-notifications returns an FCM token. On iOS
 * expo-notifications returns the raw APNs token, which FCM cannot address, so
 * the iPhone build asks Firebase for an FCM token instead and the same sender,
 * token type and payload serve both platforms. Firebase maps that token to the
 * APNs token itself, using the APNs key uploaded to the Firebase project.
 *
 * Everything else about push stays with expo-notifications: the permission
 * dialog, the foreground handler and the tap that opens an order.
 *
 * Never imported statically by anything that loads at launch, and never
 * trusted to exist: Expo Go has no Firebase, and a build made without
 * `GoogleService-Info.plist` has the native module but no configured app
 * (`plugins/withIosStoreBuild.js` leaves `FirebaseApp.configure()` out of it).
 * Both answer null, and `store/push.ts` falls back to what it did before.
 */

import type { FirebaseMessaging } from "./firebaseMessaging";

export type { FirebaseMessaging } from "./firebaseMessaging";

type FirebaseAppNative = typeof import("@react-native-firebase/app");
type FirebaseMessagingNative = typeof import("@react-native-firebase/messaging");

let cached: FirebaseMessaging | null | undefined;

async function readFirebaseApnsToken(
  native: FirebaseMessagingNative,
  messaging: ReturnType<FirebaseMessagingNative["getMessaging"]>,
): Promise<string | null> {
  try {
    return await native.getAPNSToken(messaging);
  } catch {
    // Firebase can reject this read before iOS has registered the app.
    return null;
  }
}

export function getFirebaseMessaging(): FirebaseMessaging | null {
  if (cached !== undefined) return cached;
  cached = null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- Must stay lazy: Expo Go has no Firebase.
    const app = require("@react-native-firebase/app") as FirebaseAppNative;
    // No configured app means the build had no GoogleService-Info.plist.
    if (app.getApps().length === 0) return null;
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- Same as above.
    const native = require("@react-native-firebase/messaging") as FirebaseMessagingNative;
    const messaging = native.getMessaging();
    cached = {
      getToken: async (readDeviceApnsToken) => {
        // UIKit's registration flag can survive a relaunch. Firebase needs
        // the APNs token in this process before it can request an FCM token.
        if (!(await readFirebaseApnsToken(native, messaging))) {
          const token = await readDeviceApnsToken();
          await native.setAPNSToken(messaging, token);
        }
        return native.getToken(messaging);
      },
      onTokenRefresh: (listener) => native.onTokenRefresh(messaging, listener),
    };
  } catch {
    cached = null;
  }
  return cached;
}
