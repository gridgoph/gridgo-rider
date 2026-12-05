import AsyncStorage from "@react-native-async-storage/async-storage";
import Constants from "expo-constants";
import { useEffect } from "react";
import { AppState } from "react-native";

import { installChannel } from "@/lib/buildDistribution";
import { loadPlayUpdate } from "@/lib/playUpdate";
import { canInterruptTrip, useActiveTrip } from "@/store/activeTrip";
import { useSession } from "@/store/session";
import { offerNeedsTheScreen, useLiveOffer } from "@/store/liveOffer";
import { presentPlayRestart } from "@/store/playRestart";
import { useRiderOnline } from "@/store/riderOnline";
import { currentApproval } from "@/hooks/useApproval";

const CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000;
// A newly installed version gets its own first check, even within four hours.
const CHECK_KEY = `gridgo:play-update-check:${Constants.expoConfig?.android?.versionCode ?? 0}`;

/**
 * Unknown trip state is not permission to interrupt a rider's job, and a job
 * offer on screen is never interrupted either (gridgo-rider#248).
 */
function canInterruptRider(): boolean {
  const session = useSession.getState();
  return session.hydrated && !session.loading && !session.sessionWait &&
    !offerNeedsTheScreen(useLiveOffer.getState()) &&
    canInterruptTrip(session.user?.id ?? null);
}

/**
 * Play's consent screen is a native hand-off nothing can draw over and that
 * cannot step aside, so it is never started while the rider is waiting for
 * work: online, approved and between jobs (review of gridgo-rider#250). An
 * offer could arrive under it at any moment. It starts once they go offline.
 */
function riderWaitingForWork(): boolean {
  const userId = useSession.getState().user?.id ?? null;
  if (!userId || !useRiderOnline.getState().online[userId]) return false;
  return currentApproval().canWork && useActiveTrip.getState().order == null;
}

/**
 * Play owns consent and download. GRIDGO only asks before restarting — in an
 * in-app notice that steps aside for a job offer, never a native alert
 * (`store/playRestart.ts`).
 */
export function usePlayUpdateCheck(ready: boolean): void {
  useEffect(() => {
    if (!ready || installChannel() !== "play") return;
    useActiveTrip.getState().syncAppState(AppState.currentState);

    let disposed = false;
    let checking = false;
    let lastCheck: number | null = null;
    let downloaded = false;
    let prompted = false;
    let nativeSubscription: { remove(): void } | undefined;
    let updates: ReturnType<typeof loadPlayUpdate> = null;

    function promptRestart() {
      if (disposed || !downloaded || prompted || AppState.currentState !== "active" || !canInterruptRider()) return;
      prompted = true;
      presentPlayRestart("Update ready", "Restart to finish updating.", [
        { text: "Later", style: "cancel" },
        {
          text: "Restart now",
          onPress: () => {
            // A dispatch may have arrived since this prompt was drawn.
            if (disposed || AppState.currentState !== "active") return;
            if (!canInterruptRider()) {
              prompted = false;
              return;
            }
            void updates?.completeUpdate().catch(() => undefined);
          },
        },
      ]);
    }

    async function check() {
      if (disposed || checking || AppState.currentState !== "active" || !canInterruptRider()) return;
      // Not even a read while waiting for work: a read can lead straight to Play's consent
      // screen, and the four-hour throttle must not be spent on a check that cannot act.
      if (!downloaded && riderWaitingForWork()) return;
      checking = true;
      try {
        if (lastCheck === null) {
          const saved = await AsyncStorage.getItem(CHECK_KEY);
          const value = saved === null ? NaN : Number(saved);
          if (Number.isFinite(value)) lastCheck = value;
        }
        if (disposed || !canInterruptRider()) return;
        const now = Date.now();
        if (lastCheck !== null && now >= lastCheck && now - lastCheck < CHECK_INTERVAL_MS) return;
        // Record attempts too: unavailable Play and failures must not loop.
        lastCheck = now;
        await AsyncStorage.setItem(CHECK_KEY, String(now));
        if (disposed || !canInterruptRider()) return;
        if (!updates) {
          updates = loadPlayUpdate();
          nativeSubscription = updates?.addListener("downloaded", () => {
            downloaded = true;
            promptRestart();
          });
        }
        if (!updates) return;
        const info = await updates.checkForUpdate();
        if (disposed) return;
        if (info.downloaded) {
          downloaded = true;
          promptRestart();
        } else if (
          info.available &&
          info.flexibleAllowed &&
          AppState.currentState === "active" &&
          canInterruptRider() &&
          !riderWaitingForWork()
        ) {
          await updates.startFlexibleUpdate();
        }
      } catch {
        // Offline, not owned by Play, Expo Go, or a cancelled/failed update:
        // none of these should interrupt the app or open another store page.
      } finally {
        checking = false;
      }
    }

    void check();
    const subscription = AppState.addEventListener("change", (state) => {
      useActiveTrip.getState().syncAppState(state);
      if (state === "active") {
        promptRestart();
        void check();
      }
    });
    // Keep the download and throttle alive while a job comes and goes. Once
    // it leaves the rider, offer the pending restart without another Play read.
    const resume = () => {
      promptRestart();
      void check();
    };
    const unsubscribeTrip = useActiveTrip.subscribe(resume);
    const unsubscribeSession = useSession.subscribe(resume);
    // Likewise once the rider stops waiting for work.
    const unsubscribeOnline = useRiderOnline.subscribe(resume);
    // And once a job offer has left the screen.
    const unsubscribeOffer = useLiveOffer.subscribe((next, previous) => {
      if (offerNeedsTheScreen(previous) && !offerNeedsTheScreen(next)) resume();
    });
    return () => {
      disposed = true;
      subscription.remove();
      nativeSubscription?.remove();
      unsubscribeTrip();
      unsubscribeSession();
      unsubscribeOffer();
      unsubscribeOnline();
    };
  }, [ready]);
}
