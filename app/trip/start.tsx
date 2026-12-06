import { useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Text, View } from "react-native";

import { ConfirmSheetBody } from "@/components/ConfirmSheetBody";
import { InlineNotice } from "@/components/InlineNotice";
import { ConfirmSheetSkeleton } from "@/components/SkeletonScreens";
import { useTripOrder } from "@/hooks/useTripOrder";
import { useTripSheetYield } from "@/hooks/useTripSheetYield";
import * as api from "@/lib/api";
import { dropoffLabel } from "@/lib/riderOrder";
import type { RiderRefusal } from "@/lib/riderRefusals";
import { useActiveTrip } from "@/store/activeTrip";

/**
 * Leaving the shop with the package.
 *
 * This used to fire straight off a button with no confirmation, which is the
 * one step in the trip that starts location sharing and tells the client to
 * expect a rider. A sheet is the right weight for it: content-sized, dismissed
 * by dragging down or the back gesture, and cancelling costs nothing.
 */
export default function StartDeliverySheet() {
  const { orderId } = useLocalSearchParams<{ orderId?: string }>();
  const id = typeof orderId === "string" ? orderId : null;
  const { order, loading, error: loadError } = useTripOrder(id);
  const setOrder = useActiveTrip((s) => s.setOrder);

  const [busy, setBusy] = useState(false);
  // A job offer closes this sheet, unanswered, so the offer can be seen.
  const { dismiss } = useTripSheetYield(busy);
  const [submitError, setSubmitError] = useState<RiderRefusal | null>(null);

  async function start() {
    if (!order) return;
    setBusy(true);
    setSubmitError(null);
    try {
      setOrder(await api.transitionOrder(order.id, "out_for_delivery"));
      dismiss();
    } catch (e) {
      setSubmitError(
        api.tripRefusal(
          e,
          "The trip did not start. Try again before you leave the shop.",
        ),
      );
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return <ConfirmSheetSkeleton cancelLabel="Not yet" onCancel={() => dismiss()} />;
  }

  if (!order) {
    return (
      <View className="px-4 pt-4">
        <InlineNotice
          tone="error"
          icon="circle-x"
          title="This job did not load"
          body={loadError ?? "Go back to your trip and try again."}
          actionLabel="Back to the trip"
          onAction={() => dismiss()}
        />
      </View>
    );
  }

  return (
    <ConfirmSheetBody
      question="Set off for the client?"
      body={`GRIDGO starts sharing your position with the client and tells them you are on the way to ${dropoffLabel(order)}.`}
      confirmLabel="Yes, I am leaving now"
      cancelLabel="Not yet"
      busy={busy}
      busyLabel="Recording…"
      onConfirm={() => void start()}
      onCancel={() => dismiss()}
    >
      {submitError ? (
        <InlineNotice
          tone="error"
          icon="circle-x"
          title="Trip not started"
          body={submitError.message}
          {...(submitError.step ? { actionLabel: "Back to the trip", onAction: () => dismiss() } : {})}
        />
      ) : (
        <Text className="text-caption text-text-muted">
          Sharing stops the moment the delivery is closed. Nothing is kept on this phone.
        </Text>
      )}
    </ConfirmSheetBody>
  );
}
