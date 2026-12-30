import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";

import { useReadVersion } from "@/hooks/useReadVersion";
import type { TripOrderRead } from "@/hooks/useTripOrder";
import * as api from "@/lib/api";
import {
  RECEIPT_AUTO_RETRIES,
  RECEIPT_QUIET_FAILURES,
  receiptProblem,
  receiptRetryDelayMs,
  receiptStage,
  type AcknowledgementReceipt,
  type ReceiptLoad,
  type ReceiptProblem,
} from "@/lib/acknowledgementReceipt";

export type { ReceiptLoad } from "@/lib/acknowledgementReceipt";

type Options = {
  /** The job as the server returned it after the rider recorded arrival. */
  onOrder: (order: api.Order) => void;
  /**
   * Read the job again: `adopted` once a fresh copy is held; `refused` when
   * asking again cannot change the answer, which is never retried by itself.
   */
  verify: () => Promise<TripOrderRead>;
  /** The server closed the receipt: re-read the job to learn where it went. */
  onClosed: () => void;
  /**
   * A cash job: the receipt is issued by collecting the client's cash, never
   * prepared ahead of it — `prepareAcknowledgementReceipt` would only be
   * refused while the cash is unpaid.
   */
  cash?: boolean;
  /**
   * A cash job's money record as last read (its cash version and whether the
   * server has the collection). When it moves, the receipt is read again: a
   * collection whose reply was lost still issued the receipt, and the rider
   * gets it from the read instead of an action that would only be refused.
   */
  cashMark?: string | null;
};

const UNVERIFIED: ReceiptProblem = {
  kind: "retry",
  transient: true,
  autoRetry: true,
  title: "The receipt is hidden",
  body:
    "GRIDGO shows it again once it has checked this job is still yours to hand over. Check this phone's connection and try again.",
};

/**
 * The acknowledgement receipt for the job at the door, held in memory only,
 * and only while the rider is looking at the handover.
 *
 * The receipt is open while the job is at the door for this assignment
 * (`receiptStage` → `at_door`), the app is in the foreground and the delivery
 * screen is on top. Leaving any of those drops it at once and orphans any
 * read or arrival still in flight, so a late answer cannot bring it back.
 * Coming back does not restore it either: the job is read again first
 * (`verify`), and until that succeeds the receipt stays hidden — a phone that
 * was away while Operations cancelled or reassigned the job has no business
 * showing the old one. Nothing here is persisted or logged.
 *
 * Neither check needs the rider to recover it: a failed read of the job or of
 * the receipt is tried again by itself with backoff, a bounded number of
 * times (`receiptRetryDelayMs`).
 * A dropped connection shows as still loading for the first quiet failures,
 * then the card names it and offers "Try again" while the retries go on
 * (gridgo-rider#249).
 *
 * Reads first and issues only when nothing is issued yet, so opening the
 * screen again never asks for a number. Issuing twice is safe anyway: the
 * order is the idempotency key and a retry returns the same receipt. A `403`
 * means the server has closed the window; `onClosed` re-reads the job to
 * learn why.
 */
