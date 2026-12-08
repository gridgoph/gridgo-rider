import { Platform } from "react-native";

import { loadExpoNotifications } from "@/lib/expoNotifications";
import { offerAlertOrderId, parsePushData } from "@/lib/push";

/**
 * Offer alerts that outlive their offer (gridgo-rider#260).
 *
 * Each re-offer of a job is a new push, and an offer lasts a minute. Left
 * alone, the shade fills with identical "New delivery job" rows; Android then
 * bundles them, and on MIUI the first tap on a bundle only opens it. So once
 * the map has a fresh read, the alerts it makes redundant go: the one whose
 * card is on screen, and any whose offer has ended.
 *
 * Which order a row is for: on iOS the payload says (`trigger.payload`). On
 * Android, FCM draws the row while the app is closed and keeps the payload in
 * the tap intent, so expo-notifications sees only its tag, as
 * `expo-notifications://foreign_notifications?tag=…&id=…`. The server tags an
 * offer's push `dispatch-offer-<orderId>`, which is also its APNs collapse id.
 * A row known by neither is left alone: it may be anything.
 *
 * Absence from a read proves an offer ended only if that read was asked for
 * after the alert arrived: a read held from before (the map's last answer,
 * kept while a new one is on its way) cannot have seen a newer offer, or a
 * newer reservation of the same job under the same tag. So a row is cleared
 * only when the read's request left after the row was posted; a row with no
 * post time is kept.
 */
export const OFFER_PUSH_TAG_PREFIX = "dispatch-offer-";

const FOREIGN_PREFIX = "expo-notifications://foreign_notifications";

/** `postedAt`: when the phone posted the row (phone clock, ms), or null when unknown. */
export type ShadeRow = { identifier: string; data: unknown; payload: unknown; postedAt: number | null };

function decode(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

function tagOf(identifier: string): string | null {
  if (!identifier.startsWith(FOREIGN_PREFIX)) return identifier;
  const query = identifier.split("?")[1] ?? "";
  for (const part of query.split("&")) {
    const [key, value = ""] = part.split("=");
    if (key === "tag") return decode(value);
  }
  return null;
}

/** The job an alert in the shade offers, or null when it is not provably an offer. */
export function shadeOfferOrderId(row: ShadeRow): string | null {
  const fromData = offerAlertOrderId(parsePushData(row.data)) ?? offerAlertOrderId(parsePushData(row.payload));
  if (fromData) return fromData;
  const tag = tagOf(row.identifier);
  return tag?.startsWith(OFFER_PUSH_TAG_PREFIX) && tag.length > OFFER_PUSH_TAG_PREFIX.length
    ? tag.slice(OFFER_PUSH_TAG_PREFIX.length)
    : null;
}

/**
 * Alerts to clear: the shown card's, and those whose offer is no longer live,
 * among the rows the read (asked for at `readSentAt`) can have seen.
 */
export function offerAlertsToDismiss(
  rows: readonly ShadeRow[],
  liveOrderIds: readonly string[],
  shownOrderId: string | null,
  readSentAt: number,
): string[] {
  return rows
    .filter((row) => {
      if (row.postedAt == null || row.postedAt > readSentAt) return false;
      const orderId = shadeOfferOrderId(row);
      return orderId != null && (orderId === shownOrderId || !liveOrderIds.includes(orderId));
    })
    .map((row) => row.identifier);
}

type Presented = {
  date?: unknown;
  request: { identifier: string; content: { data?: unknown }; trigger: unknown };
};

/**
 * When the phone posted a row, in ms. expo-notifications 57 reports it in
 * different units per platform: Android passes `StatusBarNotification.postTime`
 * (ms), iOS `UNNotification.date.timeIntervalSince1970` (seconds).
 */
export function postedAtMs(date: unknown, os: string): number | null {
  if (typeof date !== "number" || !Number.isFinite(date)) return null;
  return os === "ios" ? date * 1000 : date;
}

function toRow(notification: Presented, os: string): ShadeRow {
  const trigger = notification.request.trigger;
  const payload = trigger && typeof trigger === "object" ? (trigger as { payload?: unknown }).payload : undefined;
  const postedAt = postedAtMs(notification.date, os);
  return { identifier: notification.request.identifier, data: notification.request.content.data, payload, postedAt };
}

/**
 * Clear redundant offer alerts. `stillValid` is asked again after the tray
 * lookup, right before anything is dismissed: the app may have left the front,
 * or a newer sweep replaced this one, while the lookup was out. Never throws:
 * without the native module the shade keeps its rows.
 */
export async function dismissOfferAlerts(
  liveOrderIds: readonly string[],
  shownOrderId: string | null,
  readSentAt: number,
  stillValid: () => boolean,
): Promise<void> {
  if (Platform.OS === "web") return;
  const Notifications = loadExpoNotifications();
  if (!Notifications) return;
  try {
    const presented = (await Notifications.getPresentedNotificationsAsync()) as Presented[];
    if (!stillValid()) return;
    const ids = offerAlertsToDismiss(presented.map((row) => toRow(row, Platform.OS)), liveOrderIds, shownOrderId, readSentAt);
    await Promise.all(ids.map((id) => Notifications.dismissNotificationAsync(id).catch(() => undefined)));
  } catch {
    // Expo Go, or a phone that cannot list its notifications.
  }
}
