import { useRouter } from "expo-router";
import { CircleCheck, RotateCw } from "lucide-react-native";
import { useCallback, useEffect, useState } from "react";
import { Text, View } from "react-native";

import { BlockingOverlay } from "@/components/BlockingOverlay";
import { CheckboxRow } from "@/components/CheckboxRow";
import { FieldShell } from "@/components/FieldShell";
import { FormScroll } from "@/components/FormScroll";
import { InlineNotice } from "@/components/InlineNotice";
import { PayoutQrPlate } from "@/components/PayoutQrPlate";
import { Pressable } from "@/components/Pressable";
import { PrimaryButton } from "@/components/PrimaryButton";
import { Screen } from "@/components/Screen";
import { SecondaryButton } from "@/components/SecondaryButton";
import { SegmentedControl } from "@/components/SegmentedControl";
import { SkeletonText } from "@/components/Skeleton";
import { StickyActionBar } from "@/components/StickyActionBar";
import { TextField } from "@/components/TextField";
import { UploadBar } from "@/components/UploadBar";
import { usePayoutQrUpload } from "@/hooks/usePayoutQrUpload";
import { useReadVersion } from "@/hooks/useReadVersion";
import { useThemeColors } from "@/hooks/useTheme";
import * as api from "@/lib/api";
import { uploadStageLine } from "@/lib/photoUpload";
import {
  draftFromAccount,
  HOLDER_SEGMENTS,
  payoutBlockReason,
  payoutChanged,
  payoutProblems,
  saveRefusal,
  type PayoutDraft,
  type PayoutField,
} from "@/lib/riderPayoutAccount";

type Loaded = { account: api.RiderPayoutAccount | null; consentWording: string };

/**
 * Wallet › Payout details: where GRIDGO sends the rider's daily payout
 * (gridgo-api#509, `docs/RIDER_ONBOARDING_API.md` → *Private rider payout QR*).
 *
 * It opens on the QR, because the QR is what Operations actually uses: they
 * scan it from their own phone to send the transfer. Under it, how they check
 * the scan reached the right person — the name the e-wallet shows and whose
 * account it is — and GRIDGO's consent, ticked on every save.
 *
 * A new picture goes to GRIDGO as soon as it is picked (made smaller on the
 * phone first), with Sending → Checking → Ready and Try again, but nothing
 * changes on the account until Save. The new QR applies to the next payout;
 * one already prepared keeps the QR it was prepared with, and Operations is
 * told about the change.
 */
