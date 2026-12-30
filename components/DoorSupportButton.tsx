import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useRef, useState } from "react";

import { PrimaryButton } from "@/components/PrimaryButton";
import { SecondaryButton } from "@/components/SecondaryButton";
import { useReadVersion } from "@/hooks/useReadVersion";
import { openSupportChatThread } from "@/lib/api";
import { chatThreadRoute, isChatThreadId } from "@/lib/chatThreads";
import { useSession } from "@/store/session";

/** Open the rider's unsent Operations draft. A tap never posts a message. */
export function DoorSupportButton({ primary = false, large = false }: { primary?: boolean; large?: boolean }) {
  const router = useRouter();
  const riderId = useSession(s => s.user?.id);
  const nextRead = useReadVersion();
  const busy = useRef(false);
  const [state, set] = useState<"idle" | "opening" | "failed">("idle");

  useFocusEffect(useCallback(() => {
    if (!riderId) return;
    busy.current = false;
    set("idle");
    return () => { nextRead(); };
  }, [nextRead, riderId]));

  async function open() {
    if (busy.current || !riderId) return;
    busy.current = true;
    set("opening");
    const current = nextRead();
    try {
      const { thread } = await openSupportChatThread();
      if (!current()) return;
      if (!isChatThreadId(thread?.id) || thread.partyUserId !== riderId || thread.partyRole !== "rider") {
        set("failed");
        return;
      }
      router.push(chatThreadRoute(thread.id));
      set("idle");
    } catch {
      if (current()) set("failed");
    } finally {
      if (current()) busy.current = false;
    }
  }

  const label = state === "failed" ? "Try contacting GRIDGO again" : state === "opening" ? "Opening chat…" : "Contact GRIDGO";
  const props = { label, disabled: !riderId || state === "opening", onPress: () => void open() };
  return primary ? <PrimaryButton {...props} size="large" /> :
    <SecondaryButton {...props} size={large ? "large" : "default"} sticker="h-headset" />;
}