export function useAcknowledgementReceipt(
  order: api.Order | null,
  { onOrder, verify, onClosed, cash = false, cashMark = null }: Options,
) {
  const stage = receiptStage(order);
  const orderId = order?.id ?? null;

  const [foreground, setForeground] = useState(
    () => AppState.currentState !== "background" && AppState.currentState !== "inactive",
  );
  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => setForeground(state === "active"));
    return () => sub.remove();
  }, []);
  const [focused, setFocused] = useState(true);
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, []),
  );
  const visible = foreground && focused;

  // Every time the receipt goes out of sight is a new session: whatever the
  // last one held or asked for is dropped, and it reopens only once checked.
  const [session, setSession] = useState(0);
  const [verified, setVerified] = useState(true);
  // Failed checks of the job since it last went out of sight, and the run
  // (`verifyRun`) that last failed: only that failure may queue the next check,
  // so a check the rider starts replaces the queued one instead of racing it.
  const [verifyFailures, setVerifyFailures] = useState(0);
  const [verifyRun, setVerifyRun] = useState(0);
  const [failedRun, setFailedRun] = useState<number | null>(null);
  const [wasVisible, setWasVisible] = useState(visible);
  if (wasVisible !== visible) {
    setWasVisible(visible);
    if (!visible) {
      setSession((n) => n + 1);
      setVerified(false);
      setVerifyFailures(0);
    }
  }

  const assignment = order && stage === "at_door" ? `${order.id}|${order.riderId}|${order.riderAssignedAt ?? ""}` : null;
  const openKey = assignment && visible && verified ? `${assignment}#${session}` : null;

  // `failures` counts failed reads in a row for this key, for the backoff.
  const [held, setHeld] = useState<{ key: string; load: ReceiptLoad; failures: number } | null>(null);
  if (held && held.key !== openKey) setHeld(null);

  const latest = useRef({ onOrder, verify, onClosed, session });
  useEffect(() => {
    latest.current = { onOrder, verify, onClosed, session };
  }, [onOrder, verify, onClosed, session]);

  const nextRead = useReadVersion();
  /** `quiet`: an automatic retry, which keeps what is on the card until it answers. */
  const read = useCallback((quiet = false) => {
    const current = nextRead();
    if (!openKey || !orderId) return Promise.resolve();
    const key = openKey;
    const adopt = (load: ReceiptLoad, failed = false) =>
      setHeld((now) => (now?.key === key ? { key, load, failures: failed ? now.failures + 1 : 0 } : now));
    if (!quiet) {
      setHeld((now) => ({ key, load: { status: "loading" }, failures: now?.key === key ? now.failures : 0 }));
    }
    return api
      .getAcknowledgementReceipt(orderId)
      .catch((e: unknown) => {
        if (api.apiErrorCode(e) !== "acknowledgement_receipt_not_found") throw e;
        if (!current()) return null;
        if (cash) {
          adopt({ status: "cash_due" });
          return null;
        }
        return api.prepareAcknowledgementReceipt(orderId);
      })
      .then((receipt: AcknowledgementReceipt | null) => {
        if (!receipt || !current()) return;
        if (receipt.orderId !== orderId) throw new Error("receipt_order_mismatch");
        adopt({ status: "ready", receipt });
      })
      .catch((e: unknown) => {
        if (!current()) return;
        const problem = receiptProblem(e);
        adopt({ status: "problem", problem }, true);
        if (problem.kind === "closed" || problem.kind === "gone") latest.current.onClosed();
      });
    // `cashMark` is a dependency for its change alone: a moved money record re-reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openKey, orderId, nextRead, cash, cash ? cashMark : null]);

  /*
    The client's exact cash, recorded at the door. The server issues the
    receipt, marked Cash, in the same step and returns it; it is adopted here
    and nowhere else, like a read. A key per attempt: the caller keeps it
    across retries with the same body, so a lost reply returns the first
    answer instead of conflicting with it.
  */
  const [collecting, setCollecting] = useState(false);
  const collect = useCallback(
    async (input: { expectedVersion: number; amountReceivedMinor: number; evidenceFileId: string }, key: string) => {
      if (!openKey || !orderId || collecting) return false;
      const target = openKey;
      setCollecting(true);
      try {
        const result = await api.collectCashAtDoor(orderId, input, key);
        if (result.receipt.orderId !== orderId) throw new Error("receipt_order_mismatch");
        setHeld((now) =>
          now?.key === target || !now ? { key: target, load: { status: "ready", receipt: result.receipt }, failures: 0 } : now,
        );
        return true;
      } finally {
        setCollecting(false);
      }
    },
    [openKey, orderId, collecting],
  );

  useEffect(() => {
    void read();
  }, [read]);

  // A receipt that failed to load or issue is read again by itself.
  const readFailures =
    held && held.key === openKey && held.load.status === "problem" && held.load.problem.autoRetry
      ? held.failures
      : 0;
  useEffect(() => {
    const delay = receiptRetryDelayMs(readFailures);
    if (delay === null) return;
    const timer = setTimeout(() => void read(true), delay);
    return () => clearTimeout(timer);
  }, [readFailures, read]);

  const inWindow = stage === "before_arrival" || stage === "at_door";
  const checking = inWindow && visible && !verified;
  useEffect(() => {
    if (!checking) return;
    let live = true;
    void latest.current
      .verify()
      .catch((): TripOrderRead => "failed")
      .then((read) => {
        if (!live) return;
        if (read === "adopted") {
          setVerified(true);
          setVerifyFailures(0);
        } else {
          // A terminal refusal spends every automatic retry at once: the card
          // names it and waits for the rider.
          setVerifyFailures((n) => (read === "refused" ? Math.max(n + 1, RECEIPT_AUTO_RETRIES + 1) : n + 1));
          setFailedRun(verifyRun);
        }
      });
    return () => {
      live = false;
    };
  }, [checking, verifyRun]);
  // A check that failed is made again by itself, a bounded number of times.
  const retryCheck = checking && failedRun === verifyRun;
  useEffect(() => {
    const delay = retryCheck ? receiptRetryDelayMs(verifyFailures) : null;
    if (delay === null) return;
    const timer = setTimeout(() => setVerifyRun((n) => n + 1), delay);
    return () => clearTimeout(timer);
  }, [retryCheck, verifyFailures]);

  // A different assignment unmounts the entire proof form, including this
  // hook. A delayed arrival must not put the old order back on the parent.
  const beginArrival = useReadVersion();
  const [arriving, setArriving] = useState(false);
  const [arrivalError, setArrivalError] = useState<string | null>(null);
  const arrive = useCallback(async () => {
    if (!orderId || arriving) return;
    const current = beginArrival();
    const startedIn = latest.current.session;
    setArriving(true);
    setArrivalError(null);
    try {
      const next = await api.recordArrival(orderId);
      // Away in the meantime: the job is read again on the way back instead.
      if (!current() || latest.current.session !== startedIn) return;
      latest.current.onOrder(next);
      setVerified(true);
      setVerifyFailures(0);
    } catch (e) {
      if (!current() || latest.current.session !== startedIn) return;
      setArrivalError(
        api.tripRefusal(e, "Your arrival was not recorded. Check your connection and try again.").message,
      );
    } finally {
      setArriving(false);
    }
  }, [orderId, arriving, beginArrival]);

  // The rider asking sooner: the check or the read now, not at the next backoff.
  const retry = useCallback(() => {
    if (!verified) {
      setVerifyRun((n) => n + 1);
      return Promise.resolve();
    }
    return read();
  }, [verified, read]);

  let load: ReceiptLoad = { status: "none" };
  if (stage === "at_door" && visible) {
    if (!verified) {
      load = verifyFailures > RECEIPT_QUIET_FAILURES ? { status: "problem", problem: UNVERIFIED } : { status: "checking" };
    } else if (held?.key === openKey) {
      const quietFailure =
        held.load.status === "problem" && held.load.problem.transient && held.failures <= RECEIPT_QUIET_FAILURES;
      load = quietFailure ? { status: "loading" } : held.load;
    } else {
      load = { status: "loading" };
    }
  }

  return { stage, load, retry, arrive, arriving, arrivalError, collect, collecting };
}
