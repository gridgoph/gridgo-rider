import { Sticker } from "@/components/Sticker";
import { useDesignPreview } from "@/hooks/useDesignPreview";
import { useRouter, type Href } from "expo-router";
import { memo } from "react";
import { CircleAlert, FileText, MessageSquare, Navigation, Phone, type LucideIcon } from "lucide-react-native";
import { Text, View } from "react-native";
import { Pressable } from "@/components/Pressable";

import { useThemeColors } from "@/hooks/useTheme";
import type { Order } from "@/lib/api";
import { deliveryChatOf, deliveryChatRoute } from "@/lib/deliveryChat";
import { receiverWord } from "@/lib/groupOrder";
import { isHomePrinter } from "@/lib/homePrinter";
import { callWindow, pairOfParty } from "@/lib/orderCalls";
import { openNavigation, type NavigationHandoff } from "@/lib/mapsNavigation";
import { pickupChatOf, pickupChatRoute } from "@/lib/pickupChat";
import { isOfficeDestination, isOfficePickup, type TripStopFields } from "@/lib/tripNav";
import type { TripChatParty } from "@/lib/tripChat";
import { useCall } from "@/store/call";

type Props = {
  trip: Pick<Order, "id" | "state" | "deliveryChat" | "pickupChat" | "groupOrder"> & TripStopFields;
  /** The contact can be different from the destination, especially on hub jobs. */
  party: TripChatParty;
  returning?: boolean;
  /** The hand-off to the rider's maps app; omit to leave Navigate off the bar. */
  directions?: NavigationHandoff | null;
  /** Give the trip actions two rows at large text sizes. */
  wrap?: boolean;
  onTurns?: () => void;
  onDetails?: () => void;
};

/**
 * The people at the stop, a thumb away: navigate there, call, message, and
 * report a problem to Operations (the support chat — the existing route for a
 * problem report). Each a 56pt square with a glyph and a word. A control whose
 * window is closed stays in its place, greyed, rather than moving the others.
 *
 * Memoised: typing on a proof step re-renders the screen around it, and this has nothing new to draw.
 */
export const ContactBar = memo(function ContactBar({ trip, party, returning, directions, wrap, onTurns, onDetails }: Props) {
  const router = useRouter();
  // A group order is handed to its host, the only member calls and chat reach.
  const who = party === "shop" ? (isHomePrinter(trip) ? "the home printer" : "the shop") : `the ${receiverWord(trip)}`;
  const office = party === "shop" ? isOfficePickup(trip) : isOfficeDestination(trip);
  const destination = returning || office ? "GRIDGO Office" : who;
  const chatOpen = party === "shop" ? Boolean(pickupChatOf(trip)) : Boolean(deliveryChatOf(trip));
  const callOpen = callWindow(trip, party).open;

  function call() {
    // An earlier call's ended screen is not this call.
    useCall.getState().clear();
    useCall.getState().arm(trip.id, pairOfParty(party));
    router.push(`/call?orderId=${encodeURIComponent(trip.id)}&pair=${pairOfParty(party)}` as Href);
  }

  const callButton = <QuickAction wrap={wrap} icon={Phone} label="Call" spoken={`Call ${who}`} disabled={!callOpen} onPress={call} />;
  return (
    <View className={wrap ? "flex-row flex-wrap gap-2" : "flex-row gap-2"}>
      {directions !== undefined ? (
        <QuickAction
          wrap={wrap}
          icon={Navigation}
          label={onTurns ? "Turns" : "Navigate"}
          spoken={onTurns ? `Turns to ${destination}` : `Navigate to ${destination} in your maps app`}
          disabled={!directions}
          onPress={onTurns ?? (() => directions && void openNavigation(directions).catch(() => undefined))}
        />
      ) : null}
      {!onDetails ? callButton : null}
      <QuickAction
        wrap={wrap}
        icon={MessageSquare}
        label="Message"
        spoken={`Message ${who}`}
        disabled={!chatOpen}
        onPress={() => router.push(party === "shop" ? pickupChatRoute(trip.id) : deliveryChatRoute(trip.id))}
      />
      {onDetails ? (
        <>
          {callButton}
          <QuickAction wrap={wrap} icon={FileText} label="Details" spoken="Trip details" onPress={onDetails} />
        </>
      ) : <QuickAction
        wrap={wrap}
        icon={CircleAlert}
        label="Problem"
        spoken="Report a problem to GRIDGO Operations"
        onPress={() => router.push("/chat" as Href)}
      />}
    </View>
  );
});

function QuickAction({
  wrap,
  icon: Icon,
  label,
  spoken,
  disabled = false,
  onPress,
}: {
  wrap?: boolean;
  icon: LucideIcon;
  label: string;
  spoken: string;
  disabled?: boolean;
  onPress: () => void;
}) {
  const preview = useDesignPreview();
  const sticker = Icon === Phone ? "h-call" : Icon === MessageSquare ? "h-chat" :
    Icon === Navigation ? "h-navigate" : Icon === FileText ? "h-details" : "h-headset";
  const colors = useThemeColors();
  // Leave room for the gap, then share the remaining width equally.
  const layout = wrap ? "grow basis-[45%]" : "flex-1";
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={spoken}
      accessibilityState={{ disabled }}
      className={
        disabled
          ? `min-h-14 ${layout} items-center justify-center gap-1 rounded-field border border-outline-subtle bg-surface-variant`
          : `min-h-14 ${layout} items-center justify-center gap-1 rounded-field border border-outline bg-surface`
      }
      style={({ pressed }) => (pressed ? { opacity: 0.7 } : undefined)}
    >
      {preview ? (
        <View className={disabled ? "opacity-50" : undefined}><Sticker name={sticker} size={26} /></View>
      ) : <Icon size={20} color={disabled ? colors.textMuted : colors.textPrimary} strokeWidth={2} />}
      <Text className={disabled ? "text-caption text-text-muted" : "text-caption font-bold text-text-primary"}>
        {label}
      </Text>
    </Pressable>
  );
}
