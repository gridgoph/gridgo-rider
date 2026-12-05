import { router, useSegments } from "expo-router";
import { BellRing, ChevronRight } from "lucide-react-native";
import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { InlineNotice } from "@/components/InlineNotice";
import { OfferSheet } from "@/components/OfferSheet";
import { SecondaryButton } from "@/components/SecondaryButton";
import { useShellOfferFeed, useYieldingSheetOpen } from "@/hooks/useShellOfferFeed";
import { useThemeColors } from "@/hooks/useTheme";
import type { Order } from "@/lib/api";
import { countdownLabel, countdownSpoken, offerFractionLeft, offerSecondsLeft } from "@/lib/dispatchOffer";
import { acceptDispatchOffer, declineDispatchOffer, DECLINED_LINE, offerAnswerInFlight } from "@/lib/offerActions";
import {
  clearCoveredOffer,
  COVERED_OFFER_COPY,
  OFFER_LEFT_COPY,
  setShellShownOffer,
  useLiveOffer,
} from "@/store/liveOffer";
import { useActiveTrip } from "@/store/activeTrip";

/**
 * Screens where a full offer card would interrupt something unsafe to break
 * off: the delivery proof step and the supplier's signature. There the offer
 * is a compact banner the rider opens when their hands are free.
 */
const COMPACT_ROUTES = new Set(["trip/delivery", "trip/handoff"]);

export function isCompactOfferRoute(segments: readonly string[]): boolean {
  return COMPACT_ROUTES.has(segments.join("/"));
}

export const OFFER_LEFT_LINES = OFFER_LEFT_COPY;

/** What an offer during a job says: the app holds one job at a time. */
export const OFFER_DURING_TRIP_LINE = "Finish this delivery first to take another job.";

/** The map is home: after an accept the trip panel is where the job goes on. */
function goToMap(segments: readonly string[]) {
  if (segments[0] === "(tabs)") router.navigate("/(tabs)/map");
  else router.dismissTo("/(tabs)/map");
}

/**
 * A job offer, on whatever screen the rider is on (gridgo-rider#248).
 *
 * The map draws its own card; everywhere else — Jobs, Wallet, Account, any
 * pushed screen — this draws the same `OfferSheet` over the screen, with the
 * same Accept and Decline (`lib/offerActions.ts`). It never draws while the
 * map is in front (`useShellOfferFeed`), so there is no second card. On the
 * delivery proof and the signature screens it is a compact banner instead,
 * one tap from the full card.
 *
 * On a job the offer is always the compact banner, with Decline only: the
 * app holds one job at a time, so accepting could only replace the trip in
 * progress, and the banner never takes the rider off the screen they are on
 * or the code or signature they are entering (review of gridgo-rider#250).
 *
 * An offer that leaves without an answer is said, once, rather than vanishing.
 */
