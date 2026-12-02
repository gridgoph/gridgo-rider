import { useRouter } from "expo-router";
import { CircleCheck, TriangleAlert } from "lucide-react-native";
import { Text, View } from "react-native";

import { SecondaryButton } from "@/components/SecondaryButton";
import { useThemeColors } from "@/hooks/useTheme";
import type { StarterBanner as Banner } from "@/lib/riderStarter";

/**
 * Five small bars, one per starter order: filled for each one used. Ink, not
 * yellow — it is a count, not the screen's action — and the sentence beside
 * it says the same number, so nothing rests on the bars alone.
 */
function StarterMeter({ used, limit }: { used: number; limit: number }) {
  return (
    <View
      className="min-w-0 flex-1 flex-row gap-1"
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={`${limit - used} of ${limit} starter orders left`}
      accessibilityValue={{ min: 0, max: limit, now: used }}
    >
      {Array.from({ length: limit }, (_, index) => (
        <View
          key={index}
          className={index < used ? "h-1.5 flex-1 rounded-pill bg-accent" : "h-1.5 flex-1 rounded-pill bg-outline"}
        />
      ))}
    </View>
  );
}

/**
 * The map home's banner for a Starter rider (gridgo-api#508): how many of
 * the five starter orders are left, and the one move that lifts the limit.
 * A review in progress or a re-upload request takes its place, in the same
 * card. Status is icon + words + colour, so it reads in greyscale.
 */
export function StarterBanner({ banner }: { banner: Banner }) {
  const router = useRouter();
  const colors = useThemeColors();
  const warning = banner.tone === "warning";
  const { standing } = banner;

  return (
    <View
      className={
        warning
          ? "mx-4 mb-3 gap-3 rounded-card border border-warning bg-surface p-4"
          : "mx-4 mb-3 gap-3 rounded-card border border-outline bg-surface p-4"
      }
      testID="starter-banner"
    >
      <View className="flex-row items-center justify-between gap-3">
        <StarterMeter used={standing.jobsUsed} limit={standing.jobsLimit} />
        <Text className="text-caption text-text-muted">{`${standing.jobsUsed} of ${standing.jobsLimit} used`}</Text>
      </View>
      <View className="gap-1">
        <View className="flex-row items-start gap-2">
          <View style={{ marginTop: 3 }}>
            {warning ? (
              <TriangleAlert size={18} color={colors.warning} strokeWidth={2.25} />
            ) : (
              <CircleCheck size={18} color={colors.success} strokeWidth={2.25} />
            )}
          </View>
          <Text className="min-w-0 flex-1 text-body-lg font-bold text-text-primary" accessibilityRole="header">
            {banner.title}
          </Text>
        </View>
        <Text className="text-body text-text-secondary">{banner.body}</Text>
      </View>
      {banner.quote ? (
        <View className="gap-1 rounded-field bg-surface-variant p-3">
          <Text className="text-overline font-bold text-text-muted">FROM GRIDGO OPS</Text>
          <Text className="text-body text-text-primary">{`"${banner.quote}"`}</Text>
        </View>
      ) : null}
      {banner.action ? (
        <SecondaryButton label={banner.action.label} onPress={() => router.push(banner.action!.route)} />
      ) : null}
    </View>
  );
}