export default function PayoutDetailsScreen() {
  const router = useRouter();
  const colors = useThemeColors();
  const beginRead = useReadVersion();
  const upload = usePayoutQrUpload();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [fields, setFields] = useState<PayoutDraft | null>(null);
  const [showProblems, setShowProblems] = useState(false);
  const [refusal, setRefusal] = useState<{ message: string; field: PayoutField | null; reload: boolean } | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [actionBarHeight, setActionBarHeight] = useState(0);

  const load = useCallback(async () => {
    const isCurrent = beginRead();
    try {
      const read = await api.getRiderPayoutAccount();
      if (!isCurrent()) return;
      setLoadError(null);
      setLoaded({ account: read.payoutAccount, consentWording: read.consentWording });
      setFields(draftFromAccount(read.payoutAccount));
      setRefusal(null);
      setShowProblems(false);
    } catch (e) {
      if (!isCurrent()) return;
      setLoadError(api.apiErrorMessage(e, "Your payout details did not load. Check the phone's connection and try again."));
    }
  }, [beginRead]);

  useEffect(() => {
    // Read on the next tick: the first state change lands after the request, never during this render's effects.
    void Promise.resolve().then(load);
  }, [load]);

  const account = loaded?.account ?? null;
  const uploading = upload.phase === "working";
  // A ready upload is the draft's QR; while a new picture travels or after it
  // failed, the QR is still the one GRIDGO holds.
  const draft: PayoutDraft | null = fields
    ? {
        ...fields,
        qrFileId:
          upload.phase === "ready" && upload.fileId
            ? upload.fileId
            : upload.phase === "idle"
              ? fields.qrFileId
              : (account?.qr?.fileId ?? null),
      }
    : null;
  const changed = draft ? payoutChanged(account, draft) : false;
  const problems = draft ? payoutProblems(draft) : {};
  const blocked = draft ? payoutBlockReason(draft, uploading) : null;

  function fieldError(field: PayoutField): string | null {
    if (refusal?.field === field) return refusal.message;
    return showProblems ? (problems[field] ?? null) : null;
  }

  function edit(patch: Partial<PayoutDraft>) {
    setSaved(false);
    setRefusal(null);
    setFields((current) => (current ? { ...current, ...patch } : current));
  }

  async function save() {
    if (!draft || !loaded || saving || uploading) return;
    if (Object.keys(payoutProblems(draft)).length || !draft.holder || !draft.qrFileId) {
      setShowProblems(true);
      return;
    }
    setSaving(true);
    setRefusal(null);
    try {
      const result = await api.saveRiderPayoutAccount({
        expectedVersion: account?.version ?? 0,
        accountName: draft.accountName.trim(),
        holder: draft.holder,
        qrFileId: draft.qrFileId,
        consent: { accepted: true, wording: loaded.consentWording },
      });
      setLoaded({ account: result.payoutAccount, consentWording: result.consentWording });
      setFields(draftFromAccount(result.payoutAccount));
      setShowProblems(false);
      setSaved(true);
      upload.reset();
    } catch (e) {
      const next = saveRefusal(e);
      if (next.field === "qr") upload.refused(next.message);
      setRefusal(next);
    } finally {
      setSaving(false);
    }
  }

  const localUri = upload.photo && upload.phase !== "idle" ? upload.photo.uri : null;
  const hasQr = Boolean(localUri || draft?.qrFileId);

  return (
    <Screen edges={[]}>
      <FormScroll contentClassName="gg-page gap-6 pb-8 pt-6" stickyActionHeight={actionBarHeight}>
        <View className="gap-1">
          <Text className="text-h2 text-text-primary" accessibilityRole="header">
            Where GRIDGO pays you
          </Text>
          <Text className="text-body-lg text-text-secondary">
            Operations scans this QR from their phone to send your daily payout.
          </Text>
        </View>

        {loadError && !loaded ? (
          <InlineNotice
            tone="error"
            icon="circle-x"
            title="Payout details did not load"
            body={loadError}
            actionLabel="Try again"
            onAction={() => void load()}
          />
        ) : null}

        {!loaded && !loadError ? (
          <View className="gap-4" accessibilityLabel="Loading your payout details">
            <View className="w-full max-w-64 self-center" style={{ aspectRatio: 1 }}>
              <SkeletonText width="100%" height={256} />
            </View>
            <SkeletonText width="50%" />
            <SkeletonText width="100%" height={44} />
            <SkeletonText width="70%" />
          </View>
        ) : null}

        {loaded && draft ? (
          <>
            <View className="gap-3">
              <PayoutQrPlate
                fileId={draft.qrFileId}
                localUri={localUri}
                overlay={uploading && upload.stage ? <UploadLine stage={upload.stage} progress={upload.progress} /> : null}
              />

              {upload.phase === "ready" ? (
                <View className="flex-row items-center justify-center gap-2" accessibilityLiveRegion="polite" testID="payout-qr-ready">
                  <CircleCheck size={18} color={colors.success} strokeWidth={2} />
                  <Text className="text-body font-bold text-text-primary">Ready. Save below to use it.</Text>
                </View>
              ) : null}

              {upload.phase === "failed" ? (
                <View className="gap-2" accessibilityRole="alert" testID="payout-qr-failed">
                  <Text className="text-center text-body text-error">{upload.error}</Text>
                  {upload.photo ? (
                    <Pressable
                      onPress={upload.retry}
                      accessibilityRole="button"
                      accessibilityLabel="Try sending the picture again"
                      className="min-h-11 flex-row items-center justify-center gap-2 self-center rounded-full border border-accent px-4"
                      style={({ pressed }) => (pressed ? { opacity: 0.7 } : undefined)}
                    >
                      <RotateCw size={16} color={colors.textPrimary} strokeWidth={2} />
                      <Text className="text-button text-text-primary">Try again</Text>
                    </Pressable>
                  ) : null}
                </View>
              ) : upload.error ? (
                <Text className="text-center text-body text-error" accessibilityRole="alert">
                  {upload.error}
                </Text>
              ) : null}

              {fieldError("qr") && upload.phase !== "failed" ? (
                <Text className="text-center text-body text-error" accessibilityRole="alert">
                  {fieldError("qr")}
                </Text>
              ) : null}

              <View className="flex-row gap-3">
                <View className="flex-1">
                  <SecondaryButton
                    label={hasQr ? "Choose another" : "Choose screenshot"}
                    disabled={uploading || saving}
                    onPress={() => void upload.pick("library")}
                  />
                </View>
                <View className="flex-1">
                  <SecondaryButton
                    label={hasQr ? "Retake photo" : "Take photo"}
                    disabled={uploading || saving}
                    onPress={() => void upload.pick("camera")}
                  />
                </View>
              </View>
              <Text className="text-caption text-text-muted">
                A screenshot of the receiving QR from your e-wallet app reads best. Only you and GRIDGO staff can see it.
              </Text>
            </View>

            <View className="gap-2">
              <SegmentedControl<api.PayoutHolder | "">
                label="Whose account is this?"
                segments={HOLDER_SEGMENTS}
                value={draft.holder ?? ""}
                onChange={(holder) => {
                  if (holder) edit({ holder });
                }}
                disabled={saving}
              />
              {fieldError("holder") ? <Text className="text-caption text-error">{fieldError("holder")}</Text> : null}
            </View>

            <FieldShell
              label="Account name"
              hint={
                draft.holder && draft.holder !== "mine"
                  ? "The account owner's name, as the e-wallet shows it after a scan."
                  : "Your name as the e-wallet shows it after a scan, so Operations knows it is you."
              }
              error={fieldError("accountName")}
            >
              <TextField
                value={draft.accountName}
                onChange={(accountName) => edit({ accountName })}
                kind="name"
                placeholder="Juan D."
                accessibilityLabel="Account name"
                editable={!saving}
              />
            </FieldShell>

            {changed ? (
              <View className="gap-2" testID="payout-consent">
                <CheckboxRow
                  checked={draft.consented}
                  onChange={(consented) => edit({ consented })}
                  label={loaded.consentWording}
                  disabled={saving}
                />
                {fieldError("consent") ? <Text className="text-caption text-error">{fieldError("consent")}</Text> : null}
              </View>
            ) : null}

            <Text className="text-body text-text-secondary">
              A change applies to your next payout. A payout already prepared keeps the QR it was prepared with, and
              Operations is told when you change it.
            </Text>

            {/* Beside the action, where the rider is looking when the save lands. */}
            {saved ? (
              <InlineNotice
                tone="success"
                icon="circle-check"
                title="Payout details saved"
                body="Your next payout goes to this QR. A payout already prepared keeps the QR it was prepared with. Operations has been told."
              />
            ) : null}

            {refusal && !refusal.field ? (
              <InlineNotice
                tone="error"
                icon="circle-x"
                title="Not saved"
                body={refusal.message}
                actionLabel={refusal.reload ? "Load the latest" : undefined}
                onAction={refusal.reload ? () => void load() : undefined}
              />
            ) : null}
          </>
        ) : null}
      </FormScroll>

      <StickyActionBar
        onHeight={setActionBarHeight}
        note={loaded && changed ? (showProblems ? blocked : uploading ? blocked : null) : null}
      >
        {loaded && changed ? (
          <PrimaryButton
            label={saving ? "Saving…" : account ? "Save payout details" : "Save payout QR"}
            onPress={() => void save()}
            disabled={saving || uploading}
            size="large"
          />
        ) : (
          <SecondaryButton label="Back to wallet" onPress={() => router.back()} size="large" />
        )}
      </StickyActionBar>

      <BlockingOverlay visible={saving} label="Saving your payout details…" />
    </Screen>
  );
}

function UploadLine({ stage, progress }: { stage: NonNullable<ReturnType<typeof usePayoutQrUpload>["stage"]>; progress: number | null }) {
  return (
    <>
      <Text className="text-caption font-bold text-text-primary" accessibilityLiveRegion="polite">
        {uploadStageLine(stage, progress)}
      </Text>
      <UploadBar stage={stage} progress={progress} />
    </>
  );
}
