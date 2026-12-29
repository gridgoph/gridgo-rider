import { useDesignPreview } from "@/hooks/useDesignPreview";
import { ArtworkPanel } from "@/components/ArtworkPanel";
import { ProductionSpecifications } from "@/components/ProductionSpecifications";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Text, TextInput, View } from "react-native";

import { BlockingOverlay } from "@/components/BlockingOverlay";
import { ContactBar } from "@/components/ContactBar";
import { EvidenceCapture } from "@/components/EvidenceCapture";
import { FormScroll } from "@/components/FormScroll";
import { HandoverSteps } from "@/components/HandoverSteps";
import { InlineNotice } from "@/components/InlineNotice";
import { PickupBlockedPanel } from "@/components/PickupBlockedPanel";
import { PickupCheckRow } from "@/components/PickupCheckRow";
import { PickupCountField } from "@/components/PickupCountField";
import { PrimaryButton } from "@/components/PrimaryButton";
import { Screen } from "@/components/Screen";
import { SecondaryButton } from "@/components/SecondaryButton";
import { PickupChecklistSkeleton } from "@/components/SkeletonScreens";
import { StickyActionBar, StickyActionFallback } from "@/components/StickyActionBar";
import { TripActionNotice } from "@/components/TripActionNotice";
import { TripStepHeader } from "@/components/TripStepHeader";
import { UpdateRequiredPanel } from "@/components/UpdateRequired";
import { useOrderCash } from "@/hooks/useOrderCash";
import { useProofEvidence } from "@/hooks/useProofEvidence";
import { useRefusalAction } from "@/hooks/useRefusalAction";
import { useThemeColors } from "@/hooks/useTheme";
import { useTripOrder } from "@/hooks/useTripOrder";
import { useCustodyNeedsUpdate } from "@/hooks/useUpdateRequired";
import * as api from "@/lib/api";
import type { PickupCountItem } from "@/lib/api";
import { PICKUP_FAILURE_TARGETS } from "@/lib/attachments";
import {
  canRunPickupChecks,
  allAnswered,
  allPassed,
  checklistActionLabel,
  checklistBlockReason,
  checklistConsequence,
  EMPTY_ANSWERS,
  pickupCheckGroups,
  pickupChecksFor,
  toChecklistPayload,
  type ChecklistAnswers,
} from "@/lib/pickupChecklist";
import {
  countBlockReason,
  countKey,
  countMode,
  draftCountProblem,
  effectiveAnswers,
  toCountPayload,
  type CountDraft,
} from "@/lib/pickupCount";
import { cashStage } from "@/lib/cash";
import { formatCheckedAt } from "@/lib/handoffSignature";
import { isHomePrinter } from "@/lib/homePrinter";
import { pickupLabel } from "@/lib/riderOrder";
import { pickupUpload, refusalText, type RiderRefusal } from "@/lib/riderRefusals";
import {
  arrivedPackedAt,
  canMarkArrivedPacked,
  currentInspectionId,
  ridersPack,
} from "@/lib/shopHandover";
import { useActiveTrip } from "@/store/activeTrip";
import { useTripProof } from "@/store/tripProof";

/**
 * The six-point pickup check and the count, at the supplier's counter.
 *
 * This is the screen that decides whether a package moves at all. The first
 * check is the count — one number per line of the order, typed by the rider,
 * against what the server says was ordered (`lib/pickupCount.ts`) — and the
 * other five are answered by hand. One problem stops the job: the package
 * stays at the shop, GRIDGO logs the fault against the supplier who caused it,
 * and Operations is alerted. Six passes go on to the supplier's signature
 * (`app/trip/handoff.tsx`), which is what sends them with the counts.
 *
 * On a `rider_packs` job (gridgo-api `docs/SHOP_HANDOVER_API.md`) the same six
 * are run on the items *unpacked*, and six passes are sent from here: the
 * server records the inspection and nothing moves. The shop then packs in
 * front of the rider (`app/trip/pack.tsx`) before anyone signs. If the shop
 * had packed it already, the rider records that first (`arrived-packed`).
 *
 * A failure is a `200` that leaves the order at the shop, so the screen reads
 * the order it gets back and becomes the blocked receipt
 * (`PickupBlockedPanel`) rather than stepping back as if something moved.
 *
 * The reason is on the screen, not just in the rules, because a rider under
 * time pressure needs to know why the app is being difficult: a defect that
 * leaves the shop unlogged stops being the supplier's problem and becomes
 * GRIDGO's, and that is what the Zero-Risk Reprint Guarantee costs when nobody
 * checks.
 */
