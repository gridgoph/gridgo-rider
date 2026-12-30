import { DeliveryTicket, deliverySummary } from "@/components/DeliveryTicket";
import { TicketSteps, TurnSheet } from "@/components/RideGuide";
import { Sticker } from "@/components/Sticker";
import { useDesignPreview } from "@/hooks/useDesignPreview";
import { useRouter } from "expo-router";
import { useState, type ReactNode } from "react";
import { ChevronDown, ChevronRight, CircleAlert, CircleCheck, CircleX, Clock, TriangleAlert } from "lucide-react-native";
import { Pressable, ScrollView, Text, useWindowDimensions, View } from "react-native";

import { ContactBar } from "@/components/ContactBar";
import { BackupReceiverRow } from "@/components/BackupReceiverRow";
import { EarningAmount } from "@/components/EarningAmount";
import { GroupArrivalEstimate } from "@/components/GroupArrivalEstimate";
import { GroupOrderTag } from "@/components/GroupOrderTag";
import { HomePickupNote } from "@/components/HomePickupNote";
import { useGroupBackup } from "@/hooks/useGroupBackup";
import { groupOrderOf } from "@/lib/groupOrder";
import { isHomePrinter } from "@/lib/homePrinter";
import { PrimaryButton } from "@/components/PrimaryButton";
import { SecondaryButton } from "@/components/SecondaryButton";
import { TripActionNotice } from "@/components/TripActionNotice";
import { useThemeColors } from "@/hooks/useTheme";
import type { Order } from "@/lib/api";
import { positionLabel, type LocationFreshness } from "@/lib/locationFreshness";
import { navigationHandoff } from "@/lib/mapsNavigation";
import { signOffPrompt, owesSignOff, type TripPhase } from "@/lib/riderOrder";
import type { TripChatParty } from "@/lib/tripChat";
import { tripDestination, type NextStop } from "@/lib/tripNav";
import type { CashStage } from "@/lib/cash";
import { tripStepNote, type TripStepAction, type TripStepKey } from "@/lib/tripSteps";
import { useTripAction } from "@/store/tripActions";

type Props = {
  trip: Order;
  turns?: string[];
  controls?: ReactNode;
  phase: TripPhase;
  missingHandoff?: boolean;
  step: TripStepKey | "done";
  action: TripStepAction;
  /** Map space below the measured rail and above the home indicator. */
  maxHeight?: number;
  /** Where the rider rides next, or null once nothing is left to ride to. */
  stop: NextStop | null;
  /** "2.4 km · 9 min", or a state such as "Waiting for GPS". */
  routeSummary: string | null;
  /** How old the position on the map is (`classifyLocation`); never a dot without its age. */
  position?: LocationFreshness | null;
  busy: boolean;
  error: string | null;
  onAction: () => void;
  onDone: () => void;
  /** Where a cash job's money stands; `none` for every other job. */
  cash?: CashStage;
  /** The map router's road time to the next stop, when it has one. */
  routeSeconds?: number | null;
};

/**
 * The job in hand, under the thumb, over the map.
 *
 * Three things, in this order: where the rider is going and what happens
 * there; the people and tools for that stop (navigate, call, message, report a
 * problem); and the one yellow button that moves the trip on. Everything else
 * about the job — artwork, specs, history — is one tap away on Trip details,
 * so this panel stays short enough to leave the map readable.
 */
