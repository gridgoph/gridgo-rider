import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";

import { DocumentCard, SourceChoice, type Thumb } from "@/components/apply/DocumentCard";
import { StepField, StepFrame } from "@/components/apply/StepFrame";
import { CheckboxRow } from "@/components/CheckboxRow";
import { InlineNotice } from "@/components/InlineNotice";
import { TextField } from "@/components/TextField";
import { useOwnApplication } from "@/hooks/useApproval";
import { useDocumentUpload } from "@/hooks/useDocumentUpload";
import * as api from "@/lib/api";
import { hasStarted, type PayoutHolder, type RiderPayoutAccount } from "@/lib/riderOnboarding";
import { useRiderApply } from "@/store/riderApply";
import { useSession } from "@/store/session";

const HOLDERS: readonly { id: PayoutHolder; label: string }[] = [
  { id: "mine", label: "Mine" },
  { id: "family", label: "Family" },
  { id: "other", label: "Someone else" },
];

/** Why the payout QR was refused, in the rider's terms. */
function payoutMessage(error: unknown): string {
  switch (api.apiErrorCode(error)) {
    case "payout_account_stale":
      return "Your payout details changed on another phone. Check them and save again.";
    case "invalid_payout_qr":
      return "GRIDGO could not use that QR photo. Add it again.";
    case "file_already_attached":
      return "That QR photo is already in use. Add a new photo of it.";
    case "payout_consent_required":
      return "Tick the box to let GRIDGO send your payouts to this account.";
    case "invalid_payout_account":
      return "Enter the account name exactly as it shows on the QR.";
    default:
      return api.apiErrorMessage(error, "Your payout QR was not saved. Check your connection and try again.");
  }
}

/**
 * Payout QR (issue report 9EA457FE): a Start riding step at sign-up, and
 * Wallet › Payout details afterwards, where a rider changes it.
 *
 * Where GRIDGO sends the rider's earnings: a photo or screenshot of their
 * e-wallet receive QR, the account name on it, whose account it is, and the
 * server's own consent wording beside a box that starts unticked. The photo
 * is stored privately first (`rider_payout_qr`), then saved with the rest in
 * one versioned `PATCH /me/rider/payout-account`.
 */
