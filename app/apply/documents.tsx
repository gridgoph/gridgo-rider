import { Redirect, useFocusEffect, useRouter } from "expo-router";
import { Check } from "lucide-react-native";
import { useCallback, useState } from "react";
import { Text, TextInput, View } from "react-native";

import { DocumentCard, SourceChoice, type Thumb } from "@/components/apply/DocumentCard";
import { StepField, StepFrame } from "@/components/apply/StepFrame";
import { InlineNotice } from "@/components/InlineNotice";
import { TextField } from "@/components/TextField";
import { fieldInputStyle } from "@/constants/theme";
import { useOwnApplication } from "@/hooks/useApproval";
import { useDocumentUpload, type DocumentUpload } from "@/hooks/useDocumentUpload";
import { useThemeColors } from "@/hooks/useTheme";
import * as api from "@/lib/api";
import {
  addedCount,
  currentDocument,
  formatLicenseExpiry,
  hasStarted,
  licenseExpiryProblem,
  parseLicenseExpiry,
  payoutReady,
  startRidingFooterNote,
  submitIdempotencyKey,
  UNLOCK_CARDS,
  unlockMissing,
  type RiderDocument,
  type RiderDocumentKind,
} from "@/lib/riderOnboarding";
import { starterStanding } from "@/lib/riderStarter";
import { useRiderApply, type DocumentPreview } from "@/store/riderApply";
import { useSession } from "@/store/session";

function thumbFor(
  documents: readonly RiderDocument[],
  previews: Partial<Record<RiderDocumentKind, DocumentPreview>>,
  upload: DocumentUpload,
  kind: RiderDocumentKind,
): Thumb {
  // The photo just picked shows at once, before GRIDGO has it.
  const going = upload.uploads[kind];
  if (going) return { uri: going.file.uri, pdf: going.file.mimeType === "application/pdf" };
  const saved = currentDocument(documents, kind);
  if (!saved) return null;
  return previews[kind] ?? { uri: null, pdf: false, fileId: saved.fileId };
}

/** A group's heading: what it is for, and whether it is done. */
function GroupHeading({ title, detail, done }: { title: string; detail: string; done?: boolean }) {
  const colors = useThemeColors();
  return (
    <View className="gap-1 pt-2">
      <View className="flex-row items-center gap-2">
        <Text className="text-overline font-bold text-text-primary" accessibilityRole="header">
          {title}
        </Text>
        {done ? (
          <View className="flex-row items-center gap-1">
            <Check size={14} color={colors.success} strokeWidth={3} />
            <Text className="text-overline font-bold text-success">DONE</Text>
          </View>
        ) : null}
      </View>
      <Text className="text-caption text-text-muted">{detail}</Text>
    </View>
  );
}

/**
 * Step 3 of 4 · Start riding (issue reports 3D146B7C, 0ABEEDCA, 9EA457FE).
 *
 * Two groups. **Start riding** — licence front and back, a clear photo of the
 * plate, the payout QR — is what makes a Starter rider; Next stays grey until
 * GRIDGO has all four. **Unlock more orders** — OR/CR, the motorcycle photo
 * with its description, the resume — can wait: Operations reviews them to
 * lift the five-order limit.
 *
 * A Starter rider comes back here from the map's banner. The step bar goes,
 * the Start riding group reads Done, and the button sends the rest for review.
 *
 * Every card reads "Added" only once the server has the file. A file on its
 * way says Sending, then Checking; a failure keeps the file for Try again.
 */
