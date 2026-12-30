import { useCashNoShowRecord } from "@/hooks/useCashNoShowRecord";
import { useOrderCash } from "@/hooks/useOrderCash";
import type { Order } from "@/lib/api";
import { cashStage, isCashTrip, type CashStage } from "@/lib/cash";
import { useCashNoShow } from "@/store/cashNoShow";

/** A report changes the route without changing the order state. The POST
 * returns only a version. A GET from before it must not reopen collection. */
export function useCashJourney(order: Order | null) {
  const job = isCashTrip(order) ? order : null;
  const cash = useOrderCash(job);
  const id = job?.id ?? null;
  const applied = useCashNoShow(s => id ? s.serverVersion[id] : undefined);
  const minimum = Math.max(applied ?? 0, job?.cash?.version ?? 0);
  const current = cash.detail && (job?.state === "rider_assigned" || cash.detail.version >= minimum) ? cash.detail : null;
  const record = useCashNoShowRecord(id, job, current);
  let stage: CashStage = cashStage(job, current);
  const riding = job?.state === "out_for_delivery" || job?.state === "picked_up";
  if (riding && stage !== "returned" && stage !== "collected" && job.cash?.status !== "collected") {
    // A newer order version may be a rejection. Reusing the old report
    // with that version would announce a second arrival at the office.
    if (!current && applied != null && applied < minimum) stage = "checking";
    else if (record?.reportedAtMs) stage = "returning";
    else if (!current) stage = "checking";
  }
  return {
    ...cash, detail: current, record, stage,
    hold: stage === "checking" || stage === "returning" || stage === "returned",
    version: Math.max(minimum, current?.version ?? 0),
  };
}
