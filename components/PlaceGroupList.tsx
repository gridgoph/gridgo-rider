import { X } from "lucide-react-native";
import { Pressable, ScrollView, Text, View } from "react-native";

import { useThemeColors } from "@/hooks/useTheme";

export type PlaceGroupRow = { id: string; name: string; address: string };

/**
 * The shops of one building when there are too many to fan out round the pin
 * on a phone (or the fan would cover another pin): one row each, as its card
 * names it. A row does exactly what tapping that shop's pin does. Same card
 * as a selected shop's, in the same place over the map's foot.
 */
export function PlaceGroupList({
  rows,
  maxHeight,
  onPick,
  onClose,
}: {
  rows: PlaceGroupRow[];
  /** The room between the panels over the map's top and foot. */
  maxHeight: number;
  onPick: (id: string) => void;
  onClose: () => void;
}) {
  const colors = useThemeColors();
  return (
    <View
      testID="place-group-list"
      className="mx-4 mb-3 rounded-card border border-outline bg-surface"
      style={{ maxHeight }}
    >
      <View className="flex-row items-center justify-between pl-4">
        <Text className="text-h3 text-text-primary" accessibilityRole="header">
          {`${rows.length} shops here`}
        </Text>
        <Pressable
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Close the list of shops here"
          className="h-11 w-11 items-center justify-center"
        >
          <X size={20} color={colors.textSecondary} strokeWidth={2} />
        </Pressable>
      </View>
      {/* Shrinks inside the card's maxHeight so the header and Close stay on screen. */}
      <ScrollView className="shrink" keyboardShouldPersistTaps="handled">
        {rows.map((row) => (
          <Pressable
            key={row.id}
            onPress={() => onPick(row.id)}
            accessibilityRole="button"
            accessibilityLabel={`${row.name}, ${row.address}`}
            className="min-h-14 justify-center border-t border-outline-subtle px-4 py-2"
          >
            <Text className="text-body font-bold text-text-primary" numberOfLines={1}>
              {row.name}
            </Text>
            <Text className="text-caption text-text-secondary" numberOfLines={1}>
              {row.address}
            </Text>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}
