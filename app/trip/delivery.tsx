import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { BackHandler, View } from "react-native";
import { useReducedMotion } from "react-native-reanimated";

import { BlockingOverlay } from "@/components/BlockingOverlay";
import { ExactCash } from "@/components/CashSlip";
import { CheckboxRow } from "@/components/CheckboxRow";
import { DeliveryPinDetails } from "@/components/DeliveryPinDetails";
import { EvidenceCapture } from "@/components/EvidenceCapture";
import { NavigateButton } from "@/components/NavigateButton";
import { FormScroll } from "@/components/FormScroll";
import { BackupReceiverRow } from "@/components/BackupReceiverRow";
import { GroupOrderTag } from "@/components/GroupOrderTag";
import { HandoffReminderCard } from "@/components/HandoffReminderCard";
import { SecondaryButton } from "@/components/SecondaryButton";
import { HandoverCodePrompt, HandoverCodeRow } from "@/components/HandoverCodePrompt";
import { CashReturnNotice } from "@/components/CashReturnNotice";
import { InlineNotice } from "@/components/InlineNotice";
import { PrimaryButton } from "@/components/PrimaryButton";
import { ReceiptReminder } from "@/components/ReceiptReminder";
import { ReceiptSignature } from "@/components/ReceiptSignature";
import type { SignaturePadHandle } from "@/components/SignaturePad";
import type { SignatureStroke } from "@/lib/signature";
import { Screen } from "@/components/Screen";
import { ProofStepSkeleton } from "@/components/SkeletonScreens";
import { StickyActionBar, StickyActionFallback } from "@/components/StickyActionBar";
import { TripStepHeader } from "@/components/TripStepHeader";
import { UpdateRequiredPanel } from "@/components/UpdateRequired";
import { tripDestination } from "@/lib/tripNav";
import { useAcknowledgementReceipt } from "@/hooks/useAcknowledgementReceipt";
import { useDoorWaitRider } from "@/hooks/useDoorWait";
import { useHandoverCode } from "@/hooks/useHandoverCode";
import { useNextStepScroll } from "@/hooks/useNextStepScroll";
import { useGroupBackup } from "@/hooks/useGroupBackup";
import { useCashJourney } from "@/hooks/useCashJourney";
import { useProofEvidence } from "@/hooks/useProofEvidence";
import { useRefusalAction } from "@/hooks/useRefusalAction";
import { useTripSignatureUpload } from "@/hooks/useTripSignatureUpload";
import { useTripOrder, type TripOrderRead } from "@/hooks/useTripOrder";
import { useCustodyNeedsUpdate } from "@/hooks/useUpdateRequired";
import { receiptDeliveryHold, receiptStage } from "@/lib/acknowledgementReceipt";
import * as api from "@/lib/api";
import { deliveryAssignment, doorAssignment } from "@/lib/doorWait";
import { DELIVERY_TARGETS, PACKAGE_PHOTO_TARGETS, RECEIPT_SIGNATURE_TARGETS } from "@/lib/attachments";
import {
  handoffReminderBlockReason,
  handoffReminderFields,
  isPackagePhotoRefusal,
  packagePhotoUnfinished,
} from "@/lib/handoffReminder";
import {
  HANDOVER_ESCALATION_REASON,
  handoverBlockReason,
  handoverPromptDue,
  handoverRefusal,
  riderChecksHandoverCode,
  type HandoverRefusal,
} from "@/lib/handoverCode";
import { evidenceBlockReason, UPLOAD_IDLE, type EvidenceUpload } from "@/lib/proofEvidence";
import { receiptSignatureEvidence } from "@/lib/proofPhoto";
import { receiptSignatureBlockReason, signatureFileRefused, signerNameProblem } from "@/lib/receiptSignature";
import {
  endsAtOffice,
  isBalanceConfirmed,
  owesAcknowledgementReceipt,
} from "@/lib/riderOrder";
import { pickupUpload, refusalText, riderRefusal, type RiderRefusal } from "@/lib/riderRefusals";
import { cashAmountsOf, isCashOrder, isCashTrip, newIdempotencyKey } from "@/lib/cash";
import { groupOrderOf, receiverWord } from "@/lib/groupOrder";
import { useActiveTrip } from "@/store/activeTrip";
import { useSession } from "@/store/session";

const FILL = { flex: 1 } as const;
const HIDDEN = { display: "none" } as const;

