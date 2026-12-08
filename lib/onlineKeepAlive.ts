import type { Order } from "@/lib/api";
import { shouldShareLocation } from "@/lib/riderOrder";

/**
 * Keeping GRIDGO running while the rider is Online (gridgo-rider#260).
 *
 * On a small Android phone the system closed the rider app about 4 seconds
 * after it left the screen, so an Online rider met each offer as a push, then
 * a cold start, inside the offer's countdown. While the rider is Online with no
 * job in hand, Android runs `modules/online-keepalive`: a foreground service
 * with one quiet, ongoing notice and nothing else — no location, no reads, no
 * timers. It only keeps the process alive, so an offer shows at once when the
 * rider comes back. Offers are read exactly as before.
 *
 * On a tracked job the trip's location service (`lib/tripLocationTask.ts`)
 * already keeps GRIDGO running with its own notice, so it owns the job and
 * this one steps aside: never two notices at once.
 *
 * iOS and web have no such service; nothing changes there.
 *
 * Pure, so the rules are tested without a phone. `hooks/useOnlineKeepAlive.ts`
 * applies them.
 */

export type KeepAliveInput = {
  /** The signed-in rider, or null. */
  userId: string | null;
  /** Suspended or removed by GRIDGO. */
  held: boolean;
  /** Approved, or an active Starter: the same gate as offers. */
  canWork: boolean;
  /** The Online switch for this account. */
  online: boolean;
  order: Pick<Order, "riderId" | "state"> | null;
};

/** The trip's location service owns this stretch: the same window it tracks. */
export function tripOwnsForeground({ userId, order }: Pick<KeepAliveInput, "userId" | "order">): boolean {
  return Boolean(userId && order && order.riderId === userId && shouldShareLocation(order.state));
}

/** Whether the "You're online" service should be running now. */
export function wantsOnlineKeepAlive(input: KeepAliveInput): boolean {
  if (!input.userId || input.held || !input.canWork || !input.online) return false;
  return !tripOwnsForeground(input);
}

/** The notice Android shows for as long as the service runs. */
export const ONLINE_NOTICE = {
  title: "You're online",
  body: "New delivery jobs arrive here. Go offline in GRIDGO to stop.",
  channel: "Online status",
} as const;

/** Said once, on the online panel, when this phone would not run the service. */
export const KEEP_ALIVE_REFUSED_LINE = "This phone may close GRIDGO in the background, so jobs can arrive late while the app is closed.";
