import { RefreshCw } from "lucide-react-native";
import { StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SecondaryButton } from "@/components/SecondaryButton";
import { useThemeColors } from "@/hooks/useTheme";
import { offerNeedsTheScreen, useLiveOffer } from "@/store/liveOffer";
import { answerPlayRestart, usePlayRestart } from "@/store/playRestart";

/**
 * The Play build's restart question, drawn in the app so it can step aside
 * (review of gridgo-rider#250). While a job offer is on screen or on its way
 * there it is not drawn at all; it comes back, unanswered, once the offer has
 * gone. Both buttons are secondary: the screen underneath keeps its own one
 * primary action.
 */
export function PlayRestartNotice() {
  const prompt = usePlayRestart((s) => s.prompt);
  const offerUp = useLiveOffer(offerNeedsTheScreen);
  const insets = useSafeAreaInsets();
  const colors = useThemeColors();

  if (!prompt || offerUp) return null;

  return (
    <View pointerEvents="box-none" style={[StyleSheet.absoluteFill, { paddingTop: insets.top + 8 }]}>
      <View
        className="mx-4 gap-3 rounded-card border border-outline bg-surface p-4"
        accessibilityLiveRegion="polite"
        testID="play-restart-notice"
      >
        <View className="flex-row gap-3">
          <RefreshCw size={20} color={colors.info} strokeWidth={2} />
          <View className="min-w-0 flex-1">
            <Text className="text-body font-bold text-text-primary">{prompt.title}</Text>
            <Text className="text-body text-text-secondary">{prompt.message}</Text>
          </View>
        </View>
        <View className="flex-row gap-3">
          {prompt.buttons.map((button, index) => (
            <View key={button.text} className="flex-1">
              <SecondaryButton label={button.text} onPress={() => answerPlayRestart(index)} />
            </View>
          ))}
        </View>
      </View>
    </View>
  );
}
