import { Sticker } from "@/components/Sticker";
import { useDesignPreview } from "@/hooks/useDesignPreview";
import { CircleX, Package, Route, Timer, TriangleAlert } from "lucide-react-native";
import { useRef, useState } from "react";
import { ScrollView, Text, useWindowDimensions, View } from "react-native";

import { CashOfferTerms } from "@/components/CashOfferTerms";

import { EarningAmount } from "@/components/EarningAmount";
import { GroupOrderTag } from "@/components/GroupOrderTag";
import { HomePrinterTag } from "@/components/HomePrinterTag";
import { PrimaryButton } from "@/components/PrimaryButton";
import { SecondaryButton } from "@/components/SecondaryButton";
import { StopList } from "@/components/StopList";
import { useCommissionFree } from "@/hooks/useCommissionFree";
import { useRoute } from "@/hooks/useRoute";
import { useThemeColors } from "@/hooks/useTheme";
import type { Order } from "@/lib/api";
import { cashAmountsOf, isCashTrip } from "@/lib/cash";
import { offerPayLines } from "@/lib/commissionFree";
import { receiverWord } from "@/lib/groupOrder";
import { homeOfferPickup } from "@/lib/homePrinter";
import {
  cargoLineQuantityLabel,
  cargoLines,
  cargoTotalLabel,
  countdownLabel,
  countdownSpoken,
  offerDistanceLabel,
} from "@/lib/dispatchOffer";
import { roadTimeEstimateLabel, type RouteResult } from "@/lib/osrm";
import { sharingBeforeAccept, tripDestination, tripShop } from "@/lib/tripNav";

type Props = {
  offer: Order;
  offerRoad?: RouteResult | null;
  /** Space above the tabs on Map, or between system insets in the app shell. */
  maxHeight?: number;
  /** Whole seconds left on the server's clock; null for an untimed offer. */
  secondsLeft: number | null;
  /** 0–1 of the countdown remaining, for the draining bar. */
  fractionLeft: number | null;
  busy: "accept" | "decline" | null;
  /** One plain line about the last tap that did not go through. */
  error: string | null;
  onAccept: () => void;
  onDecline: () => void;
};

/** At or under this, the countdown says so in words as well as in width. */
const HURRY_SECONDS = 10;

/**
 * One offer over the map, and the whole decision on it.
 *
 * Read top to bottom in the order the decision is made: how long is left, what
 * the rider takes home (`riderPay` — their own share, never the gross times a
 * rate), how far, where from and to, and what they carry. Decline and Accept
 * sit together at the bottom under the thumb; Accept is the panel's one
 * yellow.
 *
 * The countdown is a draining bar in the text colour, not yellow: the yellow
 * budget belongs to Accept, and a second yellow element on the same panel
 * would compete with it. Its seconds are also printed, so nothing depends on
 * reading a width, and a screen reader hears the time left rather than a bar.
 *
 * A cash offer swaps the fee line for the cash slip (`CashOfferTerms`): pay
 * the shop, collect, GRIDGO's share and what the rider keeps — the last one
 * carrying the earnings mark — and Accept waits for the rider to confirm they
 * have the shop's cash on them.
 *
 * Distance is the API's stored shop-to-drop-off figure. The API gives no
 * travel time, so a time appears only when the map router returns one, and is
 * labelled as its estimate.
 */
