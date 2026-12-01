import { WifiOff } from "lucide-react-native";
import { Text, View } from "react-native";

import { SkeletonButton, SkeletonText } from "@/components/Skeleton";
import { useThemeColors } from "@/hooks/useTheme";

type Props = {
  /** The offer read did not reach GRIDGO; it retries on its own. */
  failed: boolean;
};

/**
 * The bottom of the map while a tapped job-offer alert is being opened.
 *
 * It holds the offer sheet's own shape — the countdown bar, the fee, the
 * stops and the two buttons — so the card lands where the rider is already
 * looking instead of the panel jumping. It never says "Waiting for an offer":
 * the rider was told there is one, and that line would read as if it had gone.
 */
export function OfferOpeningPanel({ failed }: Props) {
  const colors = useThemeColors();
  return (
    <View
      className="gap-4 rounded-t-card border border-b-0 border-outline bg-surface px-4 pb-4 pt-3"
      testID="offer-opening-panel"
      accessibilityLiveRegion="polite"
    >
      <View className="gap-1.5">
        <SkeletonText height={6} />
        <Text className="text-overline text-text-secondary">NEW DELIVERY OFFER</Text>
      </View>
      <View className="gap-1">
        <Text className="text-h3 text-text-primary" accessibilityRole="header">
          {failed ? "Your job offer has not opened yet" : "Opening your job offer…"}
        </Text>
        {failed ? (
          <View className="flex-row items-start gap-2">
            <View className="pt-0.5">
              <WifiOff size={16} color={colors.error} strokeWidth={2} />
            </View>
            <Text className="min-w-0 flex-1 text-body text-error">
              GRIDGO could not be reached. Check this phone&apos;s connection. It opens as soon as you are back online.
            </Text>
          </View>
        ) : (
          <Text className="text-body text-text-secondary">Getting your fee, the stops and the countdown from GRIDGO.</Text>
        )}
      </View>
      {failed ? null : (
        <View className="gap-2">
          <SkeletonText width="40%" height={28} />
          <SkeletonText width="70%" />
          <SkeletonText width="55%" />
        </View>
      )}
      <View className="flex-row gap-3">
        <View className="flex-1">
          <SkeletonButton />
        </View>
        <View className="flex-1">
          <SkeletonButton />
        </View>
      </View>
    </View>
  );
}
