import { useDesignPreview } from "@/hooks/useDesignPreview";
import { Circle, CircleDot, Clock } from "lucide-react-native";
import { Text, useWindowDimensions, View } from "react-native";
import { Pressable } from "@/components/Pressable";

import { AlertsButton } from "@/components/AlertsButton";
import { ChatButton } from "@/components/ChatButton";
import { EarningAmount } from "@/components/EarningAmount";
import { formatPhp } from "@/lib/api";
import { useThemeColors } from "@/hooks/useTheme";

type Props = {
  /** "review" until Operations approves the account. */
  trip?: boolean;
  offering?: boolean;
  status: "online" | "offline" | "review";
  /** What "review" is called for this account: "Not accredited", "Suspended". */
  reviewLabel?: string;
  /** The rider's own earnings today, or null until read. */
  todayMinor: number | null;
  online: boolean;
  /**
   * Flip online from the top of the map. The only switch while a job hides
   * the bottom panel's, so going offline mid-job stays one tap away (and
   * asks first). Absent before approval.
   */
  onToggleOnline?: () => void;
};

const STATUS_LABEL: Record<Props["status"], string> = {
  online: "Online",
  offline: "Offline",
  review: "In review",
};

/**
 * The top of the map: where the rider stands, what today has paid, and the
 * two ways out to people (support chat and alerts).
 *
 * Floating pills over the map rather than a bar across it, so the city stays
 * visible behind them; each is a solid surface with a border, readable in
 * sunlight over any tile.
 */
export function MapStatusStrip({ trip, offering, status, reviewLabel, todayMinor, online, onToggleOnline }: Props) {
  const preview = useDesignPreview();
  const label = status === "review" && reviewLabel ? reviewLabel : STATUS_LABEL[status];
  const colors = useThemeColors();
  const Icon = status === "online" ? CircleDot : status === "review" ? Clock : Circle;
  const tint = status === "online" ? colors.success : colors.textMuted;

  const { width, fontScale } = useWindowDimensions();
  // Side margins, Chat and Alerts, four gaps, two bordered pills, status icon and two inner gaps.
  const fixedWidth = 32 + 88 + 32 + 52 + 18 + 16;
  // Allow for Online/Offline and Today in Satoshi, plus the formatted amount including separators.
  const amountLength = todayMinor == null ? 0 : formatPhp(todayMinor).length;
  const rowWidth = fixedWidth + (76 + 9 * amountLength) * fontScale;
  // Preserve the compact single-digit layout at standard type on 320 dp phones.
  const compact = width >= 320 && fontScale <= 1 && amountLength <= 5;
  const stacked = todayMinor != null && !compact && width < rowWidth;
  const earnings = todayMinor != null ? (
    <View
      className={
        stacked
          ? "min-h-11 max-w-full flex-row flex-wrap content-center items-center gap-2 self-start rounded-pill border border-outline bg-surface px-3"
          : "h-11 min-w-0 shrink flex-row items-center gap-2 rounded-pill border border-outline bg-surface px-3"
      }
      accessibilityRole="text"
      accessibilityLabel={`Earned today: ${(todayMinor / 100).toFixed(2)} pesos`}
      testID="map-today"
    >
      <Text className="text-caption text-text-secondary">Today</Text>
      <EarningAmount minor={todayMinor} size="body" />
    </View>
  ) : null;

  if (preview) {
    const message = status === "review" ? "Check Account for details" : trip ? "On a trip" :
      offering ? "New delivery offer" : online ? "Waiting for an offer" : "Go online to get offers";
    return (
      <View className={trip ? "flex-row items-center gap-2" : "min-h-16 flex-row items-center gap-2 rounded-card border border-outline bg-surface px-3 py-2"}>
        <Pressable onPress={onToggleOnline} disabled={!onToggleOnline}
          accessibilityRole={onToggleOnline ? "switch" : "text"}
          accessibilityLabel={onToggleOnline ? "Online" : label}
          accessibilityHint={message}
          accessibilityState={onToggleOnline ? { checked: online } : undefined}
          aria-checked={onToggleOnline ? online : undefined}
          className="min-h-11 min-w-0 flex-1 flex-row items-center gap-2" testID="map-status">
          {onToggleOnline ? (
            <View className={online ? "h-[30px] w-[50px] items-end justify-center rounded-pill bg-online px-[3px]" : "h-[30px] w-[50px] justify-center rounded-pill bg-outline px-[3px]"}>
              <View className="h-6 w-6 rounded-pill bg-white" />
            </View>
          ) : <Icon color={tint} size={22} />}
          <View className="min-w-0 flex-1">
            <Text className="text-body-lg font-bold text-text-primary">{label}</Text>
            <Text className="text-caption text-text-secondary">{message}</Text>
          </View>
        </Pressable>
        <ChatButton report={trip} />
        <AlertsButton />
      </View>
    );
  }

  const controls = (
    <View className="flex-row items-center gap-2">
      <Pressable
        onPress={onToggleOnline}
        disabled={!onToggleOnline}
        accessibilityRole={onToggleOnline ? "switch" : "text"}
        accessibilityLabel={onToggleOnline ? "Online" : `Status: ${label}`}
        accessibilityState={onToggleOnline ? { checked: online } : undefined}
        // react-native-web reads only aria-* for state (see OnlineSwitch).
        aria-checked={onToggleOnline ? online : undefined}
        className="h-11 flex-row items-center gap-2 rounded-pill border border-outline bg-surface px-3"
        style={({ pressed }) => (pressed ? { opacity: 0.7 } : undefined)}
        testID="map-status"
      >
        <Icon size={18} color={tint} strokeWidth={2.5} />
        <Text className="text-body font-bold text-text-primary">{label}</Text>
      </Pressable>

      {!stacked ? earnings : null}
      <View className="flex-1" />
      <ChatButton />
      <AlertsButton />
    </View>
  );

  return stacked ? (
    <View className="gap-2">
      {controls}
      {earnings}
    </View>
  ) : controls;
}
