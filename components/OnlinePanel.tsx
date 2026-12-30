import { useDesignPreview } from "@/hooks/useDesignPreview";
import { Circle, CircleDot, TriangleAlert } from "lucide-react-native";
import { Text, View } from "react-native";

import { OnlineSwitch } from "@/components/OnlineSwitch";
import { useThemeColors } from "@/hooks/useTheme";

type Props = {
  online: boolean;
  /** Operations has approved the account; nothing can be offered before. */
  canWork: boolean;
  /** An offer is reserved for this rider while they are offline. */
  offerWaiting: boolean;
  /** "Dispatch opens at 8:00 AM", while GRIDGO is closed. */
  closedLine: string | null;
  /** What happened to the last offer, said once: timed out or declined. */
  lastOutcome: string | null;
  /** Why the offers did not load, with the retry beside it. */
  loadError: string | null;
  /** A Starter rider whose five orders are used: why no offer will come. */
  limitLine?: string | null;
  /** Why this account takes no offers, when it is not simply waiting for review. */
  blockedLine?: string | null;
  /** Said once: this phone would not keep GRIDGO running while online. */
  keepAliveLine?: string | null;
  onToggle: () => void;
};

/**
 * The bottom of the map with no job in hand: whether this rider is online,
 * and the switch that changes it.
 *
 * The switch only changes what this phone shows. GRIDGO's offers follow its
 * own rotation, so an offer can still be reserved for a rider who is offline
 * here — and the panel says so, rather than letting it time out unseen.
 */
export function OnlinePanel({ online, canWork, offerWaiting, closedLine, lastOutcome, loadError, limitLine, blockedLine, keepAliveLine, onToggle }: Props) {
  const preview = useDesignPreview();
  const colors = useThemeColors();
  const title = !canWork ? "Not taking jobs yet" : online ? "You're online" : "You're offline";
  const body = !canWork
    ? blockedLine || "Offers open once Operations approves your account."
    : loadError
      ? loadError
      : limitLine
        ? limitLine
        : online
          ? closedLine
            ? `${closedLine} Offers appear here then.`
            : "Waiting for an offer. It appears here with your fee and a countdown."
          : offerWaiting
            ? "An offer is waiting for you. Go online to see it before it times out."
            : "Go online to get delivery offers on the map.";

  // The preview has one switch, in the header. Keep every exceptional message.
  if (preview && canWork && !lastOutcome && !loadError && !limitLine &&
      !(online ? closedLine || keepAliveLine : offerWaiting)) return null;
  return (
    <View className="gap-2 rounded-t-card border border-b-0 border-outline bg-surface px-4 pb-4 pt-3" testID="online-panel">
      {!preview ? <View className="flex-row items-center gap-3">
        <View className="min-w-0 flex-1 flex-row items-center gap-2">
          {online && canWork ? (
            <CircleDot size={20} color={colors.success} strokeWidth={2.5} />
          ) : (
            <Circle size={20} color={colors.textMuted} strokeWidth={2.5} />
          )}
          <Text className="shrink text-h3 text-text-primary" accessibilityRole="header">
            {title}
          </Text>
        </View>
        <OnlineSwitch online={online && canWork} disabled={!canWork} onToggle={onToggle} />
      </View> : null}
      {lastOutcome ? (
        <Text className="text-body font-bold text-text-primary" accessibilityLiveRegion="polite">
          {lastOutcome}
        </Text>
      ) : null}
      <Text
        className={offerWaiting && !online ? "text-body font-bold text-text-primary" : loadError ? "text-body text-error" : "text-body text-text-secondary"}
      >
        {body}
      </Text>
      {keepAliveLine && online && canWork ? (
        <View className="flex-row items-start gap-2" accessibilityRole="text" testID="keep-alive-line">
          <View className="pt-0.5">
            <TriangleAlert size={16} color={colors.warning} strokeWidth={2.5} />
          </View>
          <Text className="min-w-0 flex-1 text-body text-text-secondary">{keepAliveLine}</Text>
        </View>
      ) : null}
    </View>
  );
}
