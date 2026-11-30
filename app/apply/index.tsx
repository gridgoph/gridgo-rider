import { Redirect } from "expo-router";

import { SessionWait } from "@/components/SessionWait";
import { useApplyGate } from "@/hooks/useApplyGate";
import { applyScreenFor } from "@/lib/riderOnboarding";
import { useRiderApply } from "@/store/riderApply";
import { useSession } from "@/store/session";

/**
 * Where a signed-in rider's application stands, said as a screen: documents
 * still to add, waiting on Operations, a document sent back, or approved.
 */
export default function ApplyIndex() {
  const user = useSession((s) => s.user);
  const gate = useApplyGate();
  const application = useRiderApply((s) => s.application);

  if (!user) return <Redirect href="/apply/about" />;
  if (gate === "unknown") return <SessionWait tone="in" role="rider" />;
  if (gate === "approved_unseen") return <Redirect href="/apply/approved" />;
  const screen = applyScreenFor(application);
  if (screen === "documents") return <Redirect href="/apply/documents" />;
  if (screen) return <Redirect href="/apply/status" />;
  return <Redirect href="/(tabs)/map" />;
}