export function PayoutQrScreen({ from }: { from: "apply" | "wallet" }) {
  const router = useRouter();
  const userId = useSession((s) => s.user?.id ?? null);
  const application = useOwnApplication();
  const [account, setAccount] = useState<RiderPayoutAccount | null>(application?.riderPayoutAccount ?? null);
  const [wording, setWording] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [accountName, setAccountName] = useState(account?.accountName ?? "");
  const [holder, setHolder] = useState<PayoutHolder>(account?.holder ?? "mine");
  const [agreed, setAgreed] = useState(false);
  const [picked, setPicked] = useState<{ fileId: string; uri: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const upload = useDocumentUpload({
    onPayoutStored: (fileId, file) => setPicked({ fileId, uri: file.uri }),
  });

  useEffect(() => {
    let live = true;
    api.getRiderPayoutAccount()
      .then((result) => {
        if (!live) return;
        setWording(result.consentWording);
        setAccount(result.payoutAccount);
        if (result.payoutAccount) {
          setAccountName((typed) => typed || result.payoutAccount!.accountName);
          setHolder(result.payoutAccount.holder);
        }
      })
      .catch((caught) => {
        if (live) setLoadError(api.apiErrorMessage(caught, "GRIDGO could not open your payout details. Try again."));
      });
    return () => {
      live = false;
    };
  }, []);

  const qrFileId = picked?.fileId ?? account?.qr?.fileId ?? null;
  const going = upload.uploads.payout_qr;
  const thumb: Thumb = going
    ? { uri: going.file.uri, pdf: false }
    : picked
      ? { uri: picked.uri, pdf: false }
      : account?.qr?.fileId
        ? { uri: null, pdf: false, fileId: account.qr.fileId }
        : null;
  const changed = !account || picked !== null || accountName.trim() !== account.accountName || holder !== account.holder;
  // From Wallet there is no next step, only the save.
  const goal = from === "wallet" ? "save" : "continue";
  const note = !qrFileId
    ? `Add your payout QR to ${goal}`
    : !accountName.trim()
      ? `Enter the account name to ${goal}`
      : !agreed && changed
        ? `Tick the box to ${goal}`
        : null;

  function done() {
    if (router.canGoBack()) router.back();
    else router.replace(from === "wallet" ? "/(tabs)/wallet" : "/apply/documents");
  }

  async function save() {
    if (!changed) {
      done();
      return;
    }
    if (!qrFileId || !wording || saving || note) return;
    setSaving(true);
    setError(null);
    try {
      await api.saveRiderPayoutAccount({
        expectedVersion: account?.version ?? 0,
        accountName: accountName.trim(),
        holder,
        qrFileId,
        consentWording: wording,
      });
      if (userId) await useRiderApply.getState().load(userId);
      done();
    } catch (caught) {
      const code = api.apiErrorCode(caught);
      if (code === "invalid_payout_qr" || code === "file_already_attached") setPicked(null);
      if (code === "payout_account_stale") {
        void api.getRiderPayoutAccount().then((result) => setAccount(result.payoutAccount)).catch(() => undefined);
      }
      setError(payoutMessage(caught));
    } finally {
      setSaving(false);
    }
  }

  // A step of sign-up only before the rider has started; afterwards, and from
  // the Wallet, it is the rider's own payout details.
  const asStep = from === "apply" && !hasStarted(application);

  return (
    <StepFrame
      step={asStep ? 3 : null}
      duration="1 MIN"
      eyebrow="PAYOUT DETAILS"
      title="Payout QR"
      lede={
        asStep
          ? "GRIDGO pays your deliveries once a day to this QR. Use your e-wallet's receive QR."
          : "GRIDGO pays your deliveries once a day to this QR. A change applies from the next payout."
      }
      onBack={done}
      note={loadError ? null : note}
      actionLabel={saving ? "Saving…" : changed ? "Save payout QR" : "Done"}
      onAction={() => void save()}
      actionDisabled={saving || upload.sending || (changed && note !== null) || !wording}
      footerExtra={
        loadError ?? upload.pickError ?? error ? (
          <InlineNotice
            tone="error"
            icon="circle-x"
            title="Not saved"
            body={(loadError ?? upload.pickError ?? error) as string}
          />
        ) : null
      }
    >
      <View className="gap-4">
        <DocumentCard
          title="QR photo"
          status={qrFileId ? (picked ? "Added · save to use it" : "Added") : "Photo or screenshot"}
          tone={qrFileId ? "done" : "todo"}
          thumbs={[thumb]}
          icon="qr"
          actionLabel={qrFileId ? "Change" : "Add"}
          onAction={() => upload.open("payout_qr")}
          upload={going}
          onRetry={() => upload.retry("payout_qr")}
          onStop={() => upload.stop("payout_qr")}
        >
          {upload.choosing === "payout_qr" ? (
            <SourceChoice
              prompt="Payout QR"
              cameraAvailable={upload.cameraAvailable}
              onCamera={() => void upload.pick("camera")}
              onFile={() => void upload.pick("file")}
              onCancel={upload.cancel}
            />
          ) : null}
        </DocumentCard>

        <StepField label="Account name" hint="Exactly as it shows on the QR.">
          <TextField
            value={accountName}
            onChange={setAccountName}
            kind="name"
            placeholder="Name on the account"
            accessibilityLabel="Account name"
          />
        </StepField>

        <StepField label="Whose account is it?">
          <View className="flex-row flex-wrap gap-2" accessibilityRole="radiogroup" accessibilityLabel="Whose account is it?">
            {HOLDERS.map((choice) => {
              const selected = holder === choice.id;
              return (
                <Pressable
                  key={choice.id}
                  onPress={() => setHolder(choice.id)}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: selected }}
                  aria-checked={selected}
                  className={
                    selected
                      ? "min-h-11 items-center justify-center rounded-pill bg-accent px-5"
                      : "min-h-11 items-center justify-center rounded-pill border border-outline bg-surface px-5"
                  }
                >
                  <Text className={selected ? "text-button text-accent-on" : "text-button text-text-primary"}>
                    {choice.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </StepField>

        {wording && changed ? <CheckboxRow checked={agreed} onChange={setAgreed} label={wording} /> : null}
      </View>
    </StepFrame>
  );
}
