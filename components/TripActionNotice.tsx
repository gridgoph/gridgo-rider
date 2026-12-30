import { refusalText } from "@/lib/riderRefusals";
import { InlineNotice } from "@/components/InlineNotice";
import { useTripAction, type TripActionStep } from "@/store/tripActions";

/** A late refusal can contradict the last order read until the next refresh. */
export function useMissingHandoff(orderId: string | null) {
  const start = useTripAction(orderId, "start");
  return start?.status === "failed" && start.refusal.step === "handoff";
}

const TITLE: Record<TripActionStep, string> = {
  start: "Trip not started",
  arrived_packed: "Already packed: not recorded",
};

type Props = {
  orderId: string;
  step: TripActionStep;
  office?: boolean;
  /** Opens the step's sheet again. */
  onRetry: () => void;
};

/**
 * A Set off or Already packed request that failed after its sheet had gone —
 * dragged away, or stepped aside for a job offer (`store/tripActions.ts`).
 * Said on the trip screen the rider is back on, with the way to try again.
 *
 * Try again only opens the sheet. The failure stays until a retry is actually
 * sent or the rider closes the sheet that shows it: a reopened sheet can step
 * aside for an offer at once, and the failure must still be here after.
 */
export function TripActionNotice({ orderId, step, onRetry, office = false }: Props) {
  const action = useTripAction(orderId, step);
  if (action?.status !== "failed") return null;
  return (
    <InlineNotice
      tone="error"
      icon="circle-x"
      title={TITLE[step]}
      body={refusalText(action.refusal, office)}
      actionLabel="Try again"
      onAction={onRetry}
    />
  );
}