export function OfferSheet({ offerRoad, offer, maxHeight, secondsLeft, fractionLeft, busy, error, onAccept, onDecline }: Props) {
  const preview = useDesignPreview();
  const colors = useThemeColors();
  const details = useRef<ScrollView>(null);
  const { width, fontScale } = useWindowDimensions();
  // At large type let the buttons wrap at their natural label widths.
  const largeType = width / fontScale < 300;
  const pickup = tripShop(offer);
  const destination = tripDestination(offer);
  const { route } = useRoute({ from: pickup.point, to: destination.point, enabled: offerRoad === undefined });
  const distance = offerDistanceLabel(offer);
  const homePickup = homeOfferPickup(offer);
  const roadTime = roadTimeEstimateLabel(offerRoad === undefined ? route : offerRoad);
  const cargo = cargoLines(offer, { preview });
  const cargoTotal = cargoTotalLabel(offer, { preview });
  const hurry = secondsLeft != null && secondsLeft <= HURRY_SECONDS;
  const expired = secondsLeft === 0;
  // A cash offer is accepted only with its four figures on screen and the
  // shop's cash confirmed in hand; a new offer starts unticked.
  const cash = isCashTrip(offer);
  const amounts = cashAmountsOf(offer);
  // The normal share is stated only when the commission-free week cannot apply (`offerPayLines`).
  // `stale` and `ended` are passed in, so the memoised pay line is recomputed when either flips.
  const { read, stale, ended } = useCommissionFree(!cash);
  const pay = offerPayLines(offer, { read, stale, ended });
  const [haveCash, setHaveCash] = useState<{ id: string; value: boolean }>({ id: offer.id, value: false });
  const earnings = (
    <View className={preview ? "min-w-0 flex-1 gap-1" : "gap-1"}>
      <Text className="text-caption text-text-secondary">{pay.label}</Text>
      <EarningAmount minor={pay.earnedMinor} size="display" className="self-start" />
      {pay.detail ? <Text className="text-caption text-text-secondary">{pay.detail}</Text> : null}
    </View>
  );
  const sharing = preview ? <Text className="text-caption text-text-secondary">{sharingBeforeAccept(offer)}</Text> : null;
  const cashReady = !cash || (amounts != null && haveCash.id === offer.id && haveCash.value);

  return (
    <View
      style={{ maxHeight }}
      className={preview ? "gap-3 overflow-hidden rounded-t-xl bg-surface p-4" : "gap-4 overflow-hidden rounded-t-card border border-b-0 border-outline bg-surface px-4 pb-4 pt-3"}
      accessibilityLabel="Delivery offer"
      testID="offer-sheet"
    >
      {secondsLeft != null ? (
        <View className="gap-1.5">
          <View
            className="h-1.5 overflow-hidden rounded-pill bg-surface-variant"
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          >
            <View
              className={hurry ? "h-full rounded-pill bg-warning" : "h-full rounded-pill bg-accent"}
              style={{ width: `${Math.round((fractionLeft ?? 0) * 100)}%` }}
            />
          </View>
          <View
            className="flex-row flex-wrap items-center justify-between"
            accessibilityRole="timer"
            accessibilityLabel={expired ? "This offer has timed out" : countdownSpoken(secondsLeft)}
            accessibilityLiveRegion={hurry ? "polite" : "none"}
          >
            <Text className="text-overline text-text-secondary">NEW DELIVERY OFFER</Text>
            <View className={preview ? "max-w-full flex-row items-center gap-1.5 rounded-pill bg-inverse-surface px-3 py-1" : "max-w-full flex-row items-center gap-1.5"}>
              {/*
                Urgency is said in words and an icon, never by the digits'
                colour alone: warning orange is 2.6:1 on a Light surface, so
                the text stays on text-primary in both themes.
              */}
              {preview ? null : hurry ? (
                <TriangleAlert size={16} color={colors.warning} strokeWidth={2.25} />
              ) : (
                <Timer size={16} color={colors.textSecondary} strokeWidth={2} />
              )}
              <Text className={preview ? "shrink text-body font-bold text-inverse-ink" : "shrink text-body-lg font-bold text-text-primary"} style={{ fontVariant: ["tabular-nums"] }}>
                {expired ? "Timed out" : hurry ? `Only ${countdownLabel(secondsLeft)} left` : preview ? countdownLabel(secondsLeft) : `${countdownLabel(secondsLeft)} left`}
              </Text>
            </View>
          </View>
        </View>
      ) : (
        <Text className="text-overline text-text-secondary">NEW DELIVERY OFFER</Text>
      )}

      {/* Keep time and both decisions in view. A different offer starts at the top. */}
      <ScrollView
        key={offer.dispatchOffer?.id ?? offer.id}
        ref={details}
        testID="offer-details"
        className="-mx-1 shrink"
      >
        <View className="gap-4 px-1">
          {/* Large text needs the pinned space for the two buttons. */}
          {largeType ? sharing : null}

          {/* A group job says so first: one person receives for everyone. */}
          <GroupOrderTag order={offer} variant="compact" />

          {/* A home printer says so before anything else about the pickup. */}
          <HomePrinterTag order={offer} />
          {pickup.kind === "office" ? <Text className="text-body font-bold text-text-primary">Prepaid redelivery</Text> : null}

          {cash ? (
            amounts ? (
              <CashOfferTerms
                amounts={amounts}
                stackAmounts={largeType}
                haveCash={haveCash.id === offer.id && haveCash.value}
                onHaveCash={(value) => setHaveCash({ id: offer.id, value })}
                disabled={busy !== null || expired}
                receiver={receiverWord(offer)}
              />
            ) : (
              <Text className="text-body text-text-secondary">
                {"This cash job's amounts did not load. Wait for the offer to refresh before you accept."}
              </Text>
            )
          ) : preview ? (
            <View className="flex-row items-center justify-between">
              {earnings}
              <Sticker name="scooter" size={56} />
            </View>
          ) : earnings}

          {distance || roadTime ? (
            <View className="flex-row items-start gap-2">
              <View className="pt-0.5">
                <Route size={16} color={colors.textMuted} strokeWidth={2} />
              </View>
              <View className="min-w-0 flex-1">
                {distance ? <Text className="text-body-lg text-text-primary">{distance}</Text> : null}
                {roadTime ? <Text className="text-caption text-text-secondary">{roadTime}</Text> : null}
              </View>
            </View>
          ) : null}

          <StopList
            pickup={homePickup?.label ?? pickup.label}
            officePickup={pickup.kind === "office"}
            pickupNote={homePickup?.note}
            dropoff={destination.label}
          />

          {(preview ? cargo.length > 0 || cargoTotal != null : cargo.length > 0) ? (
            <View className="gap-2 rounded-field bg-surface-variant p-3" accessibilityRole="text">
              <View className="flex-row items-center gap-2">
                <Package size={16} color={colors.textSecondary} strokeWidth={2} />
                <Text className="min-w-0 flex-1 text-body font-bold text-text-primary">
                  {cargoTotal ? `Cargo, ${cargoTotal}` : "Cargo"}
                </Text>
              </View>
              {cargo.slice(0, 3).map((line) =>
                preview && largeType ? (
                  <View key={line.key} className="gap-0.5">
                    <Text className="text-body text-text-secondary">{line.description}</Text>
                    <Text className="text-body text-text-primary">{cargoLineQuantityLabel(line)}</Text>
                  </View>
                ) : (
                  <View key={line.key} className="flex-row items-start justify-between gap-3">
                    <Text
                      className="min-w-0 flex-1 text-body text-text-secondary"
                      numberOfLines={preview ? 2 : 1}
                    >
                      {line.description}
                    </Text>
                    <Text className={preview ? "shrink-0 text-body text-text-primary" : "text-body text-text-primary"}>
                      {preview ? cargoLineQuantityLabel(line) : `× ${line.quantity}`}
                    </Text>
                  </View>
                ),
              )}
              {cargo.length > 3 ? (
                <Text className="text-caption text-text-secondary">{`and ${cargo.length - 3} more`}</Text>
              ) : null}
            </View>
          ) : null}

          {error ? (
            <View
              className="flex-row items-start gap-2"
              accessibilityRole="alert"
              onLayout={() => details.current?.scrollToEnd({ animated: false })}
            >
              <View className="pt-0.5">
                <CircleX size={16} color={colors.error} strokeWidth={2} />
              </View>
              <Text className="min-w-0 flex-1 text-body text-error">{error}</Text>
            </View>
          ) : null}
        </View>
      </ScrollView>

      {largeType ? null : sharing}

      <View className="flex-row flex-wrap gap-3">
        <View className={largeType ? "grow" : "flex-1"}>
          <SecondaryButton
            label={busy === "decline" ? "Declining…" : "Decline"}
            onPress={onDecline}
            disabled={busy !== null || expired || !offer.dispatchOffer?.id}
            size="large"
          />
        </View>
        <View className={largeType ? "grow" : preview ? "flex-1" : "flex-[2]"}>
          <PrimaryButton
            label={busy === "accept" ? "Accepting…" : "Accept"}
            onPress={onAccept}
            disabled={busy !== null || expired || !cashReady}
            size="large"
          />
        </View>
      </View>
    </View>
  );
}