export default function PickupChecklistScreen() {
  const preview = useDesignPreview();
  const router = useRouter();
  const colors = useThemeColors();
  const { orderId } = useLocalSearchParams<{ orderId?: string }>();
  const id = typeof orderId === "string" ? orderId : null;
  const { order, setOrder, loading, error: loadError, reload } = useTripOrder(id);
  // A step this build is too old for shows the update; the trip stays as it is.
  const needsUpdate = useCustodyNeedsUpdate(order);
  // A cash job pays the shop before the checks; the server refuses them until then.
  const orderCash = useOrderCash(order);
  const office = order?.activeTrip?.kind === "redelivery";
  const officeCopy = preview && office;
  const shopUnpaid = order ? cashStage(order, orderCash.detail) === "pay_shop" : false;
  const setActiveOrder = useActiveTrip((s) => s.setOrder);

  // Each piece by itself: the store changes on every digit and every tap, and
  // a subscription to the whole of it re-rendered this screen for each one.
  const getChecklist = useTripProof((s) => s.getChecklist);
  const answerCheck = useTripProof((s) => s.answerCheck);
  const saveFailureNote = useTripProof((s) => s.saveFailureNote);
  const saveCount = useTripProof((s) => s.saveCount);
  const markChecked = useTripProof((s) => s.markChecked);
  const clearChecklist = useTripProof((s) => s.clearChecklist);
  const hydrated = useTripProof((s) => s.hydrated);
  const hydrate = useTripProof((s) => s.hydrate);

  const [answers, setAnswers] = useState<ChecklistAnswers>(() => ({ ...EMPTY_ANSWERS }));
  const [counts, setCounts] = useState<CountDraft>({});
  const [failureNote, setFailureNote] = useState("");
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const [submitError, setSubmitError] = useState<RiderRefusal | null>(null);
  const refusalAction = useRefusalAction(id, "pickup", officeCopy);
  const [restoredFor, setRestoredFor] = useState<string | null>(null);
  // The action bar rides above the keyboard, so the escalation note has to
  // clear the bar as well as the keyboard to stay readable while it is typed.
  const [actionBarHeight, setActionBarHeight] = useState(0);

  useEffect(() => {
    void hydrate();
  }, [hydrate]);

  // Back from the "already packed" sheet, read the job again so the mark it
  // recorded shows here. The first focus is the load itself.
  const focusedOnce = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (focusedOnce.current) void reload("refresh");
      focusedOnce.current = true;
    }, [reload]),
  );

  // Six answers half-given survive the app being killed at the counter.
  // Restored on render, once per job, so the first frame after hydration
  // already shows them rather than a blank list that fills in a beat later.
  const restored = Boolean(id) && restoredFor === id;
  if (hydrated && id && !restored) {
    const draft = getChecklist(id);
    if (draft) {
      setAnswers(draft.answers);
      setFailureNote(draft.failureNote);
      setCounts(draft.counts ?? {});
    }
    setRestoredFor(id);
  }

  const evidence = useProofEvidence({
    orderId: id ?? "",
    step: "pickup",
    targets: PICKUP_FAILURE_TARGETS,
    inspectionId: order ? currentInspectionId(order) : null,
  });

  const mode = order ? countMode(order) : ({ kind: "legacy" } as const);
  const flow = order?.handoverFlow ?? null;
  const packs = order ? ridersPack(order) : false;
  const checks = useMemo(() => pickupChecksFor(flow, officeCopy), [flow, officeCopy]);
  // Four groups over the six checks; rows are numbered in the order worked.
  const groups = pickupCheckGroups(flow, officeCopy);
  const workOrder = groups.flatMap((group) => group.codes);
  const inspectedId = order ? currentInspectionId(order) : null;
  const packedBeforeCheck = order ? arrivedPackedAt(order) : null;
  // What will be sent: in count mode the quantity check is read off the numbers.
  const effective = effectiveAnswers(answers, mode, counts);
  const answered = allAnswered(effective);
  const passing = allPassed(effective);
  const failing = answered && !passing;
  const evidenceFileId = evidence.stored.delivery_photo ?? null;
  const escalated = order?.pickupChecklist?.status === "failed_escalated";

  const blocked = !order
    ? "Loading the job."
    : !canRunPickupChecks(order)
      ? "Pickup checks are unavailable. Return to the trip for the current step or Operations update."
      : !restored
        ? "Restoring your pickup checks…"
        : (countBlockReason(mode, counts, officeCopy) ??
          checklistBlockReason(
            effective,
            { note: failureNote, evidenceStored: Boolean(evidenceFileId) },
            flow,
            officeCopy,
          ));

  const consequence = checklistConsequence(
    effective,
    mode.kind === "count" ? draftCountProblem(mode.items, counts) : null,
    flow,
    officeCopy,
  );

  // Stable, so a digit typed into one count redraws that field and the rows it
  // changes, never the five check rows and panels it does not touch.
  const answer = useCallback(
    (code: (typeof checks)[number]["code"], passed: boolean) => {
      setAnswers((current) => ({ ...current, [code]: passed }));
      if (id) answerCheck(id, code, passed);
    },
    [id, answerCheck],
  );

  const count = useCallback(
    (item: PickupCountItem, counted: number | null) => {
      const key = countKey(item.lineItemId);
      setCounts((current) => ({ ...current, [key]: counted }));
      if (id) saveCount(id, key, counted);
    },
    [id, saveCount],
  );

  const countCheck = useMemo(() => {
    const quantity = checks.find((check) => check.code === "quantity_match");
    const counted = order != null && countMode(order).kind !== "legacy";
    const unpacked = order != null && ridersPack(order);
    if (quantity && counted && officeCopy) {
      return {
        ...quantity,
        label: "Count the pieces",
        verify: `Count every piece${unpacked ? " unpacked" : ""} with office staff. Type what you counted for each line.`,
      };
    }
    return quantity && counted
      ? { ...quantity, label: "Count the pieces", verify: unpacked ? COUNT_VERIFY_UNPACKED : COUNT_VERIFY }
      : quantity;
  }, [checks, order, officeCopy]);

  async function submit() {
    if (!order || blocked || submitting.current) return;
    if (passing && !packs) {
      markChecked(order.id);
      /*
        Six passes are not sent from here. The supplier still has to sign on
        this phone, and the server records the checks and the signature in
        one step — so the answers stay in the draft and the signature screen
        sends both. It replaces this screen rather than stacking on it: the
        signature is the next step, not a confirmation of this one.
      */
      router.replace({ pathname: "/trip/handoff", params: { orderId: order.id } });
      return;
    }
    submitting.current = true;
    setBusy(true);
    setSubmitError(null);
    try {
      // Six passes on a `rider_packs` job go with no outcome: the server
      // records the unpacked inspection, and the signature comes after packing.
      const result = await api.submitPickupChecklist(
        order.id,
        toChecklistPayload(effective),
        toCountPayload(mode, counts),
        !passing && evidenceFileId
          ? { failure: { failureNote: failureNote.trim(), evidenceFileIds: [evidenceFileId] } }
          : undefined,
      );
      setActiveOrder(result.order);
      clearChecklist(order.id);
      if (passing && result.order.pickupChecklist?.status === "inspected") {
        // Recorded, and still at the shop. Packing is the next step, not a
        // confirmation of this one, so it replaces this screen.
        router.replace({ pathname: "/trip/pack", params: { orderId: order.id } });
        return;
      }
      // The escalation is a 200 that leaves the package at the shop: stay, and
      // let the returned order turn this screen into the blocked receipt.
      if (result.order.pickupChecklist?.status === "failed_escalated") {
        setOrder(result.order);
      } else {
        router.back();
      }
    } catch (e) {
      const code = api.apiErrorCode(e);
      // The lines to count, or the escalation, changed under the rider: show
      // the order as it is now rather than the one the numbers were typed for.
      if (
        code === "invalid_pickup_counts" ||
        code === "pickup_count_unavailable" ||
        code === "pickup_escalation_open"
      ) {
        void reload("refresh");
      }
      setSubmitError(
        api.tripRefusal(
          e,
          "The checks were not recorded. Try again before the package leaves the counter.",
        ),
      );
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  if (needsUpdate) {
    return (
      <Screen edges={[]}>
        <UpdateRequiredPanel variant="step" />
      </Screen>
    );
  }

  return (
    <Screen edges={[]}>
      <FormScroll
        contentClassName="gg-page gap-6 pb-8 pt-6"
        stickyActionHeight={actionBarHeight}
      >
        {loading ? <PickupChecklistSkeleton /> : null}

        {loadError ? (
          <InlineNotice
            tone="error"
            icon="circle-x"
            title="This job did not load"
            body={loadError}
          />
        ) : null}

        {order && escalated ? (
          <>
            <TripStepHeader order={order} stopKind="pickup" stopLabel={pickupLabel(order)} />
            <ContactBar trip={order} party="shop" />
            <PickupBlockedPanel order={order} />
          </>
        ) : null}

        {order && !escalated ? (
          <>
            <TripStepHeader order={order} stopKind="pickup" stopLabel={pickupLabel(order)} navigate />

            <ContactBar trip={order} party="shop" />

            {shopUnpaid ? (
              <InlineNotice
                tone="warning"
                icon="triangle-alert"
                title="Pay the shop first"
                body="This is a cash job. Pay the shop its exact price and photograph the receipt, then check the job here."
                actionLabel="Pay the shop"
                onAction={() => router.replace({ pathname: "/trip/shop-payment", params: { orderId: order.id } })}
              />
            ) : null}

            {packs ? <HandoverSteps current="check" home={isHomePrinter(order)} office={office} /> : null}

            {office ? (
              <Text className="text-body text-text-secondary">
                Count and check every piece with office staff. {packs ? "Check unpacked, then watch them pack. " : ""}
                If a check fails, leave the job there and report it to Operations.
              </Text>
            ) : preview ? (
              <Text className="text-body text-text-secondary">
                {packs ? "Count and check the unpacked pieces with the shop. Then watch them pack." : "Count the pieces and do all six checks with the shop."}
                {" If a check fails, leave the job there. Send a photo and note to Operations."}
              </Text>
            ) : packs ? (
              <Text className="text-body-lg text-text-secondary">
                Check the items before anything is packed. Count the pieces and run all six
                checks together with the shop. Then the shop packs them in front of you. If
                anything is off, leave it at the shop and send a photo and a note for Operations.
              </Text>
            ) : (
              <Text className="text-body-lg text-text-secondary">
                At the shop, count the pieces and run all six checks together with the supplier
                before the package leaves the counter. If anything is off, leave the package at
                the shop and send a photo and a note for Operations to resolve.
              </Text>
            )}

            <TripActionNotice
              orderId={order.id}
              step="arrived_packed"
              office={officeCopy}
              onRetry={() => router.push({ pathname: "/trip/arrived-packed", params: { orderId: order.id } })}
            />

            {canMarkArrivedPacked(order) ? (
              <View className="gg-card gap-3">
                <View className="gap-1">
                  <Text className="text-body-lg font-bold text-text-primary">
                    Already packed when you arrived?
                  </Text>
                  <Text className="text-body text-text-secondary">
                    {office ? "This reports the original shop. Ask office staff to unpack every piece for the checks."
                      : "Record it before you check, then ask the shop to unpack every piece. It goes on the shop's record."}
                  </Text>
                </View>
                <SecondaryButton
                  label={office ? "Report early packing by the shop" : "The shop packed it already"}
                  onPress={() =>
                    router.push({ pathname: "/trip/arrived-packed", params: { orderId: order.id } })
                  }
                  disabled={busy}
                />
              </View>
            ) : null}

            {packs && packedBeforeCheck && !inspectedId ? (
              <InlineNotice
                tone="warning"
                icon="triangle-alert"
                title="Recorded: packed before your check"
                body={`Recorded at ${formatCheckedAt(packedBeforeCheck) ?? "the counter"}. Ask ${office ? "office staff" : "the shop"} to unpack every piece, then check them below.`}
              />
            ) : null}

            {inspectedId ? (
              <InlineNotice
                tone="info"
                icon="info"
                title="You already checked these items"
                body={`Recorded at ${formatCheckedAt(order.pickupChecklist?.completedAt ?? null) ?? "the counter"}. Checking again replaces it, and the packed photo and ${officeCopy ? "office signature" : "the shop's signature"} are taken again after it.`}
              />
            ) : null}

            {order.pickupChecklist?.status === "escalation_resolved" ? (
              <InlineNotice
                tone="info"
                icon="info"
                title="Operations has answered"
                body={officeCopy ? "Count again and run all six checks with office staff on the batch in front of you."
                  : "Count again and run all six together with the supplier, on the batch in front of you now."}
              />
            ) : null}

            {groups.map((group) => (
              <View key={group.key} className="gap-3" testID={`pickup-group-${group.key}`}>
                <View className="gap-0.5">
                  <Text className="text-h3 text-text-primary" accessibilityRole="header">
                    {group.title}
                  </Text>
                  <Text className="text-body text-text-secondary">{group.detail}</Text>
                </View>
                {group.key === "proof" ? (
                  <>
                    <ProductionSpecifications order={order} />
                    <ArtworkPanel order={order} />
                  </>
                ) : null}
                <View className="gg-card-flush">
                  {checks
                    .filter((check) => group.codes.includes(check.code))
                    .map((check) => (
                    <PickupCheckRow
                      key={check.code}
                      index={workOrder.indexOf(check.code)}
                      check={check.code === "quantity_match" && countCheck ? countCheck : check}
                      answer={effective[check.code]}
                      onAnswer={answer}
                      disabled={busy || !canRunPickupChecks(order)}
                    >
                      {check.code !== "quantity_match" ? undefined : mode.kind === "count" ? (
                        <View className="overflow-hidden rounded-field bg-surface-variant">
                          {mode.items.map((item, line) => (
                            <View
                              key={countKey(item.lineItemId)}
                              className={line > 0 ? "border-t border-outline" : undefined}
                            >
                              <PickupCountField
                                item={item}
                                counted={counts[countKey(item.lineItemId)] ?? null}
                                onChange={count}
                                disabled={busy || !canRunPickupChecks(order)}
                              />
                            </View>
                          ))}
                        </View>
                      ) : mode.kind === "unavailable" ? (
                        <InlineNotice
                          tone="warning"
                          icon="triangle-alert"
                          title="No count to check against"
                          body="This order is missing the number of pieces ordered, so the pickup cannot be recorded. Call Operations to review it before you take anything."
                        />
                      ) : undefined}
                    </PickupCheckRow>
                    ))}
                </View>
              </View>
            ))}

            {failing ? (
              <>
                <InlineNotice
                  tone="error"
                  icon="circle-x"
                  title="Do not transport this package"
                  body={office ? "Leave it at GRIDGO Office. GRIDGO records the fault against the supplier and alerts Operations."
                    : "Leave it at the shop. GRIDGO records the fault against the supplier and alerts Operations — then tells you what to do next."}
                />

                <EvidenceCapture
                  key={id}
                  title="Photo of the problem"
                  instruction="Photograph the fault itself — the misprint, the tear, the short count on the counter."
                  purpose="Operations and the shop see this photo, so the fault can be fixed before the job travels."
                  evidence={evidence.evidence}
                  upload={pickupUpload(evidence.upload, officeCopy)}
                  captureError={evidence.captureError}
                  cameraBlocked={evidence.cameraBlocked}
                  onTakePhoto={() => void evidence.takePhoto()}
                  onRetry={evidence.retry}
                  onClear={evidence.clear}
                  onStop={evidence.stop}
                  disabled={busy || !canRunPickupChecks(order)}
                />

                <View className="gap-2">
                  <Text className="text-overline text-text-muted">WHAT IS WRONG</Text>
                  <TextInput
                    value={failureNote}
                    onChangeText={(next) => {
                      setFailureNote(next);
                      if (id) saveFailureNote(id, next);
                    }}
                    editable={!busy}
                    multiline
                    className="min-h-24 rounded-field border border-outline bg-surface px-3 py-3 text-body text-text-primary"
                    placeholder="Counted 180 of 200, and the first 40 pieces are smudged…"
                    placeholderTextColor={colors.textMuted}
                    accessibilityLabel="What is wrong with this package"
                  />
                  <Text className="text-caption text-text-muted">
                    Operations, the shop and the founder read this. Say what you can see, not
                    what you think caused it.
                  </Text>
                </View>
              </>
            ) : null}

            {submitError ? (
              <InlineNotice
                tone="error"
                icon="circle-x"
                title="Checks not recorded"
                body={refusalText(submitError, officeCopy)}
                {...refusalAction(submitError)}
              />
            ) : null}
          </>
        ) : null}
      </FormScroll>

      {order && escalated ? (
        <StickyActionBar onHeight={setActionBarHeight}>
          <SecondaryButton label="Back to the trip" onPress={() => router.back()} size="large" />
        </StickyActionBar>
      ) : null}

      {order && !escalated ? (
        <StickyActionBar onHeight={setActionBarHeight} note={blocked || consequence}>
          <PrimaryButton
            label={busy ? "Recording…" : checklistActionLabel(effective, flow, officeCopy)}
            onPress={() => void submit()}
            disabled={busy || Boolean(blocked)}
            size="large"
          />
        </StickyActionBar>
      ) : null}

      {!order ? (
        <StickyActionBar onHeight={setActionBarHeight}>
          <StickyActionFallback loading={loading} onBack={() => router.back()} />
        </StickyActionBar>
      ) : null}

      <BlockingOverlay
        visible={busy}
        label={passing ? "Recording the check…" : "Escalating this pickup…"}
      />
    </Screen>
  );
}

const COUNT_VERIFY =
  "Count every piece together with the supplier and type what you counted for each line — not what the ticket says.";

const COUNT_VERIFY_UNPACKED =
  "Count every piece unpacked, together with the shop, and type what you counted for each line — not what the ticket says.";
