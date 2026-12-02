import { Bell, BellOff } from "lucide-react-native";
import { Linking, Platform, Text, View } from "react-native";

import { SecondaryButton } from "@/components/SecondaryButton";
import { useThemeColors } from "@/hooks/useTheme";
import { pushOffer, pushOfferCopy } from "@/lib/push";
import { usePush } from "@/store/push";
import { isSignedIn, useSession } from "@/store/session";

/**
 * The invitation to turn on phone alerts.
 *
 * This card and the explainer sheet (`app/push-permission.tsx`) are the only
 * things in the app that can raise the system permission dialog. Android 13+
 * treats a second refusal as permanent, so firing it cold on first launch —
 * before a rider has read what it is for — spends the ask on a stranger.
 * Instead each states what will arrive; the dialog follows a deliberate tap
 * and nothing else.
 *
 * The card is the recovery after the sheet's "Not now": it is drawn on Active
 * (where launch lands), Offers and Alerts for as long as notifications are off.
 *
 * Refusal is a first-class outcome. Nothing is blocked, no screen changes, and
 * Alerts keeps every update: the card simply becomes a pointer to the phone's
 * own settings, which is the only place a blocked permission can be taken back.
 *
 * A `SecondaryButton`, never the yellow one: the primary action on any screen
 * this appears on belongs to the job, not to a notification setting.
 */
type Props = {
  /**
   * Which side carries the gap to the rest of the screen.
   *
   * The card owns its own margin rather than sitting in a wrapper, because it
   * draws nothing most of the time — a wrapper would leave empty page on every
   * phone that has already granted permission, which is all of them after the
   * first tap.
   */
  spacing?: "above" | "below";
};

export function PushEnableCard({ spacing }: Props) {
  const colors = useThemeColors();
  const supported = usePush((s) => s.supported);
  const permission = usePush((s) => s.permission);
  const busy = usePush((s) => s.busy);
  const error = usePush((s) => s.error);
  const enable = usePush((s) => s.enable);
  const registerIfGranted = usePush((s) => s.registerIfGranted);
  const channel = usePush((s) => s.channel);
  const openChannelSettings = usePush((s) => s.openChannelSettings);
  const signedIn = isSignedIn(useSession((s) => s.user));

  const offer = pushOffer({ supported, signedIn, permission, failed: Boolean(error), channel });
  if (offer === "hidden") return null;

  const copy = pushOfferCopy(offer, signedIn);
  const busyLabel = Platform.OS === "ios" && offer === "retry" ? "Trying again…" : "Asking…";

  return (
    <View
      className={
        spacing === "above"
          ? "gg-panel mt-6 gap-3"
          : spacing === "below"
            ? "gg-panel mb-6 gap-3"
            : "gg-panel gap-3"
      }
    >
      <View className="flex-row items-center gap-2">
        {offer === "silent" || offer === "muted" ? (
          <BellOff size={18} color={colors.warning} />
        ) : (
          <Bell size={18} color={colors.textSecondary} />
        )}
        <Text className="text-body-lg font-medium text-text-primary">{copy.title}</Text>
      </View>
      <Text className="text-body text-text-secondary">{copy.body}</Text>
      <SecondaryButton
        label={busy ? busyLabel : copy.action}
        disabled={busy}
        onPress={() => {
          // Permission is on but the channel is quiet. Only its own settings
          // screen can change that; coming back re-reads it on resume.
          if (offer === "silent" || offer === "muted") {
            void openChannelSettings();
            return;
          }
          if (offer === "settings") {
            // Only the OS can undo a blocked permission, so this is an honest
            // handover rather than a dialog the app cannot actually raise.
            void Linking.openSettings();
            return;
          }
          // Permission is already granted in the retry case, so asking again
          // would raise nothing; what failed was the registration.
          if (offer === "retry") {
            void registerIfGranted();
            return;
          }
          void enable();
        }}
      />
    </View>
  );
}
