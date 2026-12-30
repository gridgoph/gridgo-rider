import { InlineNotice } from "@/components/InlineNotice";
import type { Order } from "@/lib/api";
import { returnFare, returnInstruction, type CashStage } from "@/lib/cash";

export function CashReturnNotice({ order, stage, error, onRefresh }: {
  order: Order;
  stage: CashStage;
  error?: string | null;
  onRefresh: () => void;
}) {
  if (stage === "returned") {
    return (
      <InlineNotice
        tone="success"
        icon="circle-check"
        title="Returned to GRIDGO Office"
        body={`The shop payment is back in your wallet. ${returnFare(order)?.label ?? "Check Wallet"}.`}
      />
    );
  }
  const pending = stage === "returning";
  const instruction = pending
    ? returnInstruction(order)
    : "Keep the package with you until the cash record loads.";
  return (
    <InlineNotice
      tone="warning"
      icon="clock"
      title={pending ? "No-show reported" : "Checking this job"}
      body={error ? `${instruction} ${error}` : instruction}
      actionLabel={pending ? "Check return status" : "Check trip status"}
      onAction={onRefresh}
    />
  );
}
