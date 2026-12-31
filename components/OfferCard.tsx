import { CircleCheck, CircleX, Clock, Route } from "lucide-react-native";
import { useState } from "react";
import { Text, View } from "react-native";

import { CashOfferTerms } from "@/components/CashOfferTerms";

import { DeliveryPinDetails } from "@/components/DeliveryPinDetails";
import { DeliveryPart } from "@/components/DeliveryPart";
import { HomePrinterTag } from "@/components/HomePrinterTag";
import { EarningAmount } from "@/components/EarningAmount";
import { PrimaryButton } from "@/components/PrimaryButton";
import { OrderReference } from "@/components/OrderReference";
import { StopList } from "@/components/StopList";
import { TripMap } from "@/components/TripMap";
import { useCommissionFree } from "@/hooks/useCommissionFree";
import { useDesignPreview } from "@/hooks/useDesignPreview";
import { useRoute } from "@/hooks/useRoute";
import { useThemeColors } from "@/hooks/useTheme";
import type { Order } from "@/lib/api";
import { cashAmountsOf, isCashTrip } from "@/lib/cash";
import { offerPayLines } from "@/lib/commissionFree";
import { offerDistanceLabel, offerSpecLine } from "@/lib/dispatchOffer";
import { homeOfferPickup } from "@/lib/homePrinter";
import { routeNoteBesideSummary, routeSummaryLabel } from "@/lib/osrm";
import { pickupReadyLabel } from "@/lib/pickupReady";
import { feeDistanceLabel } from "@/lib/riderOrder";
import { sharingBeforeAccept, tripDestination, tripShop } from "@/lib/tripNav";

/** Small enough to keep the whole decision on one screen, big enough to orient. */
const CARD_MAP_HEIGHT = 120;

type Props = {
  offer: Order;
  /** True only while this card's accept request is in flight. */
  accepting?: boolean;
  /** GRIDGO has assigned this job to the rider; Active opens next. */
  accepted?: boolean;
  /** Why the last accept on this card did not go through, in one plain line. */
  acceptError?: string | null;
  /** Already carrying a job, or another card is accepting. */
  disabled?: boolean;
  onAccept: () => void;
};

/**
 * One dispatch offer, with everything the decision needs and nothing else.
 *
 * The fee decides it, so the fee is the second thing read, on the title line's
 * own row — it used to sit below a map and two full address cards, which put
 * the number a rider chooses on off the bottom of the screen. Distance comes
 * from OSRM; when routing fails the card says the line is direct and offers no
 * travel time rather than guessing one. One yellow Accept per card, and the
 * card is the bounded panel that owns it. The fee carries the earnings mark
 * (`EarningAmount`), a highlighter band rather than a filled box, so the two
 * yellows never read as two buttons.
 *
 * The fee is banded by distance now rather than flat per zone, so it is
 * captioned with the distance it was set from. Without that a rider sees two
 * different numbers on two jobs and no reason for either.
 *
 * The headline is what the rider takes home (`riderPay`). When GRIDGO keeps a
 * share of the fee, the gross sits underneath in the caption voice, so the
 * split is stated rather than discovered on the earnings tab.
 */
