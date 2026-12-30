import { useState } from "react";
import { Modal, Pressable, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Circle } from "react-native-svg";

import { PrimaryButton } from "@/components/PrimaryButton";
import { SecondaryButton } from "@/components/SecondaryButton";
import { Sticker } from "@/components/Sticker";
import { colors } from "@/constants/theme";
import { formatDistanceMetres } from "@/lib/geo";
import { openNavigation, type NavigationHandoff } from "@/lib/mapsNavigation";
import type { NextStop } from "@/lib/tripNav";
import { tripRail, type TripStepKey } from "@/lib/tripSteps";

type GuideProps = {
  atStop: boolean;
  stop: NextStop;
  step: TripStepKey;
  remainingMetres: number | null;
  turns: string[];
  summary: string;
  held: boolean;
  starting: boolean;
  missingHandoff: boolean;
  home: boolean;
};

export function RideGuide({ atStop, stop, step, remainingMetres, turns, summary, held, starting, missingHandoff, home }: GuideProps) {
  const place = stop.kind === "office" ? "GRIDGO Office" : stop.kind === "shop" && home ? "the home printer" : `the ${stop.kind}`;
  const title = missingHandoff ? "Signature needed" : held ? "Pickup on hold" : starting ? "Ready to set off" : atStop ? `You're at ${place}` :
    remainingMetres != null ? `${formatDistanceMetres(remainingMetres)} to ${place}` :
    step === "hand_over" ? `Delivery to ${place}` : step === "check" ? `Pickup at ${place}` : `Ride to ${place}`;
  const detail = missingHandoff ? "Check the handoff before you ride" : held ? "Wait for Operations" : starting ? "Start the delivery when you ride" :
    !atStop ? turns[0] ?? summary :
    step === "check" ? "Finish the pickup steps below" : "Keep the package until handover is recorded";
  // The dots mark real trip stages, never simulated GPS progress.
  const lit = step === "to_shop" ? 1 : step === "check" ? 4 : step === "to_client" ? 6 : 9;
  return (
    <View className="min-h-16 flex-row items-center gap-3 rounded-card bg-inverse-surface px-3 py-2" testID="ride-guide">
      <Svg width={34} height={34} viewBox="0 0 100 100" accessible={false}>
        {Array.from({ length: 9 }, (_, i) => (
          <Circle key={i} cx={15 + i % 3 * 35} cy={15 + Math.floor(i / 3) * 35} r={13}
            fill={i < lit ? colors.light.actionYellow : colors.light.textSecondary} />
        ))}
      </Svg>
      <View className="min-w-0 flex-1">
        <Text className="text-body-lg font-bold text-inverse-ink">{title}</Text>
        <Text numberOfLines={2} className="text-caption text-inverse-ink-muted">{detail}</Text>
      </View>
    </View>
  );
}

export function TicketSteps({ step, held, officePickup, officeDropoff }: {
  step: TripStepKey;
  held: boolean;
  officePickup: boolean;
  officeDropoff: boolean;
}) {
  const steps = tripRail(step, held, officePickup, officeDropoff);
  const current = steps.findIndex(({ key }) => key === step);
  const currentLabel = step === "check" ? "Pick up" : steps[current]?.label;
  return (
    <View className="gap-3" testID="trip-rail" accessible accessibilityRole="progressbar"
      accessibilityValue={{ min: 1, max: steps.length, now: current + 1 }}
      accessibilityLabel={held ? "Pickup on hold" : `Trip progress, ${currentLabel}`}>
      <View className="-mx-4 border-t-2 border-dashed border-accent" />
      <View className="flex-row gap-2">
        {steps.map(({ key, label, status }) => (
          <View key={key} className="min-w-0 flex-1 gap-1">
            <View className={status === "upcoming" ? "h-1 rounded-pill bg-outline" : status === "held" ? "h-1 rounded-pill bg-error" : "h-1 rounded-pill bg-action-yellow"} />
            <Text accessibilityState={{ selected: status === "now" }}
              className={status === "now" || status === "held" ? "text-caption font-bold text-text-primary" : "text-caption text-text-secondary"}>
              {key === "check" ? "Pick up" : label}
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}

/** The map owns these directions. Closing the sheet keeps the same live trip. */
export function TurnSheet({ stop, turns, directions, summary, close }: {
  stop: NextStop; turns: string[]; directions: NavigationHandoff; summary: string | null; close: () => void;
}) {
  const insets = useSafeAreaInsets();
  const [failed, setFailed] = useState(false);
  return (
    <Modal transparent animationType="slide" onRequestClose={close} statusBarTranslucent>
      <View className="flex-1 justify-end bg-scrim" style={{ paddingTop: insets.top + 16 }}>
        <Pressable accessible={false} className="flex-1" onPress={close} />
        <View accessibilityViewIsModal className="max-h-[85%] gap-3 rounded-t-xl bg-surface px-4 pt-4"
          style={{ paddingBottom: insets.bottom + 12, marginLeft: insets.left, marginRight: insets.right }}>
          <Text accessibilityRole="header" className="text-h3 text-text-primary">Ride to {stop.label}</Text>
          <Text className="text-body text-text-secondary">{summary}</Text>
          <ScrollView className="shrink">
            {turns.length ? turns.map((turn, index) => (
              <View className="min-h-12 flex-row items-center gap-2 border-b border-outline-subtle py-2" key={index}>
                <Sticker name={index === turns.length - 1 ? "pin" : "h-navigate"} size={26} />
                <Text className="min-w-0 flex-1 text-body text-text-primary">{turn}</Text>
              </View>
            )) : <Text className="text-body text-text-secondary">No turn list here. Open your maps app for directions.</Text>}
          </ScrollView>
          {failed ? <Text accessibilityRole="alert" className="text-body text-error">Maps could not open. Try again.</Text> : null}
          <PrimaryButton label="Open in Maps" onPress={() => void openNavigation(directions).then(close, () => setFailed(true))} />
          <SecondaryButton label="Close" onPress={close} />
        </View>
      </View>
    </Modal>
  );
}
