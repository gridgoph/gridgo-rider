import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";

/**
 * Whether to say, on the online panel, that this phone would not keep GRIDGO
 * running (`lib/onlineKeepAlive.ts`).
 *
 * Said once per phone: the first refusal shows the line for the rest of that
 * launch, and a later refusal on a later launch does not repeat it. A start
 * that works takes it down, since it is no longer true.
 */

export const KEEP_ALIVE_TOLD_KEY = "gridgo.onlineKeepAliveTold.v1";

type State = { notice: boolean };

export const useOnlineKeepAlive = create<State>(() => ({ notice: false }));

let told: Promise<boolean> | null = null;

function readTold(): Promise<boolean> {
  told ??= AsyncStorage.getItem(KEEP_ALIVE_TOLD_KEY)
    .then((raw) => raw === "1")
    .catch(() => false);
  return told;
}

/** The phone refused the service while GRIDGO was on screen. */
export async function keepAliveRefused(): Promise<void> {
  if (await readTold()) return;
  told = Promise.resolve(true);
  useOnlineKeepAlive.setState({ notice: true });
  AsyncStorage.setItem(KEEP_ALIVE_TOLD_KEY, "1").catch(() => {});
}

/** The service runs: nothing to warn about. */
export function keepAliveRunning(): void {
  if (useOnlineKeepAlive.getState().notice) useOnlineKeepAlive.setState({ notice: false });
}

/** Test seam. */
export function resetOnlineKeepAliveForTests(): void {
  told = null;
  useOnlineKeepAlive.setState({ notice: false });
}