export default function DocumentsStep() {
  const router = useRouter();
  const colors = useThemeColors();
  const userId = useSession((s) => s.user?.id ?? null);
  const application = useOwnApplication();
  const previews = useRiderApply((s) => s.previews);
  const draft = useRiderApply((s) => s.draft);
  const patchDraft = useRiderApply((s) => s.patchDraft);
  const upload = useDocumentUpload();
  const [plateNumber, setPlateNumber] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sendKey, setSendKey] = useState(() => submitIdempotencyKey());

  useFocusEffect(
    useCallback(() => {
      if (userId) void useRiderApply.getState().load(userId);
    }, [userId]),
  );

  const documents = application?.documents ?? [];
  const payout = application?.riderPayoutAccount ?? null;
  const started = hasStarted(application) && application?.approvalCase?.status === "pending";
  // Refused: new photos send the application back to review on their own once
  // every document is current (gridgo-api `docs/RIDER_ONBOARDING_API.md`).
  const rejected = application?.approvalCase?.status === "rejected";
  // Under review the API locks every slot; nothing here can change until Ops answers.
  const locked = application?.riderVerification?.status === "under_review";
  const rejectionReason = application?.approvalCase?.rejectionReason?.trim() || null;
  const standing = starterStanding(application);
  const front = currentDocument(documents, "drivers_license");
  const back = currentDocument(documents, "drivers_license_back");
  const plate = currentDocument(documents, "plate_photo");
  const motorcycle = currentDocument(documents, "motorcycle_photo");
  const plateMissing = application?.missingDocuments.includes("plate_number") ?? false;

  // The expiry travels with the licence front. A rider who signed up before
  // this screen typed none on this phone, so the card asks for it.
  const typedExpiry = parseLicenseExpiry(draft.licenseExpiry);
  const expiryProblem = licenseExpiryProblem(draft.licenseExpiry);
  const askExpiry = !front || expiryProblem !== null;
  const expiryChanged = Boolean(front && typedExpiry && front.expiresOn !== typedExpiry);
  const descriptionChanged = Boolean(motorcycle && draft.description.trim() !== (motorcycle.description ?? ""));
  const missingDescription = !draft.description.trim();

  const startNote = startRidingFooterNote(documents, payout);
  const unlockLeft = unlockMissing(documents);
  const note = rejected
    ? null
    : expiryChanged
    ? "The license expiry changed · retake the front to save it"
    : descriptionChanged
      ? "The description changed · retake the motorcycle photo to save it"
      : started
        ? unlockLeft.length
          ? `${addedCount(documents, UNLOCK_CARDS)} of ${UNLOCK_CARDS.length} added · add the rest to send them for review`
          : null
        : plateMissing
          ? "Enter your plate number to continue"
          : startNote;
  const ready = (note === null || rejected) && !upload.sending;

  function openLicense(side?: 0 | 1) {
    if (side === 1 || (side === undefined && front && !back)) upload.open("drivers_license_back");
    else upload.open("drivers_license");
  }

  function chooser(kind: RiderDocumentKind, prompt: string) {
    if (upload.choosing !== kind) return null;
    if (kind === "motorcycle_photo" && missingDescription) {
      return <Text className="text-caption text-error">Write a short description first, then add the photo.</Text>;
    }
    if (kind === "drivers_license" && expiryProblem) {
      return <Text className="text-caption text-error">{`${expiryProblem} Then add the front.`}</Text>;
    }
    return (
      <SourceChoice
        prompt={prompt}
        cameraAvailable={upload.cameraAvailable}
        onCamera={() => void upload.pick("camera")}
        onFile={() => void upload.pick("file")}
        onCancel={upload.cancel}
      />
    );
  }

  async function savePlateNumber(): Promise<boolean> {
    const typed = plateNumber.trim();
    if (!typed) return false;
    try {
      const profile = await api.getRiderProfile();
      await api.updateRiderProfile(profile.version, { plateNumber: typed });
      patchDraft({ plateNumber: typed });
      if (userId) await useRiderApply.getState().load(userId);
      return true;
    } catch (caught) {
      setError(api.apiErrorMessage(caught, "Your plate number was not saved. Try again."));
      return false;
    }
  }

  async function next() {
    setError(null);
    if (rejected) {
      if (router.canGoBack()) router.back();
      else router.replace("/(tabs)/map");
      return;
    }
    if (!started) {
      if (plateMissing && !(await savePlateNumber())) return;
      router.push("/apply/review");
      return;
    }
    // A Starter rider sends the rest for full review.
    const approvalCase = application?.approvalCase;
    const verification = application?.riderVerification;
    if (!approvalCase || !verification || sending) return;
    setSending(true);
    try {
      // The rider agreed to this same document wording when they started riding.
      await api.submitRiderApplication(approvalCase.version, verification.consentVersion, sendKey);
      if (userId) await useRiderApply.getState().load(userId);
      if (router.canGoBack()) router.back();
      else router.replace("/(tabs)/map");
    } catch (caught) {
      setSendKey(submitIdempotencyKey());
      if (userId) void useRiderApply.getState().load(userId);
      const code = api.apiErrorCode(caught);
      setError(
        code === "rider_documents_incomplete"
          ? "A document is missing or was sent back. Check the cards above."
          : code === "document_expired"
            ? "Your license has expired. Retake the front with the new expiry."
            : api.apiErrorMessage(caught, "Not sent. Check your connection and try again."),
      );
    } finally {
      setSending(false);
    }
  }

  const licenseSlot = upload.uploads.drivers_license ? "drivers_license" : "drivers_license_back";
  const licenseUpload = upload.uploads[licenseSlot] ?? null;
  const licenseStatus = front && back
    ? front.expiresOn
      ? `Added · expires ${formatLicenseExpiry(front.expiresOn)}`
      : "Front and back added"
    : front
      ? "Front added · add the back"
      : back
        ? "Back added · add the front"
        : "Front and back";

  const unlockDetail = rejected
    ? "GRIDGO checks all six again."
    : standing
      ? `GRIDGO reviews these within 24 hours, then the ${standing.jobsLimit}-order limit goes.`
      : "Add them now or after your first orders. GRIDGO reviews them to lift the 5-order limit.";

  const startDetail = rejected
    ? "Replace any that Ops pointed out."
    : !started
      ? "Needed now. With these you can take up to 5 orders today."
      : startNote === null
        ? "You're a Starter rider. These stay as they are."
        : "Needed to keep getting offers. Add what is missing.";

  const unlockCards = (
    <>
      <GroupHeading title="UNLOCK MORE ORDERS" detail={unlockDetail} done={unlockLeft.length === 0} />
      <DocumentCard
        title="OR/CR"
        status={currentDocument(documents, "or_cr") ? "Added" : "Photo or PDF"}
        tone={currentDocument(documents, "or_cr") ? "done" : "todo"}
        thumbs={[thumbFor(documents, previews, upload, "or_cr")]}
        icon="file"
        actionLabel={currentDocument(documents, "or_cr") ? "Retake" : "Add"}
        onAction={() => upload.open("or_cr")}
        disabled={locked}
        upload={upload.uploads.or_cr}
        onRetry={() => upload.retry("or_cr")}
        onStop={() => upload.stop("or_cr")}
      >
        {chooser("or_cr", "OR/CR")}
      </DocumentCard>

      <DocumentCard
        title="Motorcycle photo"
        status={descriptionChanged ? "Description changed · retake" : motorcycle ? "Added · side view" : "Side view, plate showing"}
        tone={descriptionChanged ? "attention" : motorcycle ? "done" : "todo"}
        thumbs={[thumbFor(documents, previews, upload, "motorcycle_photo")]}
        icon="bike"
        actionLabel={motorcycle && !descriptionChanged ? "Retake" : "Add"}
        onAction={() => upload.open("motorcycle_photo")}
        disabled={locked}
        upload={upload.uploads.motorcycle_photo}
        onRetry={() => upload.retry("motorcycle_photo")}
        onStop={() => upload.stop("motorcycle_photo")}
      >
        <StepField label="Short description">
          <TextInput
            value={draft.description}
            onChangeText={(description) => patchDraft({ description })}
            placeholder="Black motorcycle, with top box"
            placeholderTextColor={colors.textMuted}
            accessibilityLabel="Short description"
            maxLength={500}
            className="gg-field"
            style={fieldInputStyle}
          />
        </StepField>
        {chooser("motorcycle_photo", "Motorcycle photo")}
      </DocumentCard>

      <DocumentCard
        title="Resume"
        status={currentDocument(documents, "resume") ? "Added" : "PDF or photo"}
        tone={currentDocument(documents, "resume") ? "done" : "todo"}
        thumbs={[thumbFor(documents, previews, upload, "resume")]}
        icon="file"
        actionLabel={currentDocument(documents, "resume") ? "Retake" : "Add"}
        onAction={() => upload.open("resume")}
        disabled={locked}
        upload={upload.uploads.resume}
        onRetry={() => upload.retry("resume")}
        onStop={() => upload.stop("resume")}
      >
        {chooser("resume", "Resume")}
      </DocumentCard>
    </>
  );

  const startCards = (
    <>
      <GroupHeading
        title="START RIDING"
        detail={startDetail}
        done={startNote === null}
      />
      <DocumentCard
        title="Driver's license"
        status={expiryChanged ? "Expiry changed · retake the front" : licenseStatus}
        tone={expiryChanged ? "attention" : front && back ? "done" : front || back ? "attention" : "todo"}
        thumbs={[
          thumbFor(documents, previews, upload, "drivers_license"),
          thumbFor(documents, previews, upload, "drivers_license_back"),
        ]}
        thumbLabels={["Retake license front", "Retake license back"]}
        onThumb={locked ? undefined : (index) => openLicense(index === 1 ? 1 : 0)}
        icon="file"
        actionLabel={front && back && !expiryChanged ? "Retake" : "Add"}
        onAction={() => {
          if (licenseUpload?.error) openLicense(licenseSlot === "drivers_license" ? 0 : 1);
          else openLicense(expiryChanged ? 0 : undefined);
        }}
        disabled={locked}
        upload={licenseUpload}
        onRetry={() => upload.retry(licenseSlot)}
        onStop={() => upload.stop(licenseSlot)}
      >
        {askExpiry ? (
          <StepField
            label="License expiry"
            hint="As printed on the front of your license."
            error={draft.licenseExpiry.trim() ? expiryProblem : null}
          >
            <TextField
              value={draft.licenseExpiry}
              onChange={(licenseExpiry) => patchDraft({ licenseExpiry })}
              autoCapitalize="words"
              placeholder="Mar 14, 2030"
              accessibilityLabel="License expiry"
            />
          </StepField>
        ) : null}
        {chooser("drivers_license", "License front")}
        {chooser("drivers_license_back", "License back")}
      </DocumentCard>

      <DocumentCard
        title="Plate photo"
        status={plate ? "Added" : "Clear photo, every letter showing"}
        tone={plate ? "done" : "todo"}
        thumbs={[thumbFor(documents, previews, upload, "plate_photo")]}
        icon="bike"
        actionLabel={plate ? "Retake" : "Add"}
        onAction={() => upload.open("plate_photo")}
        disabled={locked}
        upload={upload.uploads.plate_photo}
        onRetry={() => upload.retry("plate_photo")}
        onStop={() => upload.stop("plate_photo")}
      >
        {plateMissing ? (
          <StepField label="Plate number" hint="The plate on the motorcycle you ride for GRIDGO.">
            <TextField
              value={plateNumber}
              onChange={setPlateNumber}
              placeholder="123 ABC"
              accessibilityLabel="Plate number"
            />
          </StepField>
        ) : null}
        {chooser("plate_photo", "Plate photo")}
      </DocumentCard>

      <DocumentCard
        title="Payout QR"
        status={payoutReady(payout) ? `Added · ${payout!.accountName}` : "Where GRIDGO pays you"}
        tone={payoutReady(payout) ? "done" : "todo"}
        thumbs={[payout?.qr?.fileId ? { uri: null, pdf: false, fileId: payout.qr.fileId } : null]}
        icon="qr"
        actionLabel={payoutReady(payout) ? "Change" : "Add"}
        onAction={() => router.push("/apply/payout")}
        disabled={locked}
      />
    </>
  );

  // An old reminder tapped after approval: nothing here is needed any more.
  if (application?.approvalCase?.status === "approved") return <Redirect href="/(tabs)/map" />;

  return (
    <StepFrame
      step={started || rejected ? null : 3}
      duration="2 MIN"
      eyebrow={
        rejected
          ? "NOT ACCREDITED"
          : standing
            ? `STARTER RIDER · ${standing.jobsLeft} OF ${standing.jobsLimit} ORDERS LEFT`
            : undefined
      }
      title={rejected ? "Replace your documents" : started ? "Unlock more orders" : "Start riding"}
      lede={
        rejected
          ? "Replace what Ops pointed out. GRIDGO checks again once every document is current."
          : started
            ? "Add your OR/CR, motorcycle photo and resume. Only GRIDGO Ops sees these."
            : "Clear photos, all 4 corners showing. Only GRIDGO Ops sees these."
      }
      onBack={() =>
        router.canGoBack() ? router.back() : router.replace(started || rejected ? "/(tabs)/map" : "/apply/vehicle")
      }
      note={note}
      actionLabel={rejected ? "Done" : started ? (sending ? "Sending…" : "Send for review") : "Next"}
      onAction={() => void next()}
      actionDisabled={!ready || sending}
      footerExtra={
        upload.pickError ?? error ? (
          <InlineNotice tone="error" icon="circle-x" title="Not added" body={(upload.pickError ?? error) as string} />
        ) : null
      }
    >
      <View className="gap-2">
        {rejected && rejectionReason ? (
          <View className="gap-1 rounded-field bg-surface-variant p-3">
            <Text className="text-overline font-bold text-text-muted">FROM GRIDGO OPS</Text>
            <Text className="text-body text-text-primary">{`"${rejectionReason}"`}</Text>
          </View>
        ) : null}
        {/* A rider from the older sign-up typed numbers only; this phone has no expiry from step 2. */}
        {!started && !rejected && !front && !back && !draft.licenseExpiry.trim() ? (
          <InlineNotice
            tone="info"
            icon="info"
            title="Photos, not just numbers"
            body="Typed license and plate numbers are not enough on their own. Add the photos below to start riding."
          />
        ) : null}
        {started ? unlockCards : startCards}
        {started ? startCards : unlockCards}
      </View>
    </StepFrame>
  );
}