export function OfferCard({
  offer,
  accepting = false,
  accepted = false,
  acceptError = null,
  disabled = false,
  onAccept,
}: Props) {
  const colors = useThemeColors();
  const preview = useDesignPreview();
  const pickup = tripShop(offer);
  const redelivery = pickup.kind === "office";
  const destination = tripDestination(offer);
  const dropoff = destination.point;
  const { route, loading: routeLoading } = useRoute({ from: pickup.point, to: dropoff });
  // The normal share is stated only when the commission-free week cannot apply (`offerPayLines`).
  // `stale` and `ended` are passed in, so the memoised pay line is recomputed when either flips.
  const { read, stale, ended } = useCommissionFree(!isCashTrip(offer));
  const pay = offerPayLines(offer, { read, stale, ended });
  const payDetail = pay.detail;
  const routeNote = routeNoteBesideSummary(route);
  const readyLabel = redelivery ? null : pickupReadyLabel(offer);
  const specLine = offerSpecLine(offer, { preview });
  // A home printer's pin is not on the offer, so there is no route to draw:
  // say the server's rounded distance, or that the pin comes after Accept.
  const homePickup = homeOfferPickup(offer);
  const routeLine = homePickup
    ? offerDistanceLabel(offer) ?? "Distance shows after you accept"
    : routeLoading && !route
      ? "Measuring…"
      : routeSummaryLabel(route);
  const cash = isCashTrip(offer);
  const amounts = cashAmountsOf(offer);
  const [haveCash, setHaveCash] = useState(false);
  const cashReady = !cash || (amounts != null && haveCash);

  return (
    <View className="gg-card gap-4">
      <View className="gap-1">
        <Text className="text-h3 text-text-primary">{offer.title}</Text>
        <OrderReference id={offer.id} />
        <DeliveryPart order={offer} />
        {specLine ? <Text className="text-caption text-text-muted">{specLine}</Text> : null}
      </View>

      {redelivery ? <Text className="text-body font-bold text-text-primary">Prepaid redelivery</Text> : null}
      <HomePrinterTag order={offer} />

      {/* The decision, on one line: what it pays and what it costs in time. */}
      <View className="gap-1">
        <View className="flex-row items-end justify-between gap-4">
          <View className="gap-0.5">
            <Text className="text-overline text-text-muted">{pay.label.toUpperCase()}</Text>
            <EarningAmount minor={pay.earnedMinor} size="h1" className="self-start" />
            {!redelivery && feeDistanceLabel(offer.deliveryDistanceMeters) ? (
              <Text className="text-caption text-text-muted">
                {feeDistanceLabel(offer.deliveryDistanceMeters)}
              </Text>
            ) : null}
          </View>
          <View className="shrink flex-row items-center gap-2 pb-1">
            <Route size={16} color={colors.textMuted} strokeWidth={2} />
            <Text className="shrink text-body-lg text-text-secondary">
              {routeLine}
            </Text>
          </View>
        </View>
        {/* Full width, so a long fee never squeezes the route summary. */}
        {payDetail ? <Text className="text-caption text-text-muted">{payDetail}</Text> : null}
      </View>

      {amounts ? (
        <CashOfferTerms amounts={amounts} haveCash={haveCash} onHaveCash={setHaveCash} disabled={accepting || disabled} />
      ) : cash ? (
        <Text className="text-body text-text-secondary">
          {"This cash job's amounts did not load. Pull down to refresh before you accept."}
        </Text>
      ) : null}

      <TripMap
        pickup={pickup.point}
        dropoff={dropoff}
        pickupLabel={pickup.label}
        dropoffLabel={destination.label}
        pickupKind={pickup.kind}
        dropoffKind={destination.kind === "office" ? "office" : "client"}
        routeCoordinates={route?.coordinates ?? []}
        routeUnavailable={Boolean(route && !route.routed)}
        height={CARD_MAP_HEIGHT}
        compact
      />

      {routeNote ? <Text className="text-caption text-text-muted">{routeNote}</Text> : null}

      <StopList
        pickup={homePickup?.label ?? pickup.label}
        officePickup={pickup.kind === "office"}
        pickupNote={homePickup?.note}
        dropoff={destination.label}
      />

      {/* The shop's ready time, said as a pickup time. Never the client's date. */}
      {readyLabel ? (
        <View className="flex-row items-center gap-2">
          <Clock size={16} color={colors.textMuted} strokeWidth={2} />
          <Text className="shrink text-body text-text-secondary">{readyLabel}</Text>
        </View>
      ) : null}

      {/* Who meets the rider, before they commit to the ride. */}
      {destination.kind === "client" ? (
        <View className="border-t border-outline-subtle pt-4">
          <DeliveryPinDetails order={offer} />
        </View>
      ) : null}

      {/*
        What the tap commits to, in one statement and before the tap, because
        the tap is what starts location sharing. It used to be two paragraphs
        that pushed Accept under the tab bar on a 390 x 844 phone.
      */}
      <Text className="text-body text-text-secondary">
        {preview
          ? `${sharingBeforeAccept(offer)} ${redelivery
            ? "Run the pickup checks at GRIDGO Office. No cash to pay or collect."
            : "Run all six pickup checks before you carry the package."}`
          : redelivery
            ? "Accepting shares your position with the shop until pickup. Run the pickup checks at GRIDGO Office. No cash to pay or collect."
            : "Accepting shares your position with the shop until pickup. There, run all six pickup checks with the supplier before carrying the package."}
      </Text>

      {/*
        The answer to the tap lands where the tap was. Accepted: the button's
        place becomes the confirmation, in the button's height so nothing jumps.
        Refused: one line sits on the button it is about, and the button is the
        retry.
      */}
      {accepted ? (
        <View
          className="min-h-14 flex-row items-center justify-center gap-2 rounded-field border border-outline"
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
        >
          <CircleCheck size={20} color={colors.success} strokeWidth={2} />
          <Text className="text-body-lg font-bold text-success">Job accepted. Opening your trip…</Text>
        </View>
      ) : (
        <View className="gap-2">
          {acceptError ? (
            <View className="flex-row items-start gap-2" accessibilityRole="alert">
              <View className="pt-0.5">
                <CircleX size={16} color={colors.error} strokeWidth={2} />
              </View>
              <Text className="min-w-0 flex-1 text-body text-error">{acceptError}</Text>
            </View>
          ) : null}
          <PrimaryButton
            label={accepting ? "Accepting…" : "Accept this job"}
            onPress={onAccept}
            disabled={accepting || disabled || !cashReady}
            size="large"
          />
        </View>
      )}
    </View>
  );
}