/**
 * Delivery proof at the door — the hard gate.
 *
 * A delivery is not complete until the server holds the file. The confirm
 * button stays disabled, with the reason underneath it, until the upload comes
 * back stored. A photo is the default; a signature is accepted when the camera
 * cannot run, because a denied permission must not strand a rider holding
 * someone's paid print job.
 *
 * One capture, stored twice: the rider's evidence that the handover happened,
 * and the delivered Proof of Fulfilment that releases the supplier's third
 * milestone. The server binds a file to one purpose only, so the alternative
 * was asking a rider to photograph the same doorstep twice.
 *
 * No money is handled here. On a delivery the client's balance must be
 * confirmed by Operations or not required because the order was paid in full —
 * a status the rider needs, not an amount.
 *
 * A collected job is the other shape entirely: the far end is GRIDGO's own
 * counter, so there is nobody to hand it to and nothing to be paid. Holding a
 * rider there against the client's balance stranded them at our office waiting
 * on something no one present could do. The screen drops the money out of it
 * and asks only for proof the package reached the shelf.
 *
 * At a client's door the rider also hands over an acknowledgement receipt —
 * the pilot's only receipt. Once they record arrival, GRIDGO's issued receipt
 * opens in that card for them to copy onto paper: the only client amounts a
 * rider ever sees, and only while this handover is on screen
 * (`useAcknowledgementReceipt`). On a server that issues receipts the confirm
 * button waits for one (`receiptDeliveryHold`): the server would issue it
 * inside the delivery anyway, but then close it before its number reached the
 * paper. The tick never holds anything.
 *
 * The client reads their code aloud and the rider types it. Only the server
 * verifies it, together with the evidence. A job with no requirement delivers
 * with evidence alone; GRIDGO Office never asks the rider for a client code.
 *
 * Once the door photo is taken, the reminder card asks the rider to thank the
 * client and ask for a rating and a share (`lib/handoffReminder.ts`). Its tick
 * is required to close a door delivery; the client-agreed package photo is
 * optional. A refusal of that photo removes it and keeps the door photo, so
 * the rider confirms again without retaking anything.
 *
 * A cash job adds one step before the receipt (gridgo-api
 * `docs/CASH_ON_DELIVERY_API.md`, step 3): the door photo first, then the
 * client's exact cash, ticked as received and recorded with
 * `POST /dispatch/:id/cash/collect`. That call issues the receipt marked Cash,
 * which the client then signs as on any job. Collection and the signed
 * handover are two facts: recording the cash never fakes a signature, and the
 * delivery still needs one. If the client is not there or will not pay, the
 * no-show screen takes over (`/trip/no-show`).
 */
export default function DeliveryProofScreen() {
  const { orderId } = useLocalSearchParams<{ orderId?: string }>();
  const id = typeof orderId === "string" ? orderId : null;
  const trip = useTripOrder(id);
  const router = useRouter();
  const riderId = useSession((s) => s.user?.id);
  const { order } = trip;
  const mine = order?.id === id && !!order?.riderId && (!riderId || order.riderId === riderId);
  const orderCash = useCashJourney(mine ? order : null);
  // Unmount the draft on loss of custody. Both stages are accepted by the
  // delivery endpoint, including older trips that still say picked_up.
  const open = (order?.state === "picked_up" || order?.state === "out_for_delivery") && !order.deliveryEvidence?.recordedAt;
  if (order && (!mine || (!open && orderCash.stage !== "returned"))) {
    return (
      <Screen edges={["bottom"]}>
        <View className="gg-page gap-6 pt-6">
          <InlineNotice tone="neutral" icon="info" title="This delivery is no longer available" />
          <SecondaryButton label="Back to the map" onPress={() => router.dismissTo("/map")} />
        </View>
      </Screen>
    );
  }
  const reported = Boolean(orderCash.record?.reportedAtMs)
    || orderCash.stage === "returning" || orderCash.stage === "returned";
  return (
    <DeliveryProofForm
      key={JSON.stringify([id, order && deliveryAssignment(order), reported, orderCash.proofRevision])}
      id={id}
      trip={trip}
      orderCash={orderCash}
    />
  );
}