export function TripPanel({
  trip,
  phase,
  step,
  action,
  missingHandoff = false,
  maxHeight,
  stop,
  routeSummary,
  position = null,
  busy,
  error,
  onAction,
  onDone,
  cash = "none",
  routeSeconds = null,
  turns = [],
  controls,
}: Props) {
  const preview = useDesignPreview();
  const [turnKey, setTurnKey] = useState<string | null>(null);
  const router = useRouter();
  const { width, fontScale } = useWindowDimensions();
  const [actionBottom, setActionBottom] = useState(0);
  const colors = useThemeColors();
  const note = missingHandoff ? null : tripStepNote(trip, phase, step, cash);
  const reviewing = action.kind === "refresh";
  const signOff = !reviewing && !missingHandoff && owesSignOff(trip) ? signOffPrompt(trip) : null;
  const backup = useGroupBackup(reviewing || step === "done" ? null : trip);
  const backupOpen = backup.load.status === "ready" && backup.load.backup.unlocked;
  // Set off, sent from its sheet: still recording after the sheet has gone.
  const setOff = useTripAction(trip.id, "start");
  const saving = busy || setOff?.status === "pending";

  const sheet = preview
    ? "gap-3 rounded-t-xl border border-b-0 border-outline bg-surface p-4"
    : "gap-4 rounded-t-card border border-b-0 border-outline bg-surface px-4 pb-4 pt-4";
  if (step === "done") {
    const summary = deliverySummary(trip, cash);
    if (preview) return <DeliveryTicket summary={summary} onDone={onDone} />;
    return (
      <View className={sheet} testID="trip-panel">
        <View className="flex-row items-center gap-2" accessibilityRole="alert">
          <CircleCheck size={22} color={colors.success} strokeWidth={2} />
          <Text className="text-h3 text-text-primary">{note}</Text>
        </View>
        {/* A cash no-show earns nothing yet: the fare follows the client's repayment. */}
        {summary.earnedMinor == null ? null : (
          <View className="gap-1">
            <Text className="text-caption text-text-secondary">You earned</Text>
            <EarningAmount minor={summary.earnedMinor} size="h1" className="self-start" />
          </View>
        )}
        <PrimaryButton label="Back to the map" onPress={onDone} size="large" />
      </View>
    );
  }

  const officePickup = trip.activeTrip?.kind === "redelivery";
  const party: TripChatParty = stop?.cardKind === "pickup" ? "shop" : "client";
  const directions = stop?.point ? navigationHandoff(stop.point) : null;

  const routeKey = `${trip.id}:${step}:${directions?.primary}`;
  const held = phase === "pickup_blocked";
  const details = () => router.push({ pathname: "/trip/details", params: { orderId: trip.id } });
  const label = action.kind === "none" ? "" :
    preview && action.kind === "open" && action.route === "/trip/pickup" && stop?.kind === "shop" && !isHomePrinter(trip)
      ? "Check with the shop"
      : preview && (action.kind === "arrive_shop" || action.kind === "arrive_destination")
        ? action.label.replace("I'm", "I am") : action.label;

  // Four columns share the panel width after borders, padding and three gaps.
  const columnWidth = (width - 34 - 3 * 8) / 4;
  const panel = (
    <View className={sheet} testID="trip-panel">
      <View className={preview ? "flex-row items-center gap-3" : undefined}>
        {preview && stop ? <Sticker name={stop.kind === "shop" ? "store" : "pin"} size={40} /> : null}
        <View className={preview ? "min-w-0 flex-1 gap-1" : "gap-1"}>
          {stop ? (
            <>
              <Text className="text-caption text-text-secondary">
                {stop.cardKind === "pickup"
                  ? isHomePrinter(trip)
                    ? "Pick up at a home printer"
                    : "Pick up at"
                  : stop.kind === "office"
                    ? stop.returning ? "Return to" : "Drop off at"
                    : "Deliver to"}
              </Text>
              <Text className={preview ? "text-body-lg font-bold text-text-primary" : "text-h3 text-text-primary"} numberOfLines={2}>
                {stop.label}
              </Text>
            </>
          ) : null}
          {officePickup ? <Text className="text-body text-text-secondary">Prepaid redelivery · No cash to collect</Text> : null}
          {routeSummary ? <Text className="text-body text-text-secondary">{routeSummary}</Text> : null}
          {position ? <PositionAge position={position} /> : null}
          {note && (!preview || cash !== "none" || step === "check" || step === "hand_over" || phase === "start_delivery") ? <Text className="text-body text-text-secondary">{note}</Text> : null}
          {groupOrderOf(trip) ? (
            <View className="mt-1">
              <GroupOrderTag order={trip} variant="compact" />
            </View>
          ) : null}
        </View>
      </View>
      {preview && !reviewing ? <TicketSteps step={step} held={held} officePickup={officePickup} officeDropoff={tripDestination(trip).kind === "office"} /> : null}

      {/* A home printer's door: the pin is on the map, and this says it is someone's home. */}
      {stop?.kind === "shop" ? <HomePickupNote order={trip} /> : null}

      {/* Group order only. On the way: one tap tells the group. At the door, or once open: the backup. */}
      {!reviewing && step === "to_client" ? <GroupArrivalEstimate order={trip} routeSeconds={routeSeconds} /> : null}
      {!reviewing && (step === "hand_over" || backupOpen) ? (
        <BackupReceiverRow order={trip} load={backup.load} onRetry={() => void backup.refresh()} />
      ) : null}

      {signOff ? (
        <View className="gap-1 rounded-field border-2 border-accent p-3">
          <Text className="text-caption text-text-secondary">{officePickup ? "Say this to office staff before you ride" : "Say this to the shop before you ride"}</Text>
          <Text className="text-body-lg font-bold text-text-primary">{signOff}</Text>
        </View>
      ) : null}

      <ContactBar
        trip={trip}
        party={party}
        returning={stop?.returning}
        directions={phase === "pickup_blocked" || (reviewing && !stop) ? undefined : directions}
        onTurns={preview && !held ? () => setTurnKey(routeKey) : undefined}
        onDetails={preview ? details : undefined}
        wrap={columnWidth < 56 * fontScale}
      />

      {!reviewing && phase === "start_delivery" ? <TripActionNotice orderId={trip.id} step="start" office={officePickup} onRetry={onAction} /> : null}

      {error ? (
        <View className="flex-row items-start gap-2" accessibilityRole="alert">
          <View className="pt-0.5">
            <CircleAlert size={16} color={colors.error} strokeWidth={2} />
          </View>
          <Text className="min-w-0 flex-1 text-body text-error">{error}</Text>
        </View>
      ) : null}

      {preview ? controls : null}
      <View
        testID="trip-action"
        onLayout={({ nativeEvent: { layout } }) => setActionBottom(layout.y + layout.height)}
      >
        {action.kind === "none" ? (
          <SecondaryButton label="Open my alerts" onPress={() => router.push("/alerts")} size="large" />
        ) : (
          <PrimaryButton label={saving ? reviewing ? "Checking…" : "Saving…" : label} onPress={onAction} disabled={saving} size="large" />
        )}
      </View>

      {preview ? null : <Pressable
        onPress={details}
        accessibilityRole="button"
        accessibilityLabel="Trip details"
        accessibilityHint="Opens the job, its artwork and its history"
        className="min-h-11 flex-row items-center justify-between"
        testID="trip-details-link"
      >
        <Text className="text-body font-bold text-text-primary">Trip details</Text>
        <ChevronRight size={20} color={colors.textSecondary} strokeWidth={2} />
      </Pressable>}
    </View>
  );

  return (
    <>
      {preview && turnKey === routeKey && directions && stop && !held ? (
        <TurnSheet turns={turns} summary={routeSummary} stop={stop} directions={directions} close={() => setTurnKey(null)} />
      ) : null}
      <TripScroll key={`${trip.id}:${step}`} maxHeight={maxHeight} actionBottom={actionBottom}>
        {panel}
      </TripScroll>
    </>
  );
}

