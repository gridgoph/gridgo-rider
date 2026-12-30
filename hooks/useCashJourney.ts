import { useCashNoShowRecord } from "@/hooks/useCashNoShowRecord";
import { useOrderCash } from "@/hooks/useOrderCash";
import type { Order } from "@/lib/api";
import { cashStage, currentNoShowReport, isCashTrip, type CashStage } from "@/lib/cash";
import { useCashNoShow } from "@/store/cashNoShow";

/** A report changes the route without changing the order state. The POST
 * returns only a version. A GET from before it must not reopen collection. */
export function useCashJourney(order: Order | null) {
  const job = isCashTrip(order) ? order : null;
  const cash = useOrderCash(job);
  const id = job?.id ?? null;
  const proofRevision = useCashNoShow(s => id ? s.waits[id]?.proofRevision ?? 0 : 0);
  const applied = useCashNoShow(s => id ? s.serverVersion[id] : undefined);
  const minimum = Math.max(applied ?? 0, job?.cash?.version ?? 0);
  const current = cash.detail && (job?.state === "rider_assigned" || cash.detail.version >= minimum) ? cash.detail : null;
  const record = useCashNoShowRecord(id, job, current);
  let stage: CashStage = cashStage(job, current);
  const riding = job?.state === "out_for_delivery" || job?.state === "picked_up";
  if (riding && stage !== "returned" && stage !== "collected" && job.cash?.status !== "collected") {
    // Current detail can confirm the report before the store updates.
    // Otherwise only a versioned report can stand in for a delayed read.
    if (currentNoShowReport(job, record, applied)) stage = "returning";
    else if (!current || (record?.reportedAtMs && !current.noShowReportedAt)) stage = "checking";
  }
  return {
    ...cash, detail: current, record, stage, proofRevision,
    hold: stage === "checking" || stage === "returning" || stage === "returned",
    version: Math.max(minimum, current?.version ?? 0),
  };
}
