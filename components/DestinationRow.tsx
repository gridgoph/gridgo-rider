import { Sticker } from "@/components/Sticker";
import { useDesignPreview } from "@/hooks/useDesignPreview";
import { ChevronRight, type LucideIcon } from "lucide-react-native";
import { Text, View } from "react-native";
import { Pressable } from "@/components/Pressable";

import { useThemeColors } from "@/hooks/useTheme";

type Props = {
  icon: LucideIcon;
  sticker?: import("@/constants/riderStickers").RiderSticker;
  label: string;
  /** One line saying what is behind the row. Optional. */
  detail?: string | null;
  compact?: boolean;
  /** Short status on the right, before the chevron — a count, a state. */
  value?: string | null;
  onPress: () => void;
  /** Drop the hairline on the last row of a group. */
  last?: boolean;
};

/**
 * A row that opens somewhere else.
 *
 * Label, chevron, and nothing that looks like a button: a destination is not
 * an action, and styling it as one is how a settings list ends up with five
 * things competing with the screen's real CTA.
 */
export function DestinationRow({
  icon: Icon,
  sticker,
  label,
  detail,
  compact,
  value,
  onPress,
  last = false,
}: Props) {
  const preview = useDesignPreview();
  const colors = useThemeColors();

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={value ? `${label}, ${value}` : label}
      accessibilityHint={detail ?? undefined}
      className={
        last
          ? "min-h-14 flex-row items-center gap-3 p-4"
          : "min-h-14 flex-row items-center gap-3 border-b border-outline-subtle p-4"
      }
      style={({ pressed }) => (pressed ? { opacity: 0.6 } : undefined)}
    >
      {preview && sticker ? <Sticker name={sticker} /> : <Icon size={20} color={colors.textMuted} strokeWidth={2} />}
      <View className="min-w-0 flex-1">
        <Text className={preview ? "text-body-lg font-bold text-text-primary" : "text-body-lg text-text-primary"}>{label}</Text>
        {detail && !compact ? (
          <Text className="mt-0.5 text-caption text-text-muted">{detail}</Text>
        ) : null}
      </View>
      {value ? <Text className="text-body text-text-secondary">{value}</Text> : null}
      <View accessibilityElementsHidden>
        <ChevronRight size={20} color={colors.textMuted} />
      </View>
    </Pressable>
  );
}
