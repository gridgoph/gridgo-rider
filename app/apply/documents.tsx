import { useFocusEffect, useRouter } from "expo-router";
import { useCallback } from "react";
import { Text, TextInput, View } from "react-native";

import { DocumentCard, SourceChoice, type Thumb } from "@/components/apply/DocumentCard";
import { StepField, StepFrame } from "@/components/apply/StepFrame";
import { InlineNotice } from "@/components/InlineNotice";
import { fieldInputStyle } from "@/constants/theme";
import { useDocumentUpload } from "@/hooks/useDocumentUpload";
import { useThemeColors } from "@/hooks/useTheme";
import {
  currentDocument,
  documentsFooterNote,
  parseLicenseExpiry,
  type RiderDocument,
  type RiderDocumentKind,
} from "@/lib/riderOnboarding";
import { useRiderApply, type DocumentPreview } from "@/store/riderApply";
import { useSession } from "@/store/session";

function thumbFor(
  documents: readonly RiderDocument[],
  previews: Partial<Record<RiderDocumentKind, DocumentPreview>>,
  kind: RiderDocumentKind,
): Thumb {
  const saved = currentDocument(documents, kind);
  if (!saved) return null;
  return previews[kind] ?? { uri: null, pdf: false, fileId: saved.fileId };
}

/**
 * Step 3 of 4 · Your documents (issue report 3D146B7C).
 *
 * Four cards — licence front and back, OR/CR, motorcycle photo with a short
 * description, resume — each taken now or chosen from the phone. A card is
 * "Added" once GRIDGO has it, read back from the server; Next stays grey until
 * all four are, and the line above it names what is still missing.
 */
export default function DocumentsStep() {
  const router = useRouter();
  const colors = useThemeColors();
  const userId = useSession((s) => s.user?.id ?? null);
  const application = useRiderApply((s) => s.application);
  const previews = useRiderApply((s) => s.previews);
  const draft = useRiderApply((s) => s.draft);
  const patchDraft = useRiderApply((s) => s.patchDraft);
  const upload = useDocumentUpload();

  useFocusEffect(
    useCallback(() => {
      if (userId) void useRiderApply.getState().load(userId);
    }, [userId]),
  );

  const documents = application?.documents ?? [];
  const front = currentDocument(documents, "drivers_license");
  const back = currentDocument(documents, "drivers_license_back");
  const motorcycle = currentDocument(documents, "motorcycle_photo");

  // What was typed on the steps before must match what GRIDGO holds.
  const typedExpiry = parseLicenseExpiry(draft.licenseExpiry);
  const expiryChanged = Boolean(front && typedExpiry && front.expiresOn !== typedExpiry);
  const descriptionChanged = Boolean(motorcycle && draft.description.trim() !== (motorcycle.description ?? ""));
  const missingDescription = !draft.description.trim();

  const note = expiryChanged
    ? "The license expiry changed · retake the front to save it"
    : descriptionChanged
      ? "The description changed · retake the motorcycle photo to save it"
      : documentsFooterNote(documents);
  const ready = note === null;

  function openLicense(side?: 0 | 1) {
    if (side === 1 || (side === undefined && front && !back)) upload.open("drivers_license_back");
    else upload.open("drivers_license");
  }

  function chooser(kind: RiderDocumentKind, prompt: string) {
    if (upload.choosing !== kind) return null;
    if (kind === "motorcycle_photo" && missingDescription) {
      return (
        <Text className="text-caption text-error">Write a short description first, then add the photo.</Text>
      );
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

  const licenseStatus = front && back
    ? "Front and back added"
    : front
      ? "Front added · add the back"
      : back
        ? "Back added · add the front"
        : "Front and back";

  return (
    <StepFrame
      step={3}
      duration="2 MIN"
      title="Your documents"
      lede="Clear photos, all 4 corners showing. Only GRIDGO Ops sees these."
      onBack={() => (router.canGoBack() ? router.back() : router.replace("/apply/vehicle"))}
      note={note}
      actionLabel="Next"
      onAction={() => router.push("/apply/review")}
      actionDisabled={!ready || upload.sending !== null}
      footerExtra={
        upload.error ? (
          <InlineNotice tone="error" icon="circle-x" title="Not added" body={upload.error} />
        ) : null
      }
    >
      <View className="gap-2">
        <DocumentCard
          title="Driver's license"
          status={expiryChanged ? "Expiry changed · retake the front" : licenseStatus}
          tone={expiryChanged ? "attention" : front && back ? "done" : front || back ? "attention" : "todo"}
          thumbs={[thumbFor(documents, previews, "drivers_license"), thumbFor(documents, previews, "drivers_license_back")]}
          thumbLabels={["Retake license front", "Retake license back"]}
          onThumb={(index) => openLicense(index === 1 ? 1 : 0)}
          icon="file"
          actionLabel={front && back && !expiryChanged ? "Retake" : "Add"}
          onAction={() => (expiryChanged ? openLicense(0) : openLicense())}
          busy={upload.sending === "drivers_license" || upload.sending === "drivers_license_back"}
          disabled={upload.sending !== null}
        >
          {chooser("drivers_license", "License front")}
          {chooser("drivers_license_back", "License back")}
        </DocumentCard>

        <DocumentCard
          title="OR/CR"
          status={currentDocument(documents, "or_cr") ? "Added" : "Photo or PDF"}
          tone={currentDocument(documents, "or_cr") ? "done" : "todo"}
          thumbs={[thumbFor(documents, previews, "or_cr")]}
          icon="file"
          actionLabel={currentDocument(documents, "or_cr") ? "Retake" : "Add"}
          onAction={() => upload.open("or_cr")}
          busy={upload.sending === "or_cr"}
          disabled={upload.sending !== null}
        >
          {chooser("or_cr", "OR/CR")}
        </DocumentCard>

        <DocumentCard
          title="Motorcycle photo"
          status={
            descriptionChanged ? "Description changed · retake" : motorcycle ? "Added · side view" : "Side view, plate showing"
          }
          tone={descriptionChanged ? "attention" : motorcycle ? "done" : "todo"}
          thumbs={[thumbFor(documents, previews, "motorcycle_photo")]}
          icon="bike"
          actionLabel={motorcycle && !descriptionChanged ? "Retake" : "Add"}
          onAction={() => upload.open("motorcycle_photo")}
          busy={upload.sending === "motorcycle_photo"}
          disabled={upload.sending !== null}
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
          thumbs={[thumbFor(documents, previews, "resume")]}
          icon="file"
          actionLabel={currentDocument(documents, "resume") ? "Retake" : "Add"}
          onAction={() => upload.open("resume")}
          busy={upload.sending === "resume"}
          disabled={upload.sending !== null}
        >
          {chooser("resume", "Resume")}
        </DocumentCard>
      </View>
    </StepFrame>
  );
}
