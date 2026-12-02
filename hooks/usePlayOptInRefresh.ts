import { useEffect } from "react";
import { AppState } from "react-native";

import { usePlayOptIn } from "@/store/playOptIn";

/** Refresh the signed-in rider's Play opt-in steps and report the current install. */
export function usePlayOptInRefresh(userId: string | null): void {
  useEffect(() => {
    if (!userId) return;
    const read = () => void usePlayOptIn.getState().load(userId);
    read();
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "active") read();
    });
    return () => subscription.remove();
  }, [userId]);
}
