import { useLocalSearchParams, useRouter } from "expo-router";
import { ScrollView, Text, View } from "react-native";

import { InlineNotice } from "@/components/InlineNotice";
import { PrimaryButton } from "@/components/PrimaryButton";
import { Screen } from "@/components/Screen";
import { SecondaryButton } from "@/components/SecondaryButton";
import { Sticker } from "@/components/Sticker";
import { StickyActionBar, StickyActionFallback } from "@/components/StickyActionBar";
import { useDoorWait, useDoorWaitRider } from "@/hooks/useDoorWait";
import { deliveryChatOf, deliveryChatRoute } from "@/lib/deliveryChat";
import { countdownLabel } from "@/lib/dispatchOffer";
import { receiverWord } from "@/lib/groupOrder";

export default function DoorWaitScreen() {
  const riderId = useDoorWaitRider();
  const { orderId, assignment } = useLocalSearchParams<{ orderId?: string; assignment?: string }>();
  if (!riderId || typeof orderId !== "string" || !orderId || typeof assignment !== "string" || !assignment) {
    return <Unavailable />;
  }
  return (
    <DoorWait
      key={JSON.stringify([orderId, riderId, assignment])}
      orderId={orderId}
      riderId={riderId}
      assignment={assignment}
    />
  );
}

function Unavailable() {
  const router = useRouter();
  return (
    <Screen edges={[]}>
      <ScrollView className="flex-1" contentContainerClassName="gg-page gap-6 py-6">
        <InlineNotice tone="neutral" icon="info" title="This wait is no longer available" />
      </ScrollView>
      <StickyActionBar>
        <StickyActionFallback loading={false} label="Back to the map" onBack={() => router.dismissTo("/map")} />
      </StickyActionBar>
    </Screen>
  );
}

function DoorWait({ orderId, riderId, assignment }: { orderId: string; riderId: string; assignment: string }) {
  const router = useRouter();
  const { status, order, seconds, refresh, arrive } = useDoorWait(orderId, riderId, assignment);
  if (status === "gone") return <Unavailable />;

  const who = receiverWord(order);
  const expired = seconds === 0;
  const checking = status === "checking" || status === "arriving";
  const statusLabel = status === "arriving" ? "Recording arrival…" : status === "checking" ? "Checking your arrival…"
    : arrive ? "Arrival not recorded" : "Could not confirm the wait time";
  const contact = () => router.push("/chat");
  const back = () => router.canGoBack() ? router.back() : router.replace("/(tabs)/map");

  let guidance = "Keep the package with you. You can contact GRIDGO at any time.";
  if (expired) guidance = "Keep the package with you. Ask GRIDGO in chat where to bring it.";
  else if (seconds !== null) guidance = `Wait here and try to reach the ${who}. After 5 minutes from arrival, ask GRIDGO what to do.`;
  else if (arrive) guidance = `Record your arrival to let the ${who} know you’re here. Keep the package with you.`;

  return (
    <Screen edges={[]}>
      <ScrollView className="flex-1" contentContainerClassName="gg-page gap-6 py-8">
        <View className="items-center gap-3">
          <Sticker name={expired ? "h-headset" : "clock"} size={72} />
          {seconds === null ? (
            <Text className="text-center text-body-lg font-bold text-text-primary" accessibilityLiveRegion="polite">
              {statusLabel}
            </Text>
          ) : expired ? (
            <Text className="text-center text-display text-text-primary" accessibilityRole="header" accessibilityLiveRegion="polite">
              Time is up
            </Text>
          ) : (
            <Text
              className="text-display text-text-primary"
              style={{ fontVariant: ["tabular-nums"] }}
              accessibilityRole="timer"
              accessibilityLabel={`${seconds} ${seconds === 1 ? "second" : "seconds"} left to wait at the door`}
            >
              {countdownLabel(seconds)}
            </Text>
          )}
          <Text className="text-center text-body-lg text-text-secondary">{guidance}</Text>
        </View>

        {seconds === null && !checking ? (
          <SecondaryButton label="Check again" onPress={() => void refresh()} />
        ) : null}
        {order && deliveryChatOf(order)?.status === "open" ? (
          <SecondaryButton
            sticker="h-chat"
            label={`Message the ${who}`}
            onPress={() => router.push(deliveryChatRoute(order.id))}
          />
        ) : null}
        {arrive ? <SecondaryButton sticker="h-headset" label="Contact GRIDGO" onPress={contact} /> : null}
      </ScrollView>
      <StickyActionBar>
        {arrive ? (
          <PrimaryButton label={`I'm at the ${who}'s door`} size="large" onPress={() => void arrive()} />
        ) : expired ? (
          <PrimaryButton label="Contact GRIDGO" size="large" onPress={contact} />
        ) : (
          <SecondaryButton sticker="h-headset" label="Contact GRIDGO" size="large" onPress={contact} />
        )}
        <SecondaryButton label={order && !arrive ? `The ${who} came` : "Back to proof"} size="large" onPress={back} />
      </StickyActionBar>
    </Screen>
  );
}
