import { DeliveryTicket, deliverySummary } from "@/components/DeliveryTicket";
import { useDesignPreview } from "@/hooks/useDesignPreview";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { LocateFixed, X } from "lucide-react-native";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Platform, Pressable, Text, View, type ViewStyle } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { RideGuide } from "@/components/RideGuide";
import { isHomePrinter } from "@/lib/homePrinter";
import { ARRIVAL_RADIUS_METRES, shouldAnnounceArrival } from "@/lib/arrival";
import { upcomingTurns } from "@/lib/roadTurns";
import { AttentionChip } from "@/components/AttentionChip";
import { BrowseMap } from "@/components/BrowseMap";
import { MapStatusStrip } from "@/components/MapStatusStrip";
import { OfferOpeningPanel } from "@/components/OfferOpeningPanel";
import { OfferSheet } from "@/components/OfferSheet";
import { OnlinePanel } from "@/components/OnlinePanel";
import { PlaceGroupList } from "@/components/PlaceGroupList";
import { StarterBanner } from "@/components/StarterBanner";
import { Screen } from "@/components/Screen";
import { useMissingHandoff } from "@/components/TripActionNotice";
import { StepRail } from "@/components/StepRail";
import { TripMap } from "@/components/TripMap";
import { TripPanel } from "@/components/TripPanel";
import { useAttention } from "@/hooks/useAttention";
import { FRESHNESS_TICK_MS, locationNeedsAttention, useTripFixFreshness } from "@/hooks/useTripFixFreshness";
import { useDispatchHours } from "@/hooks/useDispatchHours";
import { useLiveRefresh } from "@/hooks/useLiveRefresh";
import { useLocationHealth } from "@/hooks/useLocationHealth";
import { useNewestRead, useReadVersion } from "@/hooks/useReadVersion";
import { useRiderAction } from "@/hooks/useRiderAction";
import { useRiderLocation } from "@/hooks/useRiderLocation";
import { useRoute } from "@/hooks/useRoute";
import { useTripRoad } from "@/hooks/useTripRoad";
import { useThemeColors } from "@/hooks/useTheme";
import * as api from "@/lib/api";
import { DAVAO_MAP_CENTER, DAVAO_MAP_ZOOM, LOCATE_ROW, firstOpenView, groupListHeight, pickupPlaceId, shopOrderBadges, shopsToMapPlaces, viewOn } from "@/lib/browseMap";
import { directoryShopsFromCatalog, withGridgoOffice, type DirectoryShop } from "@/lib/directoryShops";
import {
  currentOffer,
  liveOffers,
  offerFractionLeft,
  offerIdOf,
  offerSecondsLeft,
  serverClockOffsetMs,
} from "@/lib/dispatchOffer";
import type { MapView } from "@/lib/mapHtml";
import { acceptDispatchOffer, declineDispatchOffer, DECLINED_LINE, offerAnswerInFlight } from "@/lib/offerActions";
import { readDispatchOffers } from "@/lib/offerRead";
import { useOfferAlertCleanup } from "@/hooks/useOfferAlertCleanup";
import { traceStartup } from "@/lib/startupTrace";
import { STALE_FIX_MS } from "@/lib/locationFreshness";
import { routeSummaryLabel } from "@/lib/osrm";
import { currentApproval, useApproval, useOwnApplication } from "@/hooks/useApproval";
import { summariseEarnings } from "@/lib/riderEarnings";
import { tripDestination, tripLocationAudience, tripShop } from "@/lib/tripNav";
import { currentTripStep, tripRail, tripStepAction } from "@/lib/tripSteps";
import { useActiveTrip } from "@/store/activeTrip";
import { isOpeningOffer, useOfferOpening } from "@/store/offerOpening";
import {
  clearCoveredOffer,
  COVERED_OFFER_COPY,
  OFFER_LEFT_COPY,
  setMapFocused,
  setShownOffer,
  useLiveOffer,
  withoutAnswered,
  type CoveredOffer,
} from "@/store/liveOffer";
import { hydrateRiderOnline, setRiderOnline, useIsRiderOnline } from "@/store/riderOnline";
import { useOnlineKeepAlive } from "@/store/onlineKeepAlive";
import { KEEP_ALIVE_REFUSED_LINE } from "@/lib/onlineKeepAlive";
import { askConfirm } from "@/store/sheets";
import { useRiderApply } from "@/store/riderApply";
import { useSession } from "@/store/session";
import { starterBanner, starterOffersClosedLine } from "@/lib/riderStarter";
import { approvalBlockedLine, verificationStatusOf } from "@/lib/riderApproval";
import { useTripArrivals } from "@/store/tripArrivals";
import { useTripLocation } from "@/store/tripLocation";