/** Keep scrolling local to the panel. A new stop opens at the top. */
function TripScroll({ children, maxHeight, actionBottom }: {
  children: ReactNode;
  maxHeight?: number;
  actionBottom: number;
}) {
  const colors = useThemeColors();
  const [offset, setOffset] = useState(0);
  const more = maxHeight != null && maxHeight > 0 && actionBottom > maxHeight + offset;
  return (
    <View>
      <ScrollView
        testID="trip-scroll"
        style={{ maxHeight }}
        onScroll={(event) => setOffset(event.nativeEvent.contentOffset.y)}
        scrollEventThrottle={64}
      >
        {children}
      </ScrollView>
      {more ? (
        <View
          pointerEvents="none"
          className="absolute inset-x-0 bottom-0 flex-row items-center justify-center gap-2 border-t border-outline bg-surface py-2"
        >
          <Text className="text-caption font-bold text-text-primary">Scroll for more</Text>
          <ChevronDown size={18} color={colors.textPrimary} />
        </View>
      ) : null}
    </View>
  );
}

const POSITION_ICONS = {
  "circle-check": CircleCheck,
  "triangle-alert": TriangleAlert,
  clock: Clock,
  "circle-x": CircleX,
} as const;

/**
 * The fix's age beside the route it feeds. Icon + words + colour, so a stale
 * position reads in grayscale; the words stay on text tokens because the
 * warning hue fails contrast as small text on a Light surface.
 */
function PositionAge({ position }: { position: LocationFreshness }) {
  const preview = useDesignPreview();
  const colors = useThemeColors();
  const Icon = POSITION_ICONS[position.icon];
  const tint =
    position.tone === "success" ? colors.success : position.tone === "warning" ? colors.warning : colors.textMuted;
  const degraded = position.level === "stale" || position.level === "off";
  return (
    <View
      className="flex-row items-start gap-2"
      testID="trip-position-age"
      accessibilityRole={degraded ? "alert" : "text"}
      accessibilityLiveRegion={degraded ? "polite" : "none"}
    >
      <View className="pt-0.5">
        <Icon size={16} color={tint} strokeWidth={2} />
      </View>
      <View className="min-w-0 flex-1">
        <Text className={degraded ? "text-body font-bold text-text-primary" : "text-body text-text-secondary"}>
          {positionLabel(position, preview)}
        </Text>
        {degraded && position.detail ? (
          <Text className="text-body text-text-secondary">{position.detail}</Text>
        ) : null}
      </View>
    </View>
  );
}
