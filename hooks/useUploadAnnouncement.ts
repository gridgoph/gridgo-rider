import { useEffect } from "react";
import { AccessibilityInfo, Platform } from "react-native";

export function announceUploadOnIOS(message: string) {
  if (Platform.OS === "ios") {
    AccessibilityInfo.announceForAccessibilityWithOptions(message, { queue: true });
  }
}

/** Android and web use a live region. VoiceOver needs a native announcement. */
export function useUploadAnnouncement(message: string | null) {
  useEffect(() => {
    if (message) announceUploadOnIOS(message);
  }, [message]);
}