/** Fallback offer read while online and idle, under the live invalidations. */
const OFFER_POLL_MS = 15_000;
/** Longest the panel says an alert's offer is opening: the API request bound and a little more. */
const OPENING_LIMIT_MS = 25_000;
/** Countdown redraw; under a second so the bar drains smoothly enough. */
const COUNTDOWN_TICK_MS = 500;

const NO_ORDERS: api.Order[] = [];

/**
 * Home: the map, and the whole shift on it.
 *
 * Three shapes on one screen, so a rider never switches tabs mid-delivery:
 *
 *  - **Idle.** Davao with the partner shops (a shop holding this rider's
 *    offer or job wears a count), a recenter control, and a bottom panel with
 *    the online switch.
 *  - **Offer.** One offer at a time over the map (`OfferSheet`): countdown,
 *    the rider's own fee, distance, both stops, the cargo, Decline and Accept.
 *  - **Trip.** The route to the next stop, a four-step rail on top
 *    (`lib/tripSteps.ts`), and the step's one action under the thumb. The tab
 *    bar steps aside (`GridgoTabBar`); every proof step is still its own
 *    pushed screen holding its own server gate.
 *
 * Warnings are one chip (`useAttention`), not cards.
 */
export default function MapHomeScreen() {
  const preview = useDesignPreview();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const colors = useThemeColors();
  const user = useSession((s) => s.user);
  const userId = user?.id ?? null;
  const standing = verificationStatusOf(user);
  const approval = useApproval();
  const online = useIsRiderOnline(userId);
  const keepAliveNotice = useOnlineKeepAlive((s) => s.notice);
  // An offer alert tapped: its sheet opens even while offline (the tap is the ask).
  const params = useLocalSearchParams<{ offer?: string | string[] }>();
  const pushedOffer = typeof params.offer === "string" ? params.offer : null;
  // The same tap, before its navigation lands: the card may show from the
  // shared read first (`lib/offerRead.ts`), and the panel says it is opening.
  const openingId = useOfferOpening((s) => s.orderId);
  const openingStatus = useOfferOpening((s) => s.status);
  // An alert's offer that reached the screen stays up, online or not, like `pushedOffer`.
  const [alertOffer, setAlertOffer] = useState<string | null>(null);

  const trip = useActiveTrip((s) => s.order);
  const refreshTrip = useActiveTrip((s) => s.refresh);
  const setOrder = useActiveTrip((s) => s.setOrder);
  const { phase, cash, heading, destination, returnReview, reloadCash, cashError } = useRiderAction();
  const missingHandoff = useMissingHandoff(!returnReview && phase === "start_delivery" ? trip?.id ?? null : null);
  const arrivalKey = trip?.activeTrip?.id ?? trip?.id;
  const local = useTripArrivals((s) => (arrivalKey ? s.byOrder[arrivalKey] : undefined));
  const markArrival = useTripArrivals((s) => s.mark);
  const step = approval.canWork ? returnReview ? "to_client" : currentTripStep(trip, phase, local) : null;
  const inTrip = step !== null;

  const [focused, setFocused] = useState(true);
  const [offers, setOffers] = useState<api.Order[] | null>(null);
  // When the offers on screen were asked for: a covered offer is judged only on a read at least as new.
  const [offersSentAt, setOffersSentAt] = useState<number | null>(null);
  const [clockOffset, setClockOffset] = useState(0);
  const [offersError, setOffersError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [offerBusy, setOfferBusy] = useState<"accept" | "decline" | null>(null);
  const [offerError, setOfferError] = useState<string | null>(null);
  const [lastOutcome, setLastOutcome] = useState<string | null>(null);
  const [stepBusy, setStepBusy] = useState(false);
  const [stepError, setStepError] = useState<string | null>(null);
  const [orders, setOrders] = useState<api.Order[] | null>(null);
  const [shops, setShops] = useState<DirectoryShop[]>(() => withGridgoOffice([]));
  const [view, setView] = useState<MapView | null>(null);
  // A pin tapped on the idle map: its name and address, until closed.
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [topHeight, setTopHeight] = useState(0);
  const [bottomHeight, setBottomHeight] = useState(0);
  // Everything over the map's foot: the panel, a shop's card, the locate button.
  const [footHeight, setFootHeight] = useState(0);
  // A building whose shops would not fan out on screen: listed instead.
  const [groupIds, setGroupIds] = useState<string[] | null>(null);
  // The map screen's own height (the tab bar is not part of it).
  const [screenHeight, setScreenHeight] = useState(0);
  const acted = useRef(new Set<string>());
  const centeredOnMe = useRef(false);

  useEffect(() => {
    void hydrateRiderOnline();
  }, []);

  const hours = useDispatchHours();
  const { refresh: refreshHours, adopt: adoptHours } = hours;

  // An offer already fetched is shown even if a newer read is on its way.
  const { begin: beginOfferRead, barrier: offerBarrier } = useNewestRead();
  /** `join` shares a read already in flight (focus, an alert's tap); a change never joins. */
  const reloadOffers = useCallback(async (join = false) => {
    const read = beginOfferRead();
    // Every dispatch route answers 403 before approval: never ask.
    if (!currentApproval().canWork) {
      if (!read.adopt()) return;
      setOffers(NO_ORDERS);
      setOffersError(null);
      return;
    }
    try {
      // A join names the offer a covered read found, so only an answer that still shows it live is reused.
      const want = useLiveOffer.getState().covered?.orderId ?? null;
      const result = await readDispatchOffers(useSession.getState().user?.id ?? null, { join, want });
      if (!read.adopt()) return;
      // Half the round trip is the best guess at when the server read its clock.
      setClockOffset(serverClockOffsetMs(result.serverTime, (result.sentAt + result.receivedAt) / 2));
      setNow(Date.now());
      setOffers(result.offers);
      setOffersSentAt(result.sentAt);
      setOffersError(null);
      traceStartup("offer_adopt", { offers: result.offers.length });
    } catch (e) {
      if (!read.latest()) return;
      setOffersError(api.apiErrorMessage(e, "Offers did not load. Check this phone's connection."));
    }
  }, [beginOfferRead]);

  const nextOrdersRead = useReadVersion();
  const reloadEarnings = useCallback(async () => {
    const current = nextOrdersRead();
    try {
      const list = await api.listOrders();
      if (current()) setOrders(list);
    } catch {
      // Today's figure stays as it was; Earnings says what failed.
    }
  }, [nextOrdersRead]);

  const nextShopsRead = useReadVersion();
  const reloadShops = useCallback(async (signal: AbortSignal) => {
    const current = nextShopsRead();
    try {
      const catalog = await api.listRiderPickupShops(signal);
      if (!signal.aborted && current()) setShops(withGridgoOffice(directoryShopsFromCatalog(catalog)));
    } catch {
      // The office pin still draws; the shops come back on the next refresh.
    }
  }, [nextShopsRead]);

  const reloadAll = useCallback(async (join = false) => {
    const { application, applicationOwner, load } = useRiderApply.getState();
    const cachedStarter = applicationOwner === userId && application?.starter?.active;
    await Promise.all([
      reloadOffers(join),
      refreshTrip(userId, "refresh"),
      approval.canWork ? refreshHours() : Promise.resolve(),
      reloadEarnings(),
      // Refresh the review and count, including a Starter projection left over after approval.
      userId && (standing === "pending" || (standing === "approved" && cachedStarter))
        ? load(userId)
        : Promise.resolve(),
    ]);
  }, [reloadOffers, refreshTrip, userId, standing, approval.canWork, refreshHours, reloadEarnings]);

  useLiveRefresh(["dispatch", "orders", "identity", "approvals", "settings"], () => reloadAll());
  useLiveRefresh(["catalog", "availability", "services", "approvals", "identity", "settings"], reloadShops, { refreshOnFocus: true });

  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      // At once, not a render later: exactly one surface may answer an offer.
      setMapFocused(true);
      void reloadAll(true);
      return () => {
        setFocused(false);
        setMapFocused(false);
      };
    }, [reloadAll]),
  );

  // A quiet fallback under the live invalidations while waiting for work.
  useEffect(() => {
    if (!focused || !online || inTrip || !approval.canWork) return;
    const handle = setInterval(() => void reloadOffers(), OFFER_POLL_MS);
    return () => clearInterval(handle);
  }, [focused, online, inTrip, approval.canWork, reloadOffers]);

  const serverNow = now + clockOffset;
  // Answered anywhere — here or on another screen — never drawn again from an older snapshot.
  const answered = useLiveOffer((s) => s.answered);
  const offer =
    !trip && approval.canWork ? currentOffer(withoutAnswered(offers ?? NO_ORDERS, answered), userId, serverNow) : null;
  const showOffer = Boolean(
    offer &&
      !inTrip &&
      (online ||
        offer.id === pushedOffer ||
        offer.id === alertOffer ||
        (offer.id === openingId && isOpeningOffer(openingStatus))),
  );
  // An alert-opened offer still on its way: say so, never "Waiting for an offer".
  const opening = !inTrip && !showOffer && approval.canWork && isOpeningOffer(openingStatus);

  // Once the alert's card is up it stays up, whatever the switch says.
  if (showOffer && offer && offer.id === openingId && alertOffer !== openingId) setAlertOffer(openingId);
  /*
    The alert's offer has reached the screen, or has nothing to open into (a
    trip in hand, an account not approved). Either settles the tap. A `gone`
    tap stays until the next one, and the panel says so in the meantime.
  */
  useEffect(() => {
    if (!isOpeningOffer(openingStatus)) return;
    if ((showOffer && offer?.id === openingId) || inTrip || !approval.canWork) useOfferOpening.getState().clear();
  }, [openingStatus, openingId, inTrip, approval.canWork, showOffer, offer?.id]);
  // Never "opening" forever: past the API's own request bound, the tap has
  // nothing more to say and the panel goes back to its usual line.
  useEffect(() => {
    if (!isOpeningOffer(openingStatus)) return;
    const handle = setTimeout(() => {
      if (isOpeningOffer(useOfferOpening.getState().status)) useOfferOpening.getState().clear();
    }, OPENING_LIMIT_MS);
    return () => clearTimeout(handle);
  }, [openingStatus, openingId]);
  const outcome =
    lastOutcome ??
    (openingStatus === "gone" && approval.canWork
      ? "That job offer is no longer available. It timed out or went to another rider. New offers appear here."
      : null);

  // The countdown ticks fast; otherwise a slow tick keeps a fix's age honest.
  const tickMs = offer ? COUNTDOWN_TICK_MS : focused ? FRESHNESS_TICK_MS : null;
  useEffect(() => {
    if (tickMs == null) return;
    const handle = setInterval(() => setNow(Date.now()), tickMs);
    return () => clearInterval(handle);
  }, [tickMs]);

  /*
    An offer that leaves the screen without a tap timed out or was taken back.
    Say which, once, in the panel — then read the pool again, because the
    server has already moved it to the next rider.
  */
  const shown = useRef<api.Order | null>(null);
  useEffect(() => {
    const previous = shown.current;
    shown.current = showOffer ? offer : null;
    if (showOffer && offer && offer.id !== previous?.id) {
      setLastOutcome(null);
      if (useOfferOpening.getState().status === "gone") useOfferOpening.getState().clear();
      setOfferError(null);
    }
    if (!previous || (offer && offer.id === previous.id) || acted.current.has(previous.id)) return;
    // Answered on another screen: it left because of the rider, not the clock.
    if (withoutAnswered([previous], useLiveOffer.getState().answered).length === 0) return;
    const expiresAt = Date.parse(previous.dispatchOffer?.expiresAt ?? "");
    setLastOutcome(
      Number.isFinite(expiresAt) && expiresAt <= Date.now() + clockOffset
        ? OFFER_LEFT_COPY.timedOut
        : OFFER_LEFT_COPY.gone,
    );
    void reloadOffers();
  }, [offer, showOffer, clockOffset, reloadOffers]);

  // Sheets hold while an offer is drawn here, and the app shell draws none
  // while the map is in front (`store/liveOffer.ts`).
  const shownOfferId = focused && showOffer && offer ? offer.id : null;
  useEffect(() => {
    setShownOffer(shownOfferId);
  }, [shownOfferId]);
  // Alerts for this card, or for offers that have ended, leave the shade (gridgo-rider#260).
  useOfferAlertCleanup({
    focused,
    liveOrderIds:
      offers && approval.canWork
        ? liveOffers(withoutAnswered(offers, answered), userId, serverNow).map((live) => live.id)
        : null,
    shownOrderId: shownOfferId,
    readSentAt: offersSentAt,
  });
  useEffect(() => {
    setMapFocused(focused);
  }, [focused]);
  useEffect(
    () => () => {
      setShownOffer(null);
      setMapFocused(false);
    },
    [],
  );

  /*
    An offer that arrived while a sheet covered this map (gridgo-rider#248).
    Once a read at least as new as the one that found it is in hand, it is
    either on screen now, or it ran out (or was taken back) under the sheet —
    and the rider is told so rather than nothing.
  */
  const covered = useLiveOffer((s) => s.covered);
  const coverSettles = Boolean(
    covered &&
      focused &&
      (inTrip || !approval.canWork || (offersSentAt != null && offersSentAt >= covered.readSentAt)),
  );
  const [settledCover, setSettledCover] = useState<CoveredOffer | null>(null);
  if (covered && coverSettles && settledCover !== covered) {
    setSettledCover(covered);
    if (!inTrip && approval.canWork && !(showOffer && offer?.id === covered.orderId)) {
      const expiresAt = Date.parse(covered.expiresAt ?? "");
      setLastOutcome(
        Number.isFinite(expiresAt) && expiresAt <= serverNow ? COVERED_OFFER_COPY.timedOut : COVERED_OFFER_COPY.gone,
      );
    }
  }
  useEffect(() => {
    if (settledCover) clearCoveredOffer(settledCover.orderId);
  }, [settledCover]);

  // The rider: their own fix while idle, the trip's tracked fix on a job.
  const idleLocation = useRiderLocation({ enabled: focused && !inTrip, avoidSettingsPrompt: preview });
  // Published by the root-mounted `useTripTracking`, which owns GPS on a job.
  const tripLocation = useTripLocation();
  /*
    Never a position without its age (`lib/locationFreshness.ts`). On a job the
    panel says how old the fix is, and a fix that is not live draws no route —
    an old origin would make a confident line out of where the rider was. The
    idle map draws a dot that has gone stale as last known, hollow and grey.
  */
  const tripFreshness = useTripFixFreshness(inTrip ? trip : null);
  const liveFix = tripFreshness?.level === "live";
  const idleFresh = idleLocation.fixAtMs != null && now - idleLocation.fixAtMs < STALE_FIX_MS;
  const here = inTrip ? tripLocation.coords : idleLocation.coords;
  const { from: routeFrom, route: shownRoute, progress, offRoute } = useTripRoad(
    inTrip && liveFix ? tripLocation.coords : null,
    heading?.point ?? null,
    preview,
  );
  const turns = useMemo(() => upcomingTurns(shownRoute?.turns, progress), [shownRoute, progress]);
  const remainingMetres = shownRoute && progress != null
    ? Math.max(0, shownRoute.distanceMetres - progress)
    : null;

  useEffect(() => {
    if (centeredOnMe.current || !idleLocation.coords) return;
    centeredOnMe.current = true;
    setView(firstOpenView(idleLocation.coords, DAVAO_MAP_CENTER, DAVAO_MAP_ZOOM));
  }, [idleLocation.coords]);

  const offerPickup = offer ? tripShop(offer) : null;
  const offerDropoff = offer ? tripDestination(offer) : null;
  // Share the offer sheet's pickup-to-destination route with its map. Never
  // request a route from the rider's idle location.
  const { route: offerRoute } = useRoute({
    enabled: preview && showOffer,
    from: offerPickup?.point ?? null,
    to: offerDropoff?.point ?? null,
  });
  const [viewedOffer, setViewedOffer] = useState<string | null>(null);
  const offerLegId = offer?.activeTrip?.id ?? offer?.id;
  if (showOffer && offerLegId && offerPickup?.point && viewedOffer !== offerLegId) {
    setViewedOffer(offerLegId);
    setView(viewOn(offerPickup.point, 14));
  }

  const audience = trip ? tripLocationAudience(trip) : null;
  const locationHealth = useLocationHealth({
    enabled: focused && approval.canWork && audience != null,
    watcher: audience ?? "client",
  });
  // Only a position that really is poor raises the chip (`locationNeedsAttention`).
  const attention = useAttention(
    locationNeedsAttention({
      freshness: tripFreshness,
      accuracyMetres: tripLocation.accuracy,
      issues: locationHealth.issues.map((issue) => issue.key),
    })
      ? 1
      : 0,
  );

  const todayMinor = useMemo(
    () => (orders ? summariseEarnings(orders, userId).todayMinor : null),
    [orders, userId],
  );
  const badges = useMemo(() => shopOrderBadges([offer, trip]), [offer, trip]);
  const selectedShop = shops.find((entry) => entry.id === selectedId) ?? null;
  const places = useMemo(() => shopsToMapPlaces(shops, badges), [shops, badges]);
  const groupRows = useMemo(
    () =>
      (groupIds ?? []).flatMap((id) => {
        const entry = shops.find((row) => row.id === id);
        return entry ? [{ id, name: entry.name, address: entry.address }] : [];
      }),
    [groupIds, shops],
  );
  function pickPlace(id: string) {
    setGroupIds(null);
    setSelectedId(id);
  }
  // An offer or a job takes the map's foot: a building's list does not wait under it.
  if ((inTrip || showOffer) && groupIds) setGroupIds(null);

  async function toggleOnline() {
    if (!userId || !approval.canWork) return;
    if (online && trip && step && step !== "done") {
      const ok = await askConfirm({
        question: "Go offline during this job?",
        consequence:
          "This job carries on, and your location is still shared until it is delivered. You will not see new offers until you go online again.",
        confirmLabel: "Go offline",
        cancelLabel: "Stay online",
      });
      if (!ok) return;
    }
    setRiderOnline(userId, !online);
    setLastOutcome(null);
    if (useOfferOpening.getState().status === "gone") useOfferOpening.getState().clear();
    if (!online) void reloadOffers();
  }

  async function accept() {
    // Held synchronously across every card: a second press before this re-renders finds it taken.
    // Only while the map is the surface in front: the shell answers everywhere else.
    if (!offer || offerBusy || offerAnswerInFlight(offer) || !useLiveOffer.getState().mapFocused) return;
    setOfferBusy("accept");
    setOfferError(null);
    const answered = offer;
    const result = await acceptDispatchOffer(answered, {
      onAccepted: () => {
        acted.current.add(answered.id);
        offerBarrier();
        setOffers(NO_ORDERS);
      },
    });
    if (!result.ok && !("inFlight" in result)) {
      if (result.closed) adoptHours(result.closed);
      setOfferError(result.message);
      void reloadOffers();
    }
    setOfferBusy(null);
  }

  async function decline() {
    if (!offer || !offerIdOf(offer) || offerBusy || offerAnswerInFlight(offer) || !useLiveOffer.getState().mapFocused) return;
    setOfferBusy("decline");
    setOfferError(null);
    const answered = offer;
    const result = await declineDispatchOffer(answered);
    if (result.ok) {
      acted.current.add(answered.id);
      offerBarrier();
      setOffers((current) => current?.filter((order) => order.id !== answered.id) ?? current);
      setLastOutcome(DECLINED_LINE);
    } else if (!("inFlight" in result)) {
      setOfferError(result.message);
    }
    void reloadOffers();
    setOfferBusy(null);
  }

  // A successful delivery leaves the active list on focus. Keep only its
  // receipt until dismissed. A real offer or assignment always takes priority.
  const [finished, setFinished] = useState<ReturnType<typeof deliverySummary> | "dismissed" | null>(null);
  const receipt = useMemo(() =>
    preview && userId && step === "done" && trip?.riderId === userId
      ? deliverySummary(trip, cash)
      : null, [preview, userId, step, trip, cash]);
  if (!preview || !approval.canWork || !userId || showOffer || opening || (trip && !receipt)) {
    if (finished) setFinished(null);
  } else if (finished === "dismissed") {
    if (!receipt) setFinished(null);
  } else if (receipt && finished !== receipt) {
    setFinished(receipt);
  } else if (finished && finished.owner !== userId) {
    setFinished(null);
  }

  const action = trip && step ? tripStepAction(trip, phase, step, cash) : null;

  async function runStep() {
    if (!trip || !action || stepBusy) return;
    setStepError(null);
    if (action.kind === "refresh") {
      setStepBusy(true);
      try {
        await Promise.all([reloadCash(), refreshTrip(userId, "refresh")]);
      } finally {
        setStepBusy(false);
      }
      return;
    }
    if (action.kind === "open") {
      router.push({ pathname: action.route, params: { orderId: trip.id } });
      return;
    }
    if (action.kind !== "arrive_shop" && action.kind !== "arrive_destination") return;
    const officePickup = action.kind === "arrive_shop" && trip.activeTrip?.kind === "redelivery";
    setStepBusy(true);
    try {
      if (trip.fulfillmentMode === "delivery" && !officePickup) {
        const next =
          action.kind === "arrive_shop"
            ? await api.recordShopMilestone(trip.id, "at_shop")
            : await api.recordArrival(trip.id);
        if (useActiveTrip.getState().order === trip) setOrder(next);
      }
    } catch (e) {
      // A progress notice, never a gate: the step still opens, and the
      // delivery screen asks for the arrival again if the receipt needs it.
      setStepError(
        action.kind === "arrive_shop"
          ? "The shop was not told you arrived. Carry on with the check."
          : api.tripRefusal(e, "Your arrival was not recorded. The handover screen will ask again.").message,
      );
    } finally {
      markArrival(trip.activeTrip?.id ?? trip.id, action.kind === "arrive_shop" ? "shop" : "destination");
      setStepBusy(false);
    }
    if (action.kind === "arrive_destination") {
      router.push({ pathname: action.then, params: { orderId: trip.id } });
    }
  }

  function recenter() {
    const target = idleLocation.coords ?? DAVAO_MAP_CENTER;
    const next = viewOn(target, idleLocation.coords ? 15 : DAVAO_MAP_ZOOM);
    setView((previous) => preview ? { ...next, request: (previous?.request ?? 0) + 1 } : next);
  }

  const shop = trip ? tripShop(trip) : null;
  const status = !approval.canWork ? "review" : online ? "online" : "offline";
  const application = useOwnApplication();
  const starter = standing === "pending" ? starterBanner(application, inTrip) : null;
  const held = phase === "pickup_blocked";
  const officePickup = shop?.kind === "office";
  const railSteps = tripRail(step, held, officePickup, destination?.kind === "office");
  const railCurrent = railSteps.findIndex((s) => s.key === step);
  // With the tab bar gone, the panel itself has to clear the home indicator.
  const bottomInset = inTrip && step !== "done" ? insets.bottom : 0;

  // Keep the route readable even on a long cash offer. On shorter screens
  // leave enough space for the countdown, scrollable details and decisions.
  const panelSpace = Math.max(0, screenHeight - Math.max(insets.top, topHeight) - (inTrip ? bottomInset : LOCATE_ROW));
  const panelLimit = preview ? panelSpace - Math.min(204, Math.max(0, panelSpace - 320)) : panelSpace;

  const summary = !heading
    ? null
    : tripFreshness?.level === "stale"
      ? "Route paused until your position updates"
      : tripFreshness?.level === "off"
        ? "Route paused while location is off"
        : !routeFrom
          ? "Waiting for your position…"
          : offRoute
            ? "Waiting for a new route"
            : shownRoute
              ? routeSummaryLabel(remainingMetres == null ? shownRoute : { ...shownRoute, distanceMetres: remainingMetres })
              : "Measuring the route…";
  // A previous handover milestone still unlocks proof when a return is
  // rejected. Only the live fix can place the rider at that stop now.
  const atStop = preview && (step === "check" || step === "hand_over")
    && (remainingMetres == null || remainingMetres <= ARRIVAL_RADIUS_METRES)
    && shouldAnnounceArrival({
      orderId: trip?.id,
      stop: heading,
      rider: tripLocation.coords,
      accuracyMetres: tripLocation.accuracy,
      freshness: tripFreshness?.level ?? "off",
    }).inside;
  const controls = (
    <MapStatusStrip
      offering={showOffer}
      trip={inTrip && step !== "done"}
      status={status}
      reviewLabel={approval.chip}
      todayMinor={approval.canWork ? todayMinor : null}
      online={online}
      onToggleOnline={approval.canWork ? () => void toggleOnline() : undefined}
    />
  );

  return (
    <Screen edges={preview ? ["left", "right"] : []}>
      <View
        className="flex-1"
        onLayout={(event) => setScreenHeight(Math.round(event.nativeEvent.layout.height))}
        pointerEvents={focused ? "auto" : "none"}
        // The Leaflet iframe is its own compositor surface on web: hide it
        // with the tab, or it keeps eating clicks on the next one.
        style={Platform.OS === "web" ? ({ visibility: focused ? "visible" : "hidden" } as ViewStyle) : undefined}
      >
        {inTrip && trip ? (
          <TripMap
            pickup={shop?.point ?? null}
            dropoff={destination?.point ?? null}
            pickupLabel={shop?.label ?? "Shop"}
            dropoffLabel={destination?.label ?? "Client"}
            pickupKind={shop?.kind ?? "shop"}
            dropoffKind={destination?.kind === "office" ? "office" : "client"}
            focus={heading?.cardKind ?? null}
            returning={heading?.returning}
            routeCoordinates={shownRoute?.coordinates ?? []}
            routeUnavailable={Boolean(shownRoute && !shownRoute.routed)}
            rider={tripLocation.coords}
            riderAccuracy={tripLocation.accuracy}
            riderHeading={liveFix ? tripLocation.heading : null}
            riderStale={Boolean(tripLocation.coords) && !liveFix}
            safeTop={topHeight}
            safeBottom={bottomHeight}
          />
        ) : (
          <BrowseMap
            places={places}
            offerRoad={preview && showOffer && offerRoute?.routed ? offerRoute.coordinates : undefined}
            rider={here}
            riderHeading={idleFresh ? idleLocation.heading : null}
            riderStale={Boolean(here) && !idleFresh}
            view={view}
            interactive={focused}
            safeTop={topHeight}
            safeBottom={preview ? footHeight : bottomHeight}
            fanInsetBottom={footHeight}
            selectedPlaceId={selectedId}
            onSelectPlace={pickPlace}
            onGroup={setGroupIds}
            stops={
              showOffer && offer && offerPickup && offerDropoff
                ? {
                    pickup: offerPickup.point,
                    pickupKind: offerPickup.kind === "office" ? "office" : "shop",
                    dropoff: offerDropoff.point,
                    dropoffKind: offerDropoff.kind === "office" ? "office" : "client",
                    pickupLabel: offerPickup.label,
                    dropoffLabel: offerDropoff.label,
                    pickupId: pickupPlaceId(offer) ?? null,
                  }
                : null
            }
          />
        )}

        <View
          pointerEvents="box-none"
          className="absolute inset-x-0 top-0 gap-2 px-4"
          style={{ paddingTop: insets.top + 8 }}
          onLayout={(event) => setTopHeight(Math.round(event.nativeEvent.layout.height))}
        >
          {preview && heading && step && step !== "done" ? (
            <RideGuide atStop={atStop} home={Boolean(trip && isHomePrinter(trip))} step={step} stop={heading} remainingMetres={remainingMetres} turns={turns}
              summary={summary ?? "Waiting for your position…"} held={held} missingHandoff={missingHandoff} starting={!returnReview && phase === "start_delivery"} />
          ) : controls}
          {!preview && inTrip && !returnReview && step !== "done" ? (
            <View className="rounded-card border border-outline bg-surface px-2 pb-2 pt-3" testID="trip-rail">
              <StepRail
                steps={railSteps}
                accessibilityLabel={
                  held
                    ? officePickup ? "Trip on hold at the office check." : "Trip on hold at the shop check."
                    : `Trip step ${railCurrent + 1} of ${railSteps.length}: ${railSteps[railCurrent]?.label ?? ""}.`
                }
              />
            </View>
          ) : null}
          {attention ? <AttentionChip summary={attention} wrap={inTrip && step !== "done"} /> : null}
        </View>

        <View
          pointerEvents="box-none"
          className="absolute inset-x-0 bottom-0"
          testID="map-foot"
          onLayout={(event) => setFootHeight(Math.round(event.nativeEvent.layout.height))}
        >
          {!inTrip && !showOffer && groupRows.length ? (
            <PlaceGroupList
              rows={groupRows}
              // Between the top strip and the locate button: it scrolls rather than covering them.
              maxHeight={groupListHeight(screenHeight, topHeight, bottomHeight)}
              onPick={pickPlace}
              onClose={() => setGroupIds(null)}
            />
          ) : !inTrip && !showOffer && selectedShop ? (
            <View className="mx-4 mb-3 flex-row items-start gap-3 rounded-card border border-outline bg-surface p-4" testID="map-place-card">
              <View className="min-w-0 flex-1">
                <Text className="text-h3 text-text-primary">{selectedShop.name}</Text>
                <Text className="mt-0.5 text-body text-text-secondary">{selectedShop.address}</Text>
              </View>
              <Pressable
                onPress={() => setSelectedId(null)}
                accessibilityRole="button"
                accessibilityLabel={selectedShop.kind === "office" ? "Close office details" : "Close shop details"}
                className="-mr-2 -mt-2 h-11 w-11 items-center justify-center"
              >
                <X size={20} color={colors.textSecondary} strokeWidth={2} />
              </Pressable>
            </View>
          ) : null}
          {!inTrip ? (
            <View pointerEvents="box-none" className="items-end px-4 pb-3">
              <Pressable
                onPress={recenter}
                accessibilityRole="button"
                accessibilityLabel="Center the map on you"
                className="h-12 w-12 items-center justify-center rounded-pill border border-outline bg-surface"
                testID="map-recenter"
              >
                <LocateFixed size={22} color={colors.textPrimary} strokeWidth={2} />
              </Pressable>
            </View>
          ) : null}

          <View
            style={{ paddingBottom: bottomInset }}
            className={bottomInset ? "bg-surface" : undefined}
            onLayout={(event) => setBottomHeight(Math.round(event.nativeEvent.layout.height))}
          >
            {inTrip && trip && step && action ? (
              <TripPanel
                trip={trip}
                phase={phase}
                missingHandoff={missingHandoff}
                step={step}
                maxHeight={panelLimit}
                action={action}
                stop={heading}
                routeSummary={summary}
                turns={turns}
                controls={preview && heading && step !== "done" ? controls : null}
                position={tripFreshness}
                busy={stepBusy}
                error={returnReview ? cashError : stepError}
                onAction={() => void runStep()}
                onDone={() => {
                  if (preview) setFinished("dismissed");
                  void refreshTrip(userId, "refresh");
                }}
                cash={cash}
                routeSeconds={shownRoute?.durationSeconds ?? null}
              />
            ) : showOffer && offer ? (
              <View onLayout={() => traceStartup("offer_visible")}>
                <OfferSheet
                  offer={offer}
                  offerRoad={preview ? offerRoute : undefined}
                  maxHeight={panelLimit}
                  secondsLeft={offerSecondsLeft(offer, serverNow)}
                  fractionLeft={offerFractionLeft(offer, serverNow)}
                  busy={offerBusy}
                  error={offerError}
                  onAccept={() => void accept()}
                  onDecline={() => void decline()}
                />
              </View>
            ) : opening ? (
              <OfferOpeningPanel failed={openingStatus === "failed"} />
            ) : preview && approval.canWork && finished && finished !== "dismissed" && finished.owner === userId ? (
              <DeliveryTicket summary={finished} onDone={() => setFinished(null)} />
            ) : (
              <>
              {starter && !selectedShop ? <StarterBanner banner={starter} /> : null}
              <OnlinePanel
                online={online}
                canWork={approval.canWork}
                offerWaiting={Boolean(offer) && !online}
                closedLine={approval.canWork ? hours.opensLine : null}
                lastOutcome={outcome}
                loadError={online ? offersError : null}
                limitLine={starterOffersClosedLine(starter?.standing ?? null)}
                blockedLine={approval.canWork ? null : approvalBlockedLine(standing)}
                keepAliveLine={keepAliveNotice ? KEEP_ALIVE_REFUSED_LINE : null}
                onToggle={() => void toggleOnline()}
              />
              </>
            )}
          </View>
        </View>
      </View>
    </Screen>
  );
}