function DeliveryProofForm({ id, trip, orderCash }: {
  id: string | null;
  trip: ReturnType<typeof useTripOrder>;
  orderCash: ReturnType<typeof useCashJourney>;
}) {
  const waitRider = useDoorWaitRider();
  const router = useRouter();
  const { order, setOrder, loading, error: loadError, reload } = trip;
  // A step this build is too old for shows the update; the trip stays as it is.
  const needsUpdate = useCustodyNeedsUpdate(order);
  const setActiveOrder = useActiveTrip((s) => s.setOrder);

  const [busy, setBusy] = useState(false);
  const [submitError, setSubmitError] = useState<RiderRefusal | null>(null);
  const officePickup = order?.activeTrip?.kind === "redelivery";
  const refusalAction = useRefusalAction(id, "delivery", officePickup);
  const [storage, setStorage] = useState<"available" | "unavailable" | "unknown">("unknown");
  const [receiptHandedOver, setReceiptHandedOver] = useState(false);
  // The code as typed lives in its field (`HandoverCodeCard`). As state the
  // screen holds only the complete code, so a digit that does not complete or
  // break it re-renders nothing here; and, from when the prompt last closed,
  // the half-typed text it reopens with — for this job only.
  const [otp, setOtp] = useState("");
  const [codeDraft, setCodeDraft] = useState<{ id: string | null; text: string }>({ id: null, text: "" });
  const draftText = codeDraft.id === id ? codeDraft.text : "";
  const keepDraft = useCallback((text: string) => setCodeDraft({ id, text }), [id]);
  const resetCode = useCallback(() => {
    setCodeDraft({ id: null, text: "" });
    setOtp("");
  }, []);
  const [refusal, setRefusal] = useState<HandoverRefusal | null>(null);
  const [actionBarHeight, setActionBarHeight] = useState(0);
  const [escalated, setEscalated] = useState(false);
  const [escalating, setEscalating] = useState(false);
  const [escalateError, setEscalateError] = useState<string | null>(null);
  const [reminded, setReminded] = useState(false);
  const [photoConsent, setPhotoConsent] = useState(false);
  const [promptOpen, setPromptOpen] = useState(false);
  const [promptOpenedFor, setPromptOpenedFor] = useState<string | null>(null);
  // The receiving person's signature on the digital receipt. In memory only:
  // it belongs to this handover and nothing else.
  const padRef = useRef<SignaturePadHandle>(null);
  // The name as typed lives in its field (`ReceiptSignature`). The screen keeps
  // the latest text for sending and, as state, only whether it is usable yet:
  // a letter that does not change that answer re-renders nothing here
  // (gridgo-rider#249).
  const signerNameRef = useRef("");
  // The receiver's ink, kept beside the name so both outlive the form's
  // remount after the camera (gridgo-rider#261). In memory only.
  const receiptInkRef = useRef<{ strokes: SignatureStroke[]; width: number } | null>(null);
  const keepReceiptInk = useCallback((strokes: SignatureStroke[], width: number) => {
    receiptInkRef.current = strokes.length ? { strokes, width } : null;
  }, []);
  const receiptDraft = useCallback(
    () => ({ name: signerNameRef.current, strokes: receiptInkRef.current?.strokes, width: receiptInkRef.current?.width }),
    [],
  );
  const [nameProblem, setNameProblem] = useState<string | null>(() => signerNameProblem(""));
  const changeSignerName = useCallback((name: string) => {
    signerNameRef.current = name;
    setNameProblem(signerNameProblem(name));
  }, []);
  const [signed, setSigned] = useState(false);
  const [inked, setInked] = useState(false);
  const [drawing, setDrawing] = useState(false);
  const signatureAttempt = useTripSignatureUpload(id, "delivery", RECEIPT_SIGNATURE_TARGETS);
  const [signatureUpload, setSignatureUpload] = useState<EvidenceUpload>(UPLOAD_IDLE);
  const signatureUploadRef = useRef<EvidenceUpload>(UPLOAD_IDLE);
  const [signatureFileId, setSignatureFileId] = useState<string | null>(null);
  // Cash at the door: the rider's tick, and one key per collection or delivery body.
  const [cashReceived, setCashReceived] = useState(false);
  // The first collection request, kept whole: a retry after a lost reply must send
  // the same body under the same key, or the server refuses it as a conflict.
  const [collectAttempt, setCollectAttempt] = useState<{
    body: { expectedVersion: number; amountReceivedMinor: number; evidenceFileId: string };
    key: string;
  } | null>(null);
  const [deliveryKey, setDeliveryKey] = useState<{ body: string; key: string } | null>(null);

  // Tell the rider up front when this server cannot hold files, rather than
  // letting them photograph a doorway and discover it on the upload.
  const hasOrder = Boolean(order);
  useEffect(() => {
    if (!hasOrder) return;
    let cancelled = false;
    void api
      .health()
      .then((result) => {
        if (!cancelled) setStorage(api.storageStatus(result));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [hasOrder]);

  const evidence = useProofEvidence({
    orderId: id ?? "",
    step: "delivery",
    targets: DELIVERY_TARGETS,
  });

  const packagePhoto = useProofEvidence({
    orderId: id ?? "",
    step: "package",
    targets: PACKAGE_PHOTO_TARGETS,
  });

  const uploadRefusal = refusalAction(
    evidence.upload.phase === "failed" ? riderRefusal(evidence.upload.code) : null,
  );

  // Proof requirements follow the stored mode. Directions also cover older jobs with no mode.
  const destination = order ? tripDestination(order) : null;
  const officeStop = destination?.kind === "office";
  const assignment = order && order.id === id ? doorAssignment(order, waitRider) : null;
  const toOffice = order ? endsAtOffice(order) : false;
  const balanceHeld = order ? !toOffice && !isBalanceConfirmed(order) : false;
  const evidenceFileId = evidence.stored.delivery_photo ?? null;

  // Group order: the host receives, and a backup only once the server opens it.
  const group = groupOrderOf(order);
  const who = receiverWord(order);
  const backup = useGroupBackup(order);
  const handover = useHandoverCode(order && riderChecksHandoverCode(order) ? order.id : null);
  const codeBlock = refusal?.message ?? handoverBlockReason(handover.load, otp, who);
  const codeHeld = refusal !== null;
  const codeComplete = /^\d{6}$/.test(otp);

  // The full-screen code prompt opens by itself once per job, when the rider
  // arrives at the drop-off; after that only the rider or a refusal opens it.
  const promptDue = order ? handoverPromptDue(handover.load, receiptStage(order)) : false;
  if (promptDue && id && promptOpenedFor !== id) {
    setPromptOpenedFor(id);
    setPromptOpen(true);
  }
  const promptShown = promptOpen && handover.load.status === "ready";

  // An arrival read can open the prompt under the wait. Only the top screen owns Android back.
  useFocusEffect(useCallback(() => {
    if (!promptShown) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      setPromptOpen(false);
      return true;
    });
    return () => sub.remove();
  }, [promptShown]));

  useEffect(() => {
    if (refusal?.kind !== "locked" || refusal.retryAtMs === null) return;
    const retryAtMs = refusal.retryAtMs;
    const timer = setInterval(() => {
      if (Date.now() >= retryAtMs) setRefusal(null);
    }, 1000);
    return () => clearInterval(timer);
  }, [refusal]);

  const adoptOrder = useCallback(
    (next: api.Order) => {
      setOrder(next);
      setActiveOrder(next);
    },
    [setOrder, setActiveOrder],
  );
  // Hide proof before the push. Native Back can bypass every button on the
  // wait, including its stale-trip exit. Keep the draft mounted until a new
  // order read confirms the assignment or replaces the form above.
  const afterWait = useRef(false);
  const waitRead = useRef<Promise<TripOrderRead> | null>(null);
  const [waitCheck, setWaitCheck] = useState<"checking" | "failed" | null>(null);
  const checkAfterWait = useCallback(() => {
    setWaitCheck("checking");
    const read = reload("refresh");
    waitRead.current = read;
    void read.then((result) => {
      if (waitRead.current !== read) return;
      waitRead.current = null;
      afterWait.current = result !== "adopted";
      setWaitCheck(afterWait.current ? "failed" : null);
    });
  }, [reload]);
  useFocusEffect(useCallback(() => {
    if (afterWait.current) checkAfterWait();
    return () => { waitRead.current = null; };
  }, [checkAfterWait]));
  // The receipt rechecks ownership on focus too. Share the same fresh read.
  const verifyOrder = useCallback(() => waitRead.current ?? reload("refresh"), [reload]);
  const reopenOrder = useCallback(() => void reload("refresh"), [reload]);
  // Hidden while the balance or the code holds the package: the rider has just
  // been told not to hand anything over, so the receipt is not held either.
  const receiptCard = Boolean(order && owesAcknowledgementReceipt(order) && !balanceHeld && !codeHeld);
  const cashJob = isCashTrip(order);
  const amounts = cashAmountsOf(order);
  const noShowReported = orderCash.hold;
  // Nothing is read for the receipt while the step shows the update instead.
  const receipt = useAcknowledgementReceipt(receiptCard && !noShowReported && !needsUpdate ? order : null, {
    onOrder: adoptOrder,
    verify: verifyOrder,
    onClosed: reopenOrder,
    cash: cashJob,
    cashMark: cashJob ? `${order?.cash?.version ?? 0}|${orderCash.detail?.collectedAt ?? ""}` : null,
  });
  // Once the server has the collection, the collect action never shows again;
  // the receipt it issued is read back instead (`cashMark`).
  const collectedOnServer = Boolean(orderCash.detail?.collectedAt) || order?.cash?.status === "collected";
  const cashDue = cashJob && receipt.load.status === "cash_due" && !collectedOnServer;

  // The card follows the door photo: by then the package is in the client's
  // hands, which is when the lines are said.
  const reminderCard = Boolean(order && !toOffice && evidence.evidence);
  const reminderBlock = handoffReminderBlockReason({ toOffice, reminded });
  // Only an id the server confirmed is ever sent. A photo still sending, or
  // one that failed, never holds the job; the button says it closes without it.
  const packagePhotoFileId = packagePhoto.stored.delivery_package_photo ?? null;
  const withoutPackagePhoto =
    !toOffice &&
    packagePhotoUnfinished({ photoConsent, packageEvidence: packagePhoto.evidence, packagePhotoFileId });

  function changePhotoConsent(value: boolean) {
    setPhotoConsent(value);
    // Unticking withdraws the photo too; nothing the client declined is sent.
    if (!value) packagePhoto.clear();
  }

  // The map flow's door handover: the receipt is signed on screen and sent
  // with the delivery (`receiptMode: "digital"`). Paper stays for an API that
  // shows no receipt (`paper_only`, or a bare 404 on the route).
  const digitalReceipt = receiptCard && receipt.stage === "at_door" && receipt.load.status === "ready";
  const receiptArNumber = receipt.load.status === "ready" ? receipt.load.receipt.arNumber : null;

  /*
    The signing form is mounted only while the receipt is open for signing,
    and the receipt hides whenever the app leaves the front — which the system
    camera does for the door photo — until the job has been read again
    (`useAcknowledgementReceipt`). That trip is not the handover ending, so
    the name, the ink and any file stored for that ink are kept, and the form
    comes back with them (gridgo-rider#261): what it shows is still exactly
    what Confirm sends. They go only when the handover itself goes — the job
    moved on, a refused code, a no-show — and the form then starts empty.
  */
  const handoverOpen = receiptCard && !noShowReported && receipt.stage === "at_door";
  const [handoverWasOpen, setHandoverWasOpen] = useState(handoverOpen);
  if (handoverWasOpen !== handoverOpen) {
    setHandoverWasOpen(handoverOpen);
    if (!handoverOpen) {
      setNameProblem(signerNameProblem(""));
      setSigned(false);
      setInked(false);
      setSignatureUpload(UPLOAD_IDLE);
      setSignatureFileId(null);
    }
  }
  const resetSignatureAttempt = signatureAttempt.reset;
  useEffect(() => {
    if (handoverOpen) return;
    signerNameRef.current = "";
    receiptInkRef.current = null;
    signatureUploadRef.current = UPLOAD_IDLE;
    resetSignatureAttempt();
  }, [handoverOpen, resetSignatureAttempt]);

  function reportSignatureUpload(phase: EvidenceUpload) {
    signatureUploadRef.current = phase;
    setSignatureUpload(phase);
  }

  function signatureChanged(nextInked: boolean) {
    signatureAttempt.reset();
    setInked(nextInked);
    // New ink is a new signature; a file stored for the old one no longer stands.
    setSignatureFileId(null);
    reportSignatureUpload(UPLOAD_IDLE);
    setSubmitError(null);
  }

  /** The PNG on the server and attached to this assignment, or the one already there. */
  async function storeReceiptSignature(orderIdToAttach: string): Promise<string> {
    if (signatureFileId) return signatureFileId;
    const stored = await signatureAttempt.save(orderIdToAttach, async () => {
      const uri = await padRef.current?.toPngFile();
      if (!uri) throw new Error("signature_pad_not_ready");
      return receiptSignatureEvidence(uri);
    }, reportSignatureUpload);
    const fileId = stored.acknowledgement_signature;
    if (!fileId) throw new Error("signature_not_stored");
    setSignatureFileId(fileId);
    return fileId;
  }

  const collectBlocked = !cashDue
    ? null
    : !amounts || !orderCash.detail
      ? "Loading this job's cash amounts."
      : !evidenceFileId
        ? "Take the door photo first. It is GRIDGO's record of where you collected the cash."
        : !cashReceived
          ? `Count the ${who}'s cash, then tick that you received exactly ${api.formatPhp(amounts.collectMinor)}.`
          : null;

  async function collectCash() {
    if (!cashDue || noShowReported || !order || !amounts || !orderCash.detail || !evidenceFileId || collectBlocked || busy) return;
    // The same door photo is the same intent: resend the first request exactly.
    const attempt =
      collectAttempt?.body.evidenceFileId === evidenceFileId
        ? collectAttempt
        : {
            body: { expectedVersion: orderCash.detail.version, amountReceivedMinor: amounts.collectMinor, evidenceFileId },
            key: newIdempotencyKey("collect"),
          };
    setCollectAttempt(attempt);
    setBusy(true);
    setSubmitError(null);
    try {
      await receipt.collect(attempt.body, attempt.key);
      void orderCash.reload();
    } catch (e) {
      const code = api.apiErrorCode(e);
      // A definite refusal recorded nothing, so the next tap is a new request.
      // No reply, or a server error, may have committed: keep the first body.
      if (e instanceof api.ApiError && e.status < 500) setCollectAttempt(null);
      // The server may already hold this collection: read the money record and the receipt again.
      if (code === "cash_stale" || code === "cash_idempotency_conflict" || code === "cash_collection_not_available") {
        void orderCash.reload();
        void receipt.retry();
      }
      setSubmitError(api.tripRefusal(e, "The cash was not recorded. Keep it with you and try again."));
    } finally {
      setBusy(false);
    }
  }

  const blocked = !order
    ? "Loading the job."
    : noShowReported
      ? "Your no-show report is with Operations. Take the package to GRIDGO Office."
      : balanceHeld
      ? "Operations has not confirmed the client's balance due. Call them before you hand the package over."
      : receiptDeliveryHold(receipt.stage, receipt.load, who) ?? codeBlock ?? evidenceBlockReason(
          evidence.evidence,
          evidence.upload,
          officeStop
            ? "Photograph the package where you left it at the office. If the camera will not open, capture a signature instead."
            : "Photograph the package at the door. If the camera will not open, capture a signature instead.",
        ) ?? (digitalReceipt
          ? receiptSignatureBlockReason({ nameProblem, signed, upload: signatureUpload })
          : null) ?? reminderBlock;

  /*
    What follows the door photo, brought into view as the photo comes back
    from the camera, so the page never lands at the top. A cash job collects
    the money next, in the receipt card; a receipt still unsigned keeps the
    rider at the photo they just took, right under it; otherwise it is the
    reminder card with "I reminded the client". The order of the steps is
    unchanged — only where the page rests.
  */
  const signatureOwed = digitalReceipt && receiptSignatureBlockReason({ nameProblem, signed, upload: signatureUpload }) !== null;
  const nextStep = cashDue ? "receipt" : signatureOwed || !reminderCard ? "evidence" : "reminder";
  // The receipt above is read again after the camera: on a slow phone or
  // mobile data it lands well after the photo, so the page keeps following
  // until it is back (or has failed), not for a fixed time.
  const receiptSettling =
    receiptCard && !noShowReported && (receipt.load.status === "checking" || receipt.load.status === "loading");
  const reducedMotion = useReducedMotion();
  const followStep = useNextStepScroll({
    trigger: evidence.evidence?.uri ?? null,
    step: nextStep,
    settling: receiptSettling,
    reducedMotion,
  });

  async function confirmDelivery() {
    if (!order || busy || escalating || blocked || !evidenceFileId) return;
    setBusy(true);
    setSubmitError(null);
    // Drop unfinished optional work first, so a late upload cannot land on a
    // job that has already closed without it.
    if (withoutPackagePhoto) packagePhoto.clear();
    // The name as validated now, before anything is awaited.
    const signerName = signerNameRef.current.trim();
    try {
      const signature =
        digitalReceipt && receiptArNumber
          ? {
              arNumber: receiptArNumber,
              fileId: await storeReceiptSignature(order.id),
              signerName,
            }
          : null;
      const body = {
        ...(signature ? { receiptMode: "digital" as const, acknowledgementSignature: signature } : {}),
        evidenceFileId,
        evidenceType: evidence.evidence?.kind === "signature" ? ("signature" as const) : ("photo" as const),
        ...(handover.load.status === "ready" ? { otp } : {}),
        ...handoffReminderFields({
          toOffice,
          reminded,
          photoConsent,
          packagePhotoFileId,
        }),
      };
      // A cash delivery settles money, so it carries a key; the same body keeps the same key.
      const bodyText = JSON.stringify(body);
      const key = isCashOrder(order) ? (deliveryKey?.body === bodyText ? deliveryKey.key : newIdempotencyKey("delivery")) : undefined;
      if (key) setDeliveryKey({ body: bodyText, key });
      const updated = key ? await api.recordDelivery(order.id, body, key) : await api.recordDelivery(order.id, body);
      // Adopted here as well, so the receipt is gone before the screen is.
      adoptOrder(updated);
      router.back();
    } catch (e) {
      const codeRefusal = handoverRefusal(e);
      if (codeRefusal) {
        setRefusal(codeRefusal);
        resetCode();
        // The client is still there: ask them to read it again, full screen.
        setPromptOpen(true);
        return;
      }
      if (isPackagePhotoRefusal(api.apiErrorCode(e))) packagePhoto.clear();
      if (signatureFileRefused(api.apiErrorCode(e))) {
        signatureAttempt.reset();
        setSignatureFileId(null);
      }
      if (signatureUploadRef.current.phase === "failed") return;
      setSubmitError(
        api.tripRefusal(
          e,
          officeStop
            ? "The drop-off was not recorded. Do not leave until it shows as recorded — try again."
            : "The delivery was not recorded. Do not leave until it shows as recorded — try again.",
        ),
      );
    } finally {
      setBusy(false);
    }
  }

  async function escalateMismatch() {
    if (!order || busy || escalating || escalated) return;
    setEscalating(true);
    setEscalateError(null);
    try {
      await api.escalateHandover(order.id, HANDOVER_ESCALATION_REASON);
      setEscalated(true);
    } catch (e) {
      setEscalateError(
        api.apiErrorMessage(
          e,
          "Keep the package with you, check your connection and try again — or call Operations.",
        ),
      );
    } finally {
      setEscalating(false);
    }
  }

  function changeCode(value: string) {
    setOtp(/^\d{6}$/.test(value) ? value : "");
    if (refusal?.kind === "mismatch") setRefusal(null);
    setSubmitError(null);
  }

  // Drawn in the prompt while it is open, on the delivery screen otherwise.
  const codeNotices = (
    <>
      {refusal ? (
        <InlineNotice
          tone="error"
          icon={refusal.kind === "locked" ? "clock" : "circle-x"}
          title={refusal.kind === "locked" ? "Code check locked" : "That code does not match"}
          body={`${refusal.detail ? `${refusal.detail} ` : ""}Keep the package with you. ${
            refusal.kind === "locked" ? "Wait until then" : `Ask the ${group ? "host or backup" : "client"} to read the code again`
          }, or escalate to Operations.`}
        />
      ) : null}

      {escalated ? (
        <InlineNotice
          tone="warning"
          icon="clock"
          title="Operations has been alerted"
          body="Keep the package and stay near the drop-off. Operations will call you or send an alert here. This does not complete the delivery."
        />
      ) : null}

      {handover.load.status === "ready" && !escalated ? (
        <SecondaryButton
          label={escalating ? "Alerting Operations…" : "Escalate to Operations"}
          onPress={() => void escalateMismatch()}
          disabled={busy || escalating}
        />
      ) : null}

      {escalateError ? (
        <InlineNotice
          tone="error"
          icon="circle-x"
          title="Operations was not alerted"
          body={escalateError}
        />
      ) : null}
    </>
  );

  const evidenceCard = (
    <View {...followStep.stepProps("evidence")}>
      <EvidenceCapture
        key={id}
        title={officeStop ? "Evidence at the office" : "Evidence at the door"}
        photoLabel={officeStop ? "Photo at the office" : "Photo at the door"}
        purpose="GRIDGO keeps this with the job as the record that the package was handed over."
        instruction={
          officeStop
            ? "Photograph the package where you leave it, with the shelf or counter in frame. It is both your proof the job reached GRIDGO Office and the supplier's proof the job was fulfilled."
            : "Photograph the package with the door or gate number in frame. It is both your proof of handover and the supplier's proof the job was fulfilled."
        }
        evidence={evidence.evidence}
        upload={pickupUpload(evidence.upload, officePickup)}
        captureError={evidence.captureError}
        cameraBlocked={evidence.cameraBlocked}
        onTakePhoto={() => void evidence.takePhoto()}
        onRetry={evidence.retry}
        onClear={evidence.clear}
        onStop={evidence.stop}
        onSignature={evidence.attachSignature}
        failureAction={
          uploadRefusal.actionLabel && uploadRefusal.onAction
            ? { label: uploadRefusal.actionLabel, onPress: uploadRefusal.onAction }
            : null
        }
        disabled={busy || balanceHeld || codeHeld || noShowReported}
      />
    </View>
  );

  // What to collect, inside the receipt card the Cash receipt then opens in.
  const cashCollection =
    cashDue && amounts ? (
      <View className="gap-4" testID="cash-collection">
        <ExactCash
          label={group ? "Collect from the host, for the whole group" : "Collect from the client, in cash"}
          minor={amounts.collectMinor}
          note={
            group
              ? `One cash payment covers all ${group.memberCount} people. Exactly this amount, from the host. Count it in front of them before you tick.`
              : "Exactly this amount. Count it in front of them before you tick."
          }
          testID="collect-cash-amount"
        />
        <CheckboxRow
          checked={cashReceived}
          onChange={setCashReceived}
          label={`I received exactly ${api.formatPhp(amounts.collectMinor)} in cash`}
          hint={`GRIDGO then issues the receipt, marked Cash, for the ${who} to sign.`}
          disabled={busy || !evidenceFileId}
          testID="cash-received-confirm"
        />
        <SecondaryButton
          label={group ? "Host not here or won't pay" : "Client not here or won't pay"}
          onPress={() => router.push({ pathname: "/trip/no-show", params: { orderId: order?.id ?? "" } })}
          disabled={busy}
        />
      </View>
    ) : null;

  if (needsUpdate) {
    return (
      <Screen edges={[]}>
        <UpdateRequiredPanel variant="step" />
      </Screen>
    );
  }

  if (waitCheck) {
    return (
      <Screen edges={["bottom"]}>
        <View className="gg-page gap-6 pt-6">
          {waitCheck === "checking" ? <ProofStepSkeleton /> : (
            <>
              <InlineNotice tone="warning" icon="clock" title="Could not check this delivery" body="Keep the package with you." />
              <SecondaryButton label="Check again" onPress={checkAfterWait} />
              <SecondaryButton label="Contact GRIDGO" sticker="h-headset" onPress={() => router.push("/chat")} />
            </>
          )}
        </View>
      </Screen>
    );
  }

  if (order && noShowReported) {
    return (
      <Screen edges={[]}>
        <FormScroll contentClassName="gg-page gap-4 py-6" stickyActionHeight={actionBarHeight}>
          <CashReturnNotice
            order={order}
            stage={orderCash.stage}
            error={orderCash.error}
            onRefresh={() => { void orderCash.reload(); reopenOrder(); }}
          />
          {orderCash.stage === "returning" ? <NavigateButton order={order} stopKind="dropoff" returning /> : null}
        </FormScroll>
        <StickyActionBar onHeight={setActionBarHeight}>
          <PrimaryButton label="Back to the map" onPress={() => router.dismissTo("/map")} size="large" />
        </StickyActionBar>
      </Screen>
    );
  }

  return (
    <Screen edges={[]}>
      {promptShown ? (
        <HandoverCodePrompt
          stickyActionHeight={actionBarHeight}
          key={id ?? ""}
          otp={draftText}
          onDraft={keepDraft}
          onChange={changeCode}
          onClose={() => setPromptOpen(false)}
          disabled={busy || escalating}
          group={Boolean(group)}
        >
          {codeNotices}
        </HandoverCodePrompt>
      ) : null}

      {/* Hidden, not unmounted, under the prompt: nothing the rider has done here is lost. */}
      <View style={promptShown ? HIDDEN : FILL}>
        <FormScroll
          contentClassName="gg-page gap-8 pb-8 pt-6"
          stickyActionHeight={actionBarHeight}
          scrollEnabled={!drawing}
          scrollRef={followStep.scrollRef}
          onScrollBeginDrag={followStep.release}
          contentRef={followStep.contentRef}
          onContentLayout={followStep.onContentLayout}
        >
          {loading ? <ProofStepSkeleton /> : null}

          {loadError ? (
            <InlineNotice
              tone="error"
              icon="circle-x"
              title="This job did not load"
              body={loadError}
            />
          ) : null}

          {order && destination ? (
            <>
              <TripStepHeader order={order} stopKind="dropoff" stopLabel={destination.label} navigate />

              {group ? (
                <View className="gap-3">
                  <GroupOrderTag order={order} />
                  <BackupReceiverRow order={order} load={backup.load} onRetry={() => void backup.refresh()} />
                </View>
              ) : null}

              {destination.kind === "client" ? (
                <View className="gg-card">
                  <DeliveryPinDetails order={order} />
                </View>
              ) : null}

              {balanceHeld ? (
                <InlineNotice
                  tone="warning"
                  icon="triangle-alert"
                  title="The client's balance is not confirmed yet"
                  body="GRIDGO cannot close a delivery with a balance due until Operations has confirmed it. Do not hand the package over — call Operations, and check again once they have."
                  actionLabel="Check again"
                  onAction={() => void reload()}
                />
              ) : null}

              {cashJob && !noShowReported && receipt.stage === "at_door" ? evidenceCard : null}

              {receiptCard && !noShowReported ? (
                <View {...followStep.stepProps("receipt")}>
                  <ReceiptReminder
                    stage={receipt.stage}
                    load={receipt.load}
                    onRetry={() => void receipt.retry()}
                    onArrive={() => void receipt.arrive()}
                    arriving={receipt.arriving}
                    arrivalError={receipt.arrivalError}
                    handedOver={receiptHandedOver}
                    onToggle={() => setReceiptHandedOver((v) => !v)}
                    disabled={busy}
                    cashCollection={cashCollection}
                    receiver={who}
                    signing={
                      <ReceiptSignature
                        key={id ?? ""}
                        padRef={padRef}
                        onSignerName={changeSignerName}
                        restoreDraft={receiptDraft}
                        onStrokes={keepReceiptInk}
                        inked={inked}
                        onSignedChange={setSigned}
                        onInkChange={signatureChanged}
                        onDrawingChange={setDrawing}
                        upload={pickupUpload(signatureUpload, officePickup)}
                        onClear={() => {
                          receiptInkRef.current = null;
                          padRef.current?.clear();
                          signatureChanged(false);
                        }}
                        onUndo={() => {
                          padRef.current?.undo();
                          setSignatureFileId(null);
                          reportSignatureUpload(UPLOAD_IDLE);
                        }}
                        disabled={busy}
                      />
                    }
                  />
                </View>
              ) : null}

              {handover.load.status === "ready" ? (
                <HandoverCodeRow otp={otp} onOpen={() => setPromptOpen(true)} group={Boolean(group)} />
              ) : null}

              {handover.load.status === "error" ? (
                <InlineNotice
                  tone="error"
                  icon="circle-x"
                  title="Could not check for a handover code"
                  body={`${handover.load.message} Keep the package until this loads.`}
                  actionLabel="Try again"
                  onAction={() => void handover.retry()}
                />
              ) : null}

              {promptShown ? null : codeNotices}

              {storage === "unavailable" ? (
                <InlineNotice
                  tone="error"
                  icon="circle-x"
                  title="Photo storage is offline"
                  body={
                    officeStop
                      ? "Evidence cannot reach the server, so this drop-off cannot be proven yet. Do not leave the package — tell Operations."
                      : "Evidence cannot reach the server, so this delivery cannot be proven yet. Do not hand the package over — tell Operations."
                  }
                />
              ) : null}

              {cashJob && (noShowReported || receipt.stage === "at_door") ? null : evidenceCard}

              {assignment ? (
                <SecondaryButton
                  sticker="clock"
                  label={group ? "Host is not here" : "Client is not here"}
                  onPress={() => {
                    afterWait.current = true;
                    setWaitCheck("checking");
                    router.push({ pathname: "/trip/door-wait", params: { orderId: order.id, assignment } });
                  }}
                  disabled={busy || escalating || receipt.arriving}
                />
              ) : null}

              {reminderCard ? (
                <View {...followStep.stepProps("reminder")} testID="handoff-reminder-step">
                  <HandoffReminderCard
                    reminded={reminded}
                    onReminded={setReminded}
                    photoConsent={photoConsent}
                    onPhotoConsent={changePhotoConsent}
                    packagePhoto={packagePhoto}
                    disabled={busy || balanceHeld || codeHeld}
                  />
                </View>
              ) : null}

              {submitError ? (
                <InlineNotice
                  tone="error"
                  icon="circle-x"
                  title={officeStop ? "Drop-off not recorded" : "Delivery not recorded"}
                  body={refusalText(submitError, officePickup)}
                  {...refusalAction(submitError)}
                />
              ) : null}
            </>
          ) : null}
        </FormScroll>
      </View>

      <StickyActionBar
        onHeight={setActionBarHeight}
        note={promptShown ? (codeComplete ? null : codeBlock) : order ? (cashDue ? collectBlocked : blocked) : null}
      >
        {promptShown ? (
          <PrimaryButton
            label="Continue"
            onPress={() => setPromptOpen(false)}
            disabled={!codeComplete || busy || escalating}
            size="large"
          />
        ) : order && cashDue ? (
          <PrimaryButton
            label={busy ? "Recording…" : amounts ? `Record ${api.formatPhp(amounts.collectMinor)} received` : "Record cash received"}
            onPress={() => void collectCash()}
            disabled={busy || Boolean(collectBlocked)}
            size="large"
          />
        ) : order ? (
          <PrimaryButton
            label={
              busy
                ? "Recording…"
                : officeStop
                  ? "Confirm drop-off"
                  : withoutPackagePhoto
                    ? "Confirm delivery without the package photo"
                    : "Confirm delivery"
            }
            onPress={() => void confirmDelivery()}
            disabled={busy || escalating || Boolean(blocked)}
            size="large"
          />
        ) : (
          <StickyActionFallback loading={loading} onBack={() => router.back()} />
        )}
      </StickyActionBar>

      <BlockingOverlay
        visible={busy || escalating}
        onStopUpload={signatureUpload.phase === "sending" || signatureUpload.phase === "processing" ? signatureAttempt.stop : undefined}
        label={
          escalating
            ? "Alerting Operations…"
            : signatureUpload.phase === "sending"
              ? "Sending signature…"
              : signatureUpload.phase === "processing"
                ? "Checking file…"
                : officeStop
                  ? "Recording the drop-off…"
                  : "Recording the delivery…"
        }
      />
    </Screen>
  );
}
