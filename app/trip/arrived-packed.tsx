import { useDesignPreview } from "@/hooks/useDesignPreview";
import { refusalText } from "@/lib/riderRefusals";
import { useLocalSearchParams } from "expo-router";
import { Text, View } from "react-native";

import { ConfirmSheetBody } from "@/components/ConfirmSheetBody";
import { InlineNotice } from "@/components/InlineNotice";
import { ConfirmSheetSkeleton } from "@/components/SkeletonScreens";
import { useTripOrder } from "@/hooks/useTripOrder";
import { useTripSheetYield } from "@/hooks/useTripSheetYield";
import * as api from "@/lib/api";
import { shopDisplayName } from "@/lib/handoffSignature";
import { isHomePrinter } from "@/lib/homePrinter";
import { clearTripActionFailure, runTripAction, useTripAction } from "@/store/tripActions";

/**
 * "The shop had packed it before I could check it."
 *
 * A sheet rather than a tap on the pickup screen, because it cannot be taken
 * back: the server keeps it on the shop's record for Operations. It does not
 * excuse the check — the rider still asks for every piece to be unpacked —
 * which is why the sheet says what happens next rather than only what is
 * recorded (gridgo-api `docs/SHOP_HANDOVER_API.md`, step 1).
 */
export default function ArrivedPackedSheet() {
  const { orderId } = useLocalSearchParams<{ orderId?: string }>();
  const id = typeof orderId === "string" ? orderId : null;
  const { order, loading, error: loadError } = useTripOrder(id);
  // The request is the job's, not this sheet's (`store/tripActions.ts`).
  const action = useTripAction(id, "arrived_packed");
  // A job offer closes this sheet, unanswered, so the offer can be seen.
  const { dismiss } = useTripSheetYield(action);
  const busy = action?.status === "pending";
  const office = useDesignPreview() && order?.activeTrip?.kind === "redelivery";
  const submitError = action?.status === "failed" ? action.refusal : null;

  async function record() {
    if (!order) return;
    const result = await runTripAction(
      order.id,
      "arrived_packed",
      () => api.markArrivedPacked(order.id),
      office ? "It was not recorded. Try again or tell Operations." : "It was not recorded. Try again, or tell Operations in the shop chat.",
    );
    if (result === "done") dismiss();
  }

  // Closing after reading a failure: it has been seen, the pickup screen need not repeat it.
  function close() {
    if (id) clearTripActionFailure(id, "arrived_packed");
    dismiss();
  }

  if (loading) {
    return <ConfirmSheetSkeleton cancelLabel="Not packed" onCancel={close} />;
  }

  if (!order) {
    return (
      <View className="px-4 pt-4">
        <InlineNotice
          tone="error"
          icon="circle-x"
          title="This job did not load"
          body={loadError ?? "Go back to the pickup checks and try again."}
          actionLabel="Back to the checks"
          onAction={close}
        />
      </View>
    );
  }

  return (
    <ConfirmSheetBody
      question="Record that it was already packed?"
      body={order.activeTrip?.kind === "redelivery"
        ? "GRIDGO records this against the original shop and tells Operations. This cannot be undone."
        : `GRIDGO notes on ${isHomePrinter(order) ? "the home printer" : shopDisplayName(order)}'s record that the job was packed before you could check it, and tells Operations. This cannot be undone.`}
      confirmLabel="Yes, it was packed"
      cancelLabel="Not packed"
      busy={busy}
      busyLabel="Recording…"
      onConfirm={() => void record()}
      onCancel={close}
    >
      {submitError ? (
        <InlineNotice
          tone="error"
          icon="circle-x"
          title="Not recorded"
          body={refusalText(submitError, office)}
          {...(submitError.step ? { actionLabel: "Go back", onAction: close } : {})}
        />
      ) : (
        <Text className="text-caption text-text-muted">
          You still check every piece. Ask {order.activeTrip?.kind === "redelivery" ? "office staff" : "the shop"} to unpack it, then run the six checks.
        </Text>
      )}
    </ConfirmSheetBody>
  );
}
