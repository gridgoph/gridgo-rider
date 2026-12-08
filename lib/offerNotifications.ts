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
 */
export const OFFER_PUSH_TAG_PREFIX = "dispatch-offer-";

const FOREIGN_PREFIX = "expo-notifications://foreign_notifications";

export type ShadeRow = { identifier: string; data: unknown; payload: unknown };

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

/** Alerts to clear: the shown card's, and those whose offer is no longer live. */
export function offerAlertsToDismiss(
  rows: readonly ShadeRow[],
  liveOrderIds: readonly string[],
  shownOrderId: string | null,
): string[] {
  return rows
    .filter((row) => {
      const orderId = shadeOfferOrderId(row);
      return orderId != null && (orderId === shownOrderId || !liveOrderIds.includes(orderId));
    })
    .map((row) => row.identifier);
}

type Presented = {
  request: { identifier: string; content: { data?: unknown }; trigger: unknown };
};

function toRow(notification: Presented): ShadeRow {
  const trigger = notification.request.trigger;
  const payload = trigger && typeof trigger === "object" ? (trigger as { payload?: unknown }).payload : undefined;
  return { identifier: notification.request.identifier, data: notification.request.content.data, payload };
}

/** Clear redundant offer alerts. Never throws: without the native module the shade keeps its rows. */
export async function dismissOfferAlerts(liveOrderIds: readonly string[], shownOrderId: string | null): Promise<void> {
  if (Platform.OS === "web") return;
  const Notifications = loadExpoNotifications();
  if (!Notifications) return;
  try {
    const presented = (await Notifications.getPresentedNotificationsAsync()) as Presented[];
    const ids = offerAlertsToDismiss(presented.map(toRow), liveOrderIds, shownOrderId);
    await Promise.all(ids.map((id) => Notifications.dismissNotificationAsync(id).catch(() => undefined)));
  } catch {
    // Expo Go, or a phone that cannot list its notifications.
  }
}
