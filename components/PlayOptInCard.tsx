import { router } from "expo-router";
import { ChevronRight, Rocket, X } from "lucide-react-native";
import { useEffect } from "react";
import { Text, View } from "react-native";
import { Pressable } from "@/components/Pressable";

import { useThemeColors } from "@/hooks/useTheme";
import { optInCardVisible, PLAY_OPTIN_COPY, PLAY_OPTIN_ROUTE } from "@/lib/playOptIn";
import { playOptInInstall, usePlayOptIn } from "@/store/playOptIn";
import { useSession } from "@/store/session";

/**
 * The Play opt-in invitation on Jobs, for eligible Android APK installs.
 */
export function PlayOptInCard() {
  const colors = useThemeColors();
  const userId = useSession((s) => s.user?.id ?? null);
  const optIn = usePlayOptIn((s) => s.owner === userId ? s.state : null);
  const closed = usePlayOptIn((s) => s.closed);
  const visible = optInCardVisible(optIn, playOptInInstall(), closed);

  useEffect(() => {
    if (visible) usePlayOptIn.getState().shown();
  }, [visible]);

  if (!visible) return null;

  return (
    <View className="gg-card-flush flex-row items-center" testID="play-optin-card">
      <Pressable
        onPress={() => {
          usePlayOptIn.getState().tapped();
          router.push(`${PLAY_OPTIN_ROUTE}?from=card`);
        }}
        accessibilityRole="button"
        accessibilityLabel={PLAY_OPTIN_COPY}
        className="min-w-0 flex-1 flex-row items-center gap-3 py-3 pl-4"
        style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
      >
        <View className="items-center justify-center rounded-pill bg-surface-variant" style={{ width: 36, height: 36 }}>
          <Rocket size={18} color={colors.textPrimary} strokeWidth={2} />
        </View>
        <View className="min-w-0 flex-1">
          <Text className="text-body font-bold text-text-primary" numberOfLines={1}>
            Help us launch GRIDGO on Play
          </Text>
          <Text className="text-caption text-text-secondary" numberOfLines={1}>
            Become a tester
          </Text>
        </View>
        <ChevronRight size={18} color={colors.textMuted} strokeWidth={2} />
      </Pressable>
      <Pressable
        onPress={() => usePlayOptIn.getState().dismiss()}
        accessibilityRole="button"
        accessibilityLabel="Not now"
        className="gg-touch items-center justify-center"
        style={({ pressed }) => ({ width: 44, height: 44, marginRight: 4, opacity: pressed ? 0.6 : 1 })}
      >
        <X size={18} color={colors.textMuted} strokeWidth={2} />
      </Pressable>
    </View>
  );
}
