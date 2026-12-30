import { formatPhp } from "@/lib/api";
import { isPastJob } from "@/lib/riderHistory";
import { returnFare } from "@/lib/cash";
import { tripDestination } from "@/lib/tripNav";
import { useLocalSearchParams, useRouter } from "expo-router";
import { ScrollView, Text, View } from "react-native";

import { DeliveryChatRow } from "@/components/DeliveryChatRow";
import { InlineNotice } from "@/components/InlineNotice";
import { OrderStageBar } from "@/components/OrderStageBar";
import { Screen } from "@/components/Screen";
import { PastJobDetailSkeleton } from "@/components/SkeletonScreens";
import { RiderPayRows } from "@/components/RiderPayRows";
import { SpecRow } from "@/components/SpecRow";
import { OrderReference } from "@/components/OrderReference";
import { DeliveryPart } from "@/components/DeliveryPart";
import { StatusChip } from "@/components/StatusChip";
import { TripTimeline } from "@/components/TripTimeline";
import { useTripOrder } from "@/hooks/useTripOrder";
import { deliveryChatOf, deliveryChatRoute } from "@/lib/deliveryChat";
import { pickupChatOf, pickupChatRoute } from "@/lib/pickupChat";
import { orderStage } from "@/lib/orderStage";
import {
  orderStateChip,
  pickupLabel,
} from "@/lib/riderOrder";
import { useSession } from "@/store/session";

/**
 * One accepted job, after the fact: where it ended, how far it got, and the
 * full newest-first trail — the same HISTORY language as the live trip.
 */
export default function PastJobScreen() {
  const user = useSession((s) => s.user);
  const router = useRouter();
  const { orderId } = useLocalSearchParams<{ orderId?: string }>();
  const id = typeof orderId === "string" ? orderId : null;
  const { order: latest, loading, error, reload } = useTripOrder(id);
  // A redelivery can reuse this order ID and be readable as a new offer
  // while this screen stays open. Recheck the same eligibility as the list.
  const order = latest && isPastJob(latest, user?.id ?? null) ? latest : null;

  const fare = order && returnFare(order);
  const chip = order && !fare ? orderStateChip(order) : null;
  const progress = order && !fare ? orderStage(order) : null;
  // Readable for a day after delivery, then the API removes it.
  const deliveryChat = deliveryChatOf(order);
  const pickupChat = pickupChatOf(order);

  return (
    <Screen edges={["bottom"]}>
      <ScrollView className="flex-1" contentContainerClassName="gg-page gap-6 pb-10 pt-4">
        {loading ? <PastJobDetailSkeleton /> : null}

        {!loading && error ? (
          <InlineNotice
            tone="error"
            icon="circle-x"
            title="This job did not load"
            body={error}
            actionLabel="Try again"
            onAction={() => void reload()}
          />
        ) : null}

        {!loading && latest && !order && !error ? (
          <InlineNotice
            tone="info"
            icon="info"
            title="This job is no longer in your past jobs"
            body="Check Wallet for any earlier payments."
            actionLabel="Back to past jobs"
            onAction={() => router.dismissTo("/past-jobs")}
          />
        ) : null}

        {!loading && order ? (
          <>
            <View className="gap-3">
              <View className="flex-row items-start justify-between gap-3">
                <View className="min-w-0 flex-1 gap-1">
                  <Text className="text-h3 text-text-primary">{order.title}</Text>
                  <OrderReference id={order.id} />
                  <DeliveryPart order={order} />
                </View>
                {chip ? <StatusChip tone={chip.tone} label={chip.label} icon={chip.icon} /> : null}
              </View>
              <Text className="text-body text-text-secondary">{fare ? "Returned to GRIDGO Office" : progress?.summary}</Text>
            </View>

            {progress ? (
              <View className="gg-card">
                <OrderStageBar progress={progress} />
              </View>
            ) : null}

            {deliveryChat ? (
              <DeliveryChatRow chat={deliveryChat} onPress={() => router.push(deliveryChatRoute(order.id))} />
            ) : null}

            {pickupChat ? (
              <DeliveryChatRow party="shop" chat={pickupChat} onPress={() => router.push(pickupChatRoute(order.id))} />
            ) : null}

            {order.state === "cancelled" && order.cancellationReason ? (
              <Text className="text-body text-text-secondary">{order.cancellationReason}</Text>
            ) : null}

            <View className="gg-card-flush px-4">
              <SpecRow label="Pickup" value={pickupLabel(order)} />
              {fare ? (
                <SpecRow label={fare.label} value={fare.minor != null ? formatPhp(fare.minor)
                  : fare.label === "Fare pending" ? "Awaiting client repayment" : "See Wallet activity"} last />
              ) : (
                <>
                  <SpecRow label="Drop-off" value={tripDestination(order).label} />
                  {/* A cancelled job paid nothing, so its share is neither called earnings nor marked. */}
                  <RiderPayRows
                    order={order}
                    label={order.state === "cancelled" ? "Your share" : "You earned"}
                    marked={order.state !== "cancelled"}
                    last
                  />
                </>
              )}
            </View>

            <View className="gap-3">
              <Text className="text-overline text-text-muted">HISTORY</Text>
              <TripTimeline timeline={order.timeline} selfId={user?.id} />
            </View>
          </>
        ) : null}
      </ScrollView>
    </Screen>
  );
}
