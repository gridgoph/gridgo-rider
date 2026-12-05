import { useEffect, useRef, useState } from "react";

import { useApproval } from "@/hooks/useApproval";
import { MISSED_OFFER_LOOKBACK_MS, missedOfferLine, missedOffers } from "@/lib/missedOffers";
import { useActiveTrip } from "@/store/activeTrip";
import { reportMissedOffers, seenOffers } from "@/store/liveOffer";
import { useNotifications } from "@/store/notifications";
import { useIsRiderOnline } from "@/store/riderOnline";
import { useSession } from "@/store/session";

/**
 * Say so when the inbox shows offers that ended without reaching a screen —
 * in the background, during a stalled read, or before this launch
 * (`lib/missedOffers.ts`). Runs whenever the inbox is re-read, which the root
 * alert stream does on every return to the front and every 30 seconds.
 * Only for a rider online and approved: an offline rider is not shown offers,
 * so none was missed.
 */
export function useMissedOffers(): void {
  const userId = useSession((s) => s.user?.id ?? null);
  const online = useIsRiderOnline(userId);
  const canWork = useApproval().canWork;
  const tripOrderId = useActiveTrip((s) => s.order?.id ?? null);
  const items = useNotifications((s) => (s.ownerId === userId ? s.items : null));
  const [sinceMs] = useState(() => Date.now() - MISSED_OFFER_LOOKBACK_MS);
  const reported = useRef(new Set<string>());

  useEffect(() => {
    if (!items || !userId || !online || !canWork || tripOrderId) return;
    const missed = missedOffers({
      items,
      sinceMs,
      nowMs: Date.now(),
      known: seenOffers(),
      reported: reported.current,
      tripOrderId,
    });
    if (!missed.length) return;
    for (const item of missed) reported.current.add(item.id);
    reportMissedOffers(missedOfferLine(missed.length));
  }, [items, userId, online, canWork, tripOrderId, sinceMs]);
}