export function ShellOffer() {
  const feed = useShellOfferFeed();
  const { offer, watching, inTrip, serverNowMs, sentAt, drop, reload } = feed;
  const segments = useSegments();
  const insets = useSafeAreaInsets();
  const colors = useThemeColors();
  // A native sheet is drawn above anything here: it closes for the offer instead.
  const sheetOpen = useYieldingSheetOpen();
  const covered = useLiveOffer((s) => s.covered);

  const [busy, setBusy] = useState<"accept" | "decline" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  // The offer the rider last answered here: it leaves without a "no longer available".
  const [answeredId, setAnsweredId] = useState<string | null>(null);

  const visible = offer && !sheetOpen ? offer : null;
  const compact = Boolean(visible) && (inTrip || (isCompactOfferRoute(segments) && expandedId !== visible?.id));

  useEffect(() => {
    setShellShownOffer(visible ? visible.id : null);
  }, [visible]);
  useEffect(() => () => setShellShownOffer(null), []);

  /*
    What the rider is told when an offer leaves without a tap — and, for one
    that arrived under a sheet, whether it is on screen now or ran out there.
  */
  const [shown, setShown] = useState<Order | null>(null);
  if (visible?.id !== shown?.id) {
    const previous = shown;
    setShown(visible);
    if (visible) {
      setNotice(null);
      setError(null);
    } else if (previous && watching && previous.id !== answeredId) {
      const expiresAt = Date.parse(previous.dispatchOffer?.expiresAt ?? "");
      setNotice(Number.isFinite(expiresAt) && expiresAt <= serverNowMs ? OFFER_LEFT_LINES.timedOut : OFFER_LEFT_LINES.gone);
    }
  }
  if (!watching && notice) setNotice(null);

  const coverSettles = Boolean(covered && watching && !sheetOpen && sentAt != null && sentAt >= covered.readSentAt);
  const [settledCover, setSettledCover] = useState<typeof covered>(null);
  if (covered && coverSettles && settledCover !== covered) {
    setSettledCover(covered);
    if (visible?.id !== covered.orderId) {
      const expiresAt = Date.parse(covered.expiresAt ?? "");
      setNotice(Number.isFinite(expiresAt) && expiresAt <= serverNowMs ? COVERED_OFFER_COPY.timedOut : COVERED_OFFER_COPY.gone);
    }
  }
  useEffect(() => {
    if (settledCover) clearCoveredOffer(settledCover.orderId);
  }, [settledCover]);

  /*
    Exactly one surface answers an offer: the map while it is in front, this
    everywhere else. During the hand-over between them both may still be
    drawn for a frame, so each checks before it acts.
  */
  const mayAnswer = () => inTrip || !useLiveOffer.getState().mapFocused;

  async function accept() {
    // Held synchronously across every card: a second press before this re-renders finds it taken.
    if (!visible || busy || offerAnswerInFlight(visible) || !mayAnswer()) return;
    // Never over a job in progress, even one the trip store learned of a moment ago.
    if (useActiveTrip.getState().order) return;
    const answered = visible;
    setBusy("accept");
    setError(null);
    const result = await acceptDispatchOffer(answered, {
      onAccepted: () => {
        setAnsweredId(answered.id);
        drop(answered.id);
      },
    });
    setBusy(null);
    if (result.ok) goToMap(segments);
    else if (!("inFlight" in result)) {
      setError(result.message);
      reload();
    }
  }

  async function decline() {
    if (!visible || busy || offerAnswerInFlight(visible) || !mayAnswer()) return;
    const answered = visible;
    setBusy("decline");
    setError(null);
    const result = await declineDispatchOffer(answered);
    setBusy(null);
    if (result.ok) {
      setAnsweredId(answered.id);
      drop(answered.id);
      setNotice(DECLINED_LINE);
    } else if (!("inFlight" in result)) setError(result.message);
    reload();
  }

  if (visible && inTrip) {
    const seconds = offerSecondsLeft(visible, serverNowMs);
    return (
      <View pointerEvents="box-none" style={[StyleSheet.absoluteFill, { paddingTop: insets.top + 8 }]}>
        <View
          className="mx-4 gap-3 rounded-card border border-outline bg-surface px-4 py-3"
          accessibilityLiveRegion="polite"
          testID="shell-offer-trip"
        >
          <View className="flex-row items-center gap-3">
            <BellRing size={20} color={colors.textPrimary} strokeWidth={2} />
            <View className="min-w-0 flex-1">
              <Text className="text-body font-bold text-text-primary">
                New job offer{seconds != null ? ` · ${countdownLabel(seconds)} left` : ""}
              </Text>
              <Text className="text-caption text-text-secondary">{OFFER_DURING_TRIP_LINE}</Text>
            </View>
          </View>
          {error ? <Text className="text-caption text-error">{error}</Text> : null}
          <SecondaryButton
            label={busy === "decline" ? "Declining…" : "Decline"}
            onPress={() => void decline()}
            disabled={busy != null}
          />
        </View>
      </View>
    );
  }

  if (visible && compact) {
    const seconds = offerSecondsLeft(visible, serverNowMs);
    return (
      <View pointerEvents="box-none" style={[StyleSheet.absoluteFill, { paddingTop: insets.top + 8 }]}>
        <Pressable
          onPress={() => setExpandedId(visible.id)}
          accessibilityRole="button"
          accessibilityLabel={
            seconds != null
              ? `New job offer, ${countdownSpoken(seconds)} left. Open it.`
              : "New job offer. Open it."
          }
          className="mx-4 min-h-[44px] flex-row items-center gap-3 rounded-card border border-outline bg-surface px-4 py-3"
          testID="shell-offer-banner"
        >
          <BellRing size={20} color={colors.textPrimary} strokeWidth={2} />
          <View className="min-w-0 flex-1">
            <Text className="text-body font-bold text-text-primary">New job offer</Text>
            <Text className="text-caption text-text-secondary">
              {seconds != null ? `${countdownLabel(seconds)} left · ` : ""}Tap to open when your hands are free
            </Text>
          </View>
          <ChevronRight size={20} color={colors.textSecondary} strokeWidth={2} />
        </Pressable>
      </View>
    );
  }

  if (visible) {
    return (
      <View
        style={[StyleSheet.absoluteFill, { backgroundColor: colors.scrim, justifyContent: "flex-end" }]}
        accessibilityViewIsModal
        testID="shell-offer"
      >
        <View className="bg-surface" style={{ paddingBottom: insets.bottom }}>
          <OfferSheet
            offer={visible}
            secondsLeft={offerSecondsLeft(visible, serverNowMs)}
            fractionLeft={offerFractionLeft(visible, serverNowMs)}
            busy={busy}
            error={error}
            onAccept={() => void accept()}
            onDecline={() => void decline()}
          />
        </View>
      </View>
    );
  }

  if (notice && !sheetOpen) {
    return (
      <View pointerEvents="box-none" style={[StyleSheet.absoluteFill, { paddingTop: insets.top + 8 }]}>
        <View className="mx-4" testID="shell-offer-notice">
          <InlineNotice
            tone="neutral"
            icon="clock"
            title={notice}
            actionLabel="Close"
            onAction={() => setNotice(null)}
          />
        </View>
      </View>
    );
  }

  return null;
}
