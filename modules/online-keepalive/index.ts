import { requireOptionalNativeModule } from "expo";

/**
 * The Android "You're online" service (`android/src/main/java/ph/gridgo/onlinekeepalive`).
 *
 * Null wherever the native side is absent: iOS, web, Expo Go and any build made
 * before this module. Callers treat null as "nothing to run" and change nothing
 * else. Rules: `lib/onlineKeepAlive.ts`.
 */
type OnlineKeepAliveNative = {
  /**
   * Start the service, or update its notice. Resolves true only once Android
   * has promoted it to the foreground; false when Android refused the start
   * or the promotion. `adoptChannelSuffix` names the trip location task, whose
   * notice this one replaces in place during a hand-back.
   */
  start(title: string, body: string, channel: string, adoptChannelSuffix: string): Promise<boolean>;
  /** Stop it; held natively until a pending promotion has happened. */
  stop(): void;
  /** In the foreground now: promoted and not since stopped, by GRIDGO or the phone. */
  isRunning(): boolean;
};

export const OnlineKeepAliveModule = requireOptionalNativeModule<OnlineKeepAliveNative>("OnlineKeepAlive");
