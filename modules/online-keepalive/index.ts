import { requireOptionalNativeModule } from "expo";

/**
 * The Android "You're online" service (`android/src/main/java/ph/gridgo/onlinekeepalive`).
 *
 * Null wherever the native side is absent: iOS, web, Expo Go and any build made
 * before this module. Callers treat null as "nothing to run" and change nothing
 * else. Rules: `lib/onlineKeepAlive.ts`.
 */
type OnlineKeepAliveNative = {
  /** Start the service, or update its notice. False when Android refused the start. */
  start(title: string, body: string, channel: string): boolean;
  stop(): void;
  /** In the foreground now: started and not since stopped, by GRIDGO or the phone. */
  isRunning(): boolean;
};

export const OnlineKeepAliveModule = requireOptionalNativeModule<OnlineKeepAliveNative>("OnlineKeepAlive");
