import { Sticker } from "@/components/Sticker";
import { useDesignPreview } from "@/hooks/useDesignPreview";
import { ArtworkPanel } from "@/components/ArtworkPanel";
import { ProductionSpecifications } from "@/components/ProductionSpecifications";
import { useFocusEffect, useRouter, type Href } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { Dimensions, RefreshControl, ScrollView, Text, View } from "react-native";

import { MissedCallCard } from "@/components/MissedCallCard";
import { ApprovalNotice } from "@/components/ApprovalNotice";
import { DeliveryPart } from "@/components/DeliveryPart";
import { DeliveryPinDetails } from "@/components/DeliveryPinDetails";
import { EmptyState } from "@/components/EmptyState";
import { ForcedByGridgo } from "@/components/ForcedByGridgo";
import { CashReturnNotice } from "@/components/CashReturnNotice";
import { InlineNotice } from "@/components/InlineNotice";
import { GroupOrderTag } from "@/components/GroupOrderTag";
import { JobHeader } from "@/components/JobHeader";
import { JobTitle } from "@/components/JobTitle";
import { Screen } from "@/components/Screen";
import { ActiveTripSkeleton } from "@/components/SkeletonScreens";
import { LocationHealthCard } from "@/components/LocationHealthCard";
import { LocationSharingBanner } from "@/components/LocationSharingBanner";
import { NextStopCard } from "@/components/NextStopCard";
import { NavigateButton } from "@/components/NavigateButton";
import { SecondaryButton } from "@/components/SecondaryButton";
import { LiveTripPayRows } from "@/components/LiveTripPayRows";
import { RiderPayRows } from "@/components/RiderPayRows";
import { TripMap } from "@/components/TripMap";
import { TripActionNotice, useMissingHandoff } from "@/components/TripActionNotice";
import { TripContacts } from "@/components/TripContacts";
import { TripTimeline } from "@/components/TripTimeline";
import { useOrderCalls } from "@/hooks/useOrderCalls";
import { useRiderAction } from "@/hooks/useRiderAction";
import { useTripMapGuidance } from "@/hooks/useTripMapGuidance";
import { useThemeColors } from "@/hooks/useTheme";
import * as api from "@/lib/api";
import { callWindow, latestMissedCall, pairOfParty, partyOfPair } from "@/lib/orderCalls";
import type { TripChatParty } from "@/lib/tripChat";
import { useLocationHealth } from "@/hooks/useLocationHealth";
import { jobProgress } from "@/lib/jobProgress";
import { checklistSummary } from "@/lib/pickupChecklist";
import { useApproval } from "@/hooks/useApproval";
import {
  issueWindowLabel,
  orderStateChip,
  owesSignOff,
  primaryActionLabel,
  signOffPrompt,
  zoneLabel,
} from "@/lib/riderOrder";
import { ridersPack } from "@/lib/shopHandover";
import { tripLocationAudience, tripShop } from "@/lib/tripNav";
import { useActiveTrip } from "@/store/activeTrip";
import { useCall } from "@/store/call";
import { useSession } from "@/store/session";
import { HomePickupNote } from "@/components/HomePickupNote";
import { homeExactPickup } from "@/lib/homePrinter";

/**
 * Map height on the trip screen.
 *
 * Most of the screen, because a rider on the road is reading the map and
 * glancing at the job, not the other way round. At 268 it was a strip: enough
 * to see a line, not enough to see the turn coming, and too small to pinch
 * without fighting the page scrolling underneath it.
 *
 * Bounded so it cannot swallow the whole screen on a tall phone — the job's
 * next action has to stay reachable without scrolling.
 */
const MAP_HEIGHT = Math.min(520, Math.max(320, Math.round(Dimensions.get("window").height * 0.52)));

/**
 * The trip in hand, in full: pushed from the map's trip panel ("Trip
 * details"). The map carries the route and the step; this is everything else
 * about the job — both stops, contacts, location health, specs, artwork and
 * history. It used to be the Active tab, before the map became home (#180).
 *
 * Reading order is the order a rider needs it in: both stops and the step that
 * gets it done, then where you are going right now and how far, then the map,
 * then what the job is, then its history. Every proof step is its own pushed screen, so this screen never
 * grows a second yellow button and never asks for anything.
 *
 * Two states outrank the ladder, and both replace the step rather than sitting
 * beside it: a failed pickup check, where there is no next step until
 * Operations says so, and the spoken sign-off, which the rider owes the
 * supplier before the wheels turn.
 */
