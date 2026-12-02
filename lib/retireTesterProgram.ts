import AsyncStorage from "@react-native-async-storage/async-storage";
import { Platform } from "react-native";

import { loadExpoNotifications } from "@/lib/expoNotifications";

const LEGACY_STORAGE_KEY = "gridgo.rider.testerProgram.v1";
const LEGACY_REMINDER_PREFIX = "gridgo-tester-";

async function cancelLegacyReminders(): Promise<void> {
  if (Platform.OS !== "android" && Platform.OS !== "ios") return;
  const notifications = loadExpoNotifications();
  if (!notifications) return;

  const scheduled = await notifications.getAllScheduledNotificationsAsync();
  await Promise.allSettled(
    scheduled
      .filter(({ identifier }) => identifier.startsWith(LEGACY_REMINDER_PREFIX))
      .map(async ({ identifier }) => notifications.cancelScheduledNotificationAsync(identifier)),
  );
}

/** Clear the retired check-in state and retry any remaining cancellations each launch. */
export async function retireTesterProgram(): Promise<void> {
  await Promise.allSettled([
    cancelLegacyReminders(),
    AsyncStorage.removeItem(LEGACY_STORAGE_KEY),
  ]);
}
