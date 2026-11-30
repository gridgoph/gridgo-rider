import type { ReactNode } from "react";
import { Text, View } from "react-native";

/**
 * "YOUR WELCOME PERK" — the commission-free week, on a dark card in both
 * themes so it reads as an offer and never as a button. Its overline is the
 * brand yellow, which on this card is a label, not a call to action.
 */
export function PerkCard({ title, body, children }: { title?: string; body: string; children?: ReactNode }) {
  return (
    <View className="gap-3 rounded-card bg-inverse-surface p-5" accessibilityRole="summary">
      <Text className="text-overline font-bold text-inverse-label">YOUR WELCOME PERK</Text>
      {title ? <Text className="text-h2 text-inverse-ink">{title}</Text> : null}
      <Text className="text-body-lg text-inverse-ink-muted">{body}</Text>
      {children}
    </View>
  );
}
