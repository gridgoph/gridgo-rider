import { refusalText } from "@/lib/riderRefusals";
import { useLocalSearchParams } from "expo-router";
import { Text, View } from "react-native";

import { ConfirmSheetBody } from "@/components/ConfirmSheetBody";
import { CashReturnNotice } from "@/components/CashReturnNotice";
import { InlineNotice } from "@/components/InlineNotice";
import { ConfirmSheetSkeleton } from "@/components/SkeletonScreens";
import { useCashJourney } from "@/hooks/useCashJourney";
import { useDesignPreview } from "@/hooks/useDesignPreview";
import { useTripOrder } from "@/hooks/useTripOrder";
import { useTripSheetYield } from "@/hooks/useTripSheetYield";
import * as api from "@/lib/api";
import { doorWatchers, isOfficePickup, tripDestination } from "@/lib/tripNav";
import { clearTripActionFailure, runTripAction, useTripAction } from "@/store/tripActions";

/**
 * Leaving the shop with the package.
 *
 * This used to fire straight off a button with no confirmation, which is the
 * one step in the trip that tells the client to expect a rider. The client may
 * already see the rider by then: that is allowed from pickup, not from here, and
 * depends on this phone's location, which this sheet does not know. A sheet is
 * the right weight for it: content-sized, dismissed by dragging down or the
 * back gesture, and cancelling costs nothing.
 */
export default function StartDeliverySheet() {
  const preview = useDesignPreview();
  const { orderId } = useLocalSearchParams<{ orderId?: string }>();
  const id = typeof orderId === "string" ? orderId : null;
  const { order, loading, error: loadError } = useTripOrder(id);
  // The request is the job's, not this sheet's (`store/tripActions.ts`).
  const cash = useCashJourney(order);
  const action = useTripAction(id, "start");
  // A job offer closes this sheet, unanswered, so the offer can be seen.
  const { dismiss } = useTripSheetYield(action);
  const busy = action?.status === "pending";
  const office = order != null && isOfficePickup(order);
  const submitError = action?.status === "failed" ? action.refusal : null;

  async function start() {
    if (!order) return;
    const result = await runTripAction(
      order.id,
      "start",
      () => api.transitionOrder(order.id, "out_for_delivery"),
      office ? "Try starting the trip again before you leave GRIDGO Office." : "The trip did not start. Try again before you leave the shop.",
    );
    if (result === "done") dismiss();
  }

  // Closing after reading a failure: it has been seen, the trip screen need not repeat it.
  function close() {
    if (id) clearTripActionFailure(id, "start");
    dismiss();
  }

  if (loading) {
    return <ConfirmSheetSkeleton cancelLabel="Not yet" onCancel={close} />;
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
          onAction={close}
        />
      </View>
    );
  }

  if (cash.hold) {
    return (
      <View className="px-4 pt-4">
        <CashReturnNotice order={order} stage={cash.stage} error={cash.error} onRefresh={() => void cash.reload()} />
      </View>
    );
  }

  const destination = tripDestination(order);
  const toOffice = destination.kind === "office";
  const watchers = doorWatchers(order);
  return (
    <ConfirmSheetBody
      question={toOffice ? "Set off for GRIDGO Office?" : "Set off for the client?"}
      body={toOffice
        ? "Take the package to the GRIDGO counter. The client will collect it there."
        : preview
          ? `GRIDGO tells ${watchers} you are on the way to ${destination.label}. ${watchers === "the client" ? "The client" : "They"} may already see your location.`
          : `GRIDGO starts sharing your position with the client and tells them you are on the way to ${destination.label}.`}
      confirmLabel="Yes, I am leaving now"
      cancelLabel="Not yet"
      busy={busy}
      busyLabel="Recording…"
      onConfirm={() => void start()}
      onCancel={close}
    >
      {submitError ? (
        <InlineNotice
          tone="error"
          icon="circle-x"
          title="Trip not started"
          body={refusalText(submitError, office)}
          {...(submitError.step ? { actionLabel: "Back to the trip", onAction: close } : {})}
        />
      ) : (
        <Text className="text-caption text-text-muted">
          {toOffice
            ? "GRIDGO receives your location until drop-off. Nothing is kept on this phone."
            : "Sharing stops the moment the delivery is closed. Nothing is kept on this phone."}
        </Text>
      )}
    </ConfirmSheetBody>
  );
}