export default function TripDetailsScreen() {
  const preview = useDesignPreview();
  const router = useRouter();
  const colors = useThemeColors();
  const user = useSession((s) => s.user);

  const trip = useActiveTrip((s) => s.order);
  const loaded = useActiveTrip((s) => s.loaded);
  const tripError = useActiveTrip((s) => s.error);
  const refreshTrip = useActiveTrip((s) => s.refresh);

  const [refreshing, setRefreshing] = useState(false);
  const [focused, setFocused] = useState(true);
  const [issueWindowHours, setIssueWindowHours] = useState<number | null>(null);

  const approval = useApproval();
  const { phase, heading, destination, cash, returnReview, reloadCash, cashError } = useRiderAction();
  const returning = returnReview || cash === "returned";
  const shop = trip ? tripShop(trip) : null;

  const needsGps = focused && Boolean(trip) && phase !== "complete" && phase !== "idle";
  const { map, freshness, sharing, statusLabel } = useTripMapGuidance(trip, heading?.point ?? null, needsGps);
  const audience = trip ? tripLocationAudience(trip) : null;
  // Read only while the job is tracked and this tab is in front of the rider.
  const locationHealth = useLocationHealth({
    enabled: focused && approval.canWork && audience != null,
    watcher: audience ?? "client",
  });
  const locationBlocked = locationHealth.issues.some((issue) => issue.severity === "blocking");

  // The issue window is one global setting Operations can change without a
  // release, so the length is read rather than written into the copy.
  useEffect(() => {
    let cancelled = false;
    void api
      .getSettings()
      .then((settings) => {
        if (!cancelled) setIssueWindowHours(settings.issueWindowHours);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const reload = useCallback(
    async (mode: "load" | "refresh" = "load") => {
      await refreshTrip(user?.id ?? null, mode);
    },
    [refreshTrip, user?.id],
  );

  /*
    `refreshing` belongs to the pull gesture and nothing else. Driving it from
    the focus effect spun the pull-to-refresh control every time the rider
    tapped this tab — a spinner appearing over the title, under a thumb that
    never pulled anything. The re-fetch on focus still happens; it just does it
    quietly, behind the trip already on screen.
  */
  const pullToRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await reload("refresh");
    } finally {
      setRefreshing(false);
    }
  }, [reload]);

  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      void reload("refresh");
      return () => setFocused(false);
    }, [reload]),
  );

  function openPrimary() {
    if (!trip) return;
    const params = { orderId: trip.id };
    switch (phase) {
      case "pickup_checks":
        router.push({ pathname: "/trip/pickup", params });
        return;
      case "pickup_pack":
        router.push({ pathname: "/trip/pack", params });
        return;
      case "pickup_sign":
        router.push({ pathname: "/trip/handoff", params });
        return;
      case "start_delivery":
        router.push({ pathname: "/trip/start", params });
        return;
      case "delivery_proof":
        router.push({ pathname: "/trip/delivery", params });
        return;
      default:
    }
  }

  const chip = trip ? orderStateChip(trip) : null;
  const officePickup = shop?.kind === "office";
  const officeDropoff = destination?.kind === "office";
  const cta = officePickup && phase === "pickup_checks" ? "Start the pickup check"
    : officePickup && phase === "pickup_sign" ? "Get the handoff signature"
    : primaryActionLabel(phase, officeDropoff);
  const missingHandoff = useMissingHandoff(phase === "start_delivery" ? trip?.id ?? null : null);
  const signOff = trip && !missingHandoff && owesSignOff(trip) ? signOffPrompt(trip) : null;
  // Calls ride beside the conversations: the same two people, a narrower window.
  const clientCall = callWindow(trip, "client");
  const shopCall = callWindow(trip, "shop");
  const calls = useOrderCalls(trip?.id ?? null, approval.canWork && (clientCall.open || shopCall.open));
  const dismissedMissed = useCall((s) => s.dismissedMissed);
  const missed = latestMissedCall(calls, dismissedMissed);
  const missedCall = missed && callWindow(trip, partyOfPair(missed.call.pair)).open ? missed : null;

  function call(party: TripChatParty) {
    if (!trip) return;
    // An earlier call's ended screen is not this call.
    useCall.getState().clear();
    useCall.getState().arm(trip.id, pairOfParty(party));
    router.push(`/call?orderId=${encodeURIComponent(trip.id)}&pair=${pairOfParty(party)}` as Href);
  }

  return (
    <Screen edges={[]}>
      <ScrollView
        className="flex-1"
        contentContainerClassName="gg-page gap-6 pb-8 pt-4"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void pullToRefresh()}
            tintColor={colors.textMuted}
          />
        }
      >
        {!approval.canWork ? <ApprovalNotice /> : null}

        {approval.canWork ? (
          <>
            {tripError ? (
              <InlineNotice
                tone="error"
                icon="circle-x"
                title="Your trip did not load"
                body={tripError}
                actionLabel="Try again"
                onAction={() => void reload()}
              />
            ) : null}

            {!loaded && !trip ? <ActiveTripSkeleton /> : null}

            {loaded && !trip && !tripError ? (
              <EmptyState
                icon="trip"
                title="No job in hand"
                body="Go online on the map and accept an offer. Its route, stops and steps appear there."
                actionLabel="Back to the map"
                onAction={() => router.replace("/(tabs)/map")}
              />
            ) : null}
          </>
        ) : null}

        {trip && approval.canWork ? (
          <>
            {/*
              Where it is collected, where it goes, the one step that is next,
              and that step's move — above everything else (#163). Transport
              refused is the step refused with it: no move is offered while a
              failed check is with Operations.
            */}
            {returning ? (
              <CashReturnNotice
                order={trip}
                stage={cash}
                error={cashError}
                onRefresh={() => { void reloadCash(); void reload("refresh"); }}
              />
            ) : <JobHeader
              pickup={shop?.label ?? "Shop"}
              officePickup={officePickup}
              dropoff={destination?.label ?? "Client"}
              progress={jobProgress(trip, phase)}
              action={cta ? { label: cta, onPress: openPrimary } : null}
            >
              {phase === "start_delivery" ? (
                <TripActionNotice orderId={trip.id} step="start" office={officePickup} onRetry={openPrimary} />
              ) : null}
              {officePickup && phase === "pickup_checks" ? (
                <InlineNotice
                  tone="info"
                  icon="info"
                  title="Prepaid redelivery"
                  body="Run all six checks at GRIDGO Office. No cash to pay or collect."
                />
              ) : phase === "pickup_checks" && ridersPack(trip) ? (
                <InlineNotice
                  tone="info"
                  icon="info"
                  title="Check it before it is packed"
                  body="At the shop, count and check every piece unpacked, together with the shop. Then they pack it in front of you, you photograph it, and they sign."
                />
              ) : phase === "pickup_checks" ? (
                <InlineNotice
                  tone="info"
                  icon="info"
                  title="Check together at the shop"
                  body="Travel to the supplier, then run all six pickup checks together at the counter. Keep the package there until every check passes."
                />
              ) : null}

              {phase === "pickup_pack" ? (
                <InlineNotice
                  tone="info"
                  icon="info"
                  title="Watch them pack it"
                  body={officePickup ? "Watch office staff pack the pieces you checked, then photograph the package." : "Your check is recorded. Stay at the counter while the shop packs the pieces you checked, then photograph the packed job."}
                />
              ) : null}

              {phase === "pickup_sign" ? (
                <InlineNotice
                  tone="info"
                  icon="info"
                  title={officePickup ? "Office staff sign next" : "The shop signs next"}
                  body={officePickup ? "Ask the person handing you the package to sign before you carry it." : "The packed photo is saved. Hand your phone to the shop to sign — then the package is yours to carry."}
                />
              ) : null}

              {phase === "pickup_blocked" ? (
                <InlineNotice
                  tone="error"
                  icon="circle-x"
                  title="Pickup blocked. Operations has been alerted."
                  body={officePickup ? "Leave the package at GRIDGO Office and wait for Operations." : `${checklistSummary(trip) ?? "A pickup check failed."} GRIDGO has logged it against the supplier and raised it with Operations and the founder. Leave the package at the shop and wait — you will get an alert here with what to do next.`}
                />
              ) : null}

              {phase === "complete" ? (
                <InlineNotice
                  tone="success"
                  icon="circle-check"
                  title={officeDropoff ? "Dropped off at GRIDGO Office" : "Delivered"}
                  body={officeDropoff ? "Your part is done." : `The client has ${issueWindowLabel(issueWindowHours)} to raise an issue. Nothing else is needed from you.`}
                  actionLabel="Back to the map"
                  onAction={() => router.replace("/(tabs)/map")}
                />
              ) : null}

              {/*
                The trained sign-off, for as long as it is owed. Not a phase: no
                server record clears it, and a step only this phone could tick
                would sit there forever.
              */}
              {signOff ? (
                <View className="gap-3 rounded-card border-2 border-accent bg-surface p-4">
                  <Text className="text-overline text-text-muted">
                    {officePickup ? "SAY THIS TO OFFICE STAFF BEFORE YOU RIDE" : "SAY THIS TO THE SUPPLIER BEFORE YOU RIDE"}
                  </Text>
                  <Text className="text-h3 text-text-primary">{signOff}</Text>
                  <SecondaryButton
                    label="Show me the checkpoint again"
                    onPress={() =>
                      router.push({ pathname: "/trip/sign-off", params: { orderId: trip.id } })
                    }
                  />
                </View>
              ) : null}
            </JobHeader>}

            <GroupOrderTag order={trip} />

            {/* Time-sensitive, so above the route: they may still be waiting. */}
            {missedCall ? (
              <MissedCallCard
                missed={missedCall}
                onCallBack={() => {
                  useCall.getState().dismissMissed(missedCall.call.id);
                  call(partyOfPair(missedCall.call.pair));
                }}
                onDismiss={() => useCall.getState().dismissMissed(missedCall.call.id)}
              />
            ) : null}

            {/* Above the route: until this is fixed, nobody sees the rider move. */}
            {audience ? (
              <LocationHealthCard
                issues={locationHealth.issues}
                watcher={audience}
                onFix={(fix) => void locationHealth.fix(fix)}
              />
            ) : null}

            {heading ? (
              <NextStopCard
                kind={heading.cardKind}
                heading={heading.heading}
                address={heading.label}
                overline={heading.overline}
                routeSummary={map.navSummary}
                zone={heading.returning ? null : zoneLabel(trip.zone)}
              >
                {/* A home printer: someone's home, with the printer's own landmark. */}
                {heading.kind === "shop" && homeExactPickup(trip) ? <HomePickupNote order={trip} /> : null}
                {/* On the way to the door: who meets the rider and what the client said. */}
                {heading.kind === "client" ? (
                  <View className="border-t border-outline-subtle pt-3">
                    <DeliveryPinDetails order={trip} />
                  </View>
                ) : null}
                {/* Held at the counter, the rider is already where Maps would send them. */}
                {phase !== "pickup_blocked" ? (
                  <NavigateButton order={trip} stopKind={heading.cardKind} returning={heading.returning} />
                ) : null}
              </NextStopCard>
            ) : null}

            {!returning ? <TripContacts trip={trip} onCall={call} /> : null}

            {/* Still at the shop: the drop-off details wait here until that leg. */}
            {heading?.kind !== "client" && destination?.kind === "client" ? (
              <View className="gg-card gap-3">
                <Text className="text-overline text-text-muted">AT THE DROP-OFF</Text>
                <DeliveryPinDetails order={trip} />
              </View>
            ) : null}

            {/*
              A picture of the trip with one control on it. A map inside a
              scrolling page can never really be panned — the page underneath
              claims the drag, and a rider trying to look one street ahead
              scrolls the job instead — so the card does not pretend to be
              driveable. Expand opens it where the gesture is unambiguous.
            */}
            <View style={{ height: MAP_HEIGHT }}>
              <TripMap
                pickup={shop?.point ?? null}
                dropoff={destination?.point ?? null}
                pickupLabel={shop?.label ?? "Shop"}
                dropoffLabel={destination?.label ?? "Client"}
                pickupKind={shop?.kind ?? "shop"}
                dropoffKind={destination?.kind === "office" ? "office" : "client"}
                focus={heading?.cardKind ?? null}
                returning={heading?.returning}
                {...map}
                navTitle={heading?.navTitle ?? null}
                onExpand={() =>
                  router.push({ pathname: "/trip/map", params: { orderId: trip.id } })
                }
              />
            </View>

            {statusLabel ? (
              <Text className="text-caption text-text-muted">
                {statusLabel} Follow the addresses below.
              </Text>
            ) : null}

            <LocationSharingBanner
              sharing={sharing}
              // The card above already says location is off, with the fix.
              freshness={locationBlocked && freshness?.level === "off" ? null : freshness}
              audience={audience}
            />

            {/* The job itself — reference, not the headline. */}
            <View className="gap-3">
              <JobTitle title={trip.title} chip={returning ? null : chip} />

              <DeliveryPart order={trip} />

              <ForcedByGridgo order={trip} />

              <View className="gap-3">
                <ProductionSpecifications order={trip} />
                {returning ? null : preview && phase !== "complete" && phase !== "idle" ? (
                  <LiveTripPayRows order={trip} focused={focused} />
                ) : (
                  <RiderPayRows order={trip} label="You earn" last />
                )}
              </View>
            </View>

            <View className="gap-3">
              {preview ? (
                <View className="flex-row items-center gap-2">
                  <Sticker name="photo" size={30} />
                  <Text accessibilityRole="header" className="min-w-0 flex-1 text-body-lg font-bold text-text-primary">Artwork and references</Text>
                </View>
              ) : <Text className="text-overline text-text-muted">ARTWORK AND REFERENCES</Text>}
              <ArtworkPanel order={trip} />
            </View>

            <View className="gap-3">
              {preview ? (
                <View className="flex-row items-center gap-2">
                  <Sticker name="clock" size={30} />
                  <Text accessibilityRole="header" className="min-w-0 flex-1 text-body-lg font-bold text-text-primary">History</Text>
                </View>
              ) : <Text className="text-overline text-text-muted">HISTORY</Text>}
              <TripTimeline timeline={trip.timeline} selfId={user?.id} />
            </View>
          </>
        ) : null}
      </ScrollView>
    </Screen>
  );
}
