import { useFocusEffect, useRouter } from "expo-router";
import { Check, Clock } from "lucide-react-native";
import { useCallback, useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";

import { StepFrame } from "@/components/apply/StepFrame";
import { InlineNotice } from "@/components/InlineNotice";
import { useThemeColors } from "@/hooks/useTheme";
import * as api from "@/lib/api";
import { addedCount, DOCUMENT_CARDS, submitIdempotencyKey } from "@/lib/riderOnboarding";
import { loadRiderDetails } from "@/lib/riderProfile";
import { useRiderApply } from "@/store/riderApply";
import { useSession } from "@/store/session";

function SummaryRow({ label, value, tone }: { label: string; value: string; tone?: "success" }) {
  return (
    <View className="flex-row items-center justify-between gap-4 py-3">
      <Text className="text-body text-text-secondary">{label}</Text>
      <Text
        className={tone === "success" ? "shrink text-right text-body font-bold text-success" : "shrink text-right text-body font-bold text-text-primary"}
        numberOfLines={1}
      >
        {value}
      </Text>
    </View>
  );
}

/** "Black motorcycle, with top box" → "Black motorcycle" for the one-line summary. */
function motorcycleLabel(description: string, plate: string): string {
  const model = description.split(",")[0]?.trim() || "Motorcycle";
  return plate ? `${model} · ${plate}` : model;
}

/**
 * Step 4 of 4 · Review and send (issue report 3D146B7C).
 *
 * The summary, then the document privacy consent: the server's own wording
 * beside a box that starts unticked, because a box GRIDGO ticked records
 * nothing the rider did. Sending names version 1 of that wording; the server
 * records its own time and the exact text (`POST /me/approval-cases/rider/submit`).
 */
export default function ReviewStep() {
  const router = useRouter();
  const colors = useThemeColors();
  const user = useSession((s) => s.user);
  const application = useRiderApply((s) => s.application);
  const draft = useRiderApply((s) => s.draft);
  const [agreed, setAgreed] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [details, setDetails] = useState<{ name: string; phone: string; plate: string } | null>(null);
  const [sendKey, setSendKey] = useState(() => submitIdempotencyKey());

  const userId = user?.id;
  useFocusEffect(
    useCallback(() => {
      if (userId) void useRiderApply.getState().load(userId);
    }, [userId]),
  );

  useEffect(() => {
    void loadRiderDetails().then((outcome) => {
      if (outcome.status !== "ok") return;
      setDetails({
        name: outcome.value.name ?? "",
        phone: outcome.value.phone ?? "",
        plate: outcome.value.plateNumber,
      });
    });
  }, []);

  const verification = application?.riderVerification;
  const documents = application?.documents ?? [];
  const count = addedCount(documents);
  const complete = count === DOCUMENT_CARDS.length;
  const name = details?.name || user?.name || draft.name;
  const phone = draft.phone || details?.phone || "";
  const plate = details?.plate || draft.plateNumber;

  async function send() {
    if (!agreed || sending || !application?.approvalCase || !verification) return;
    setSending(true);
    setError(null);
    try {
      await api.submitRiderApplication(application.approvalCase.version, verification.consentVersion, sendKey);
      if (user?.id) await useRiderApply.getState().load(user.id);
      router.replace("/apply");
    } catch (caught) {
      const code = caught instanceof api.ApiError ? (caught.body as { error?: string } | null)?.error : undefined;
      // A refused send is a different send next time.
      setSendKey(submitIdempotencyKey());
      if (user?.id) void useRiderApply.getState().load(user.id);
      setError(
        code === "rider_documents_incomplete"
          ? "A document is missing. Go back and add all four."
          : code === "document_expired"
            ? "Your license has expired. Go back and add a current one."
            : api.apiErrorMessage(caught, "Your application was not sent. Check your connection and try again."),
      );
    } finally {
      setSending(false);
    }
  }

  return (
    <StepFrame
      step={4}
      duration="30 SEC"
      title="Review and send"
      lede="Check your details. Wrong details slow the review."
      onBack={() => (router.canGoBack() ? router.back() : router.replace("/apply/documents"))}
      actionLabel={sending ? "Sending…" : "Send for review"}
      onAction={() => void send()}
      actionDisabled={!agreed || !complete || sending || !verification}
      footerExtra={error ? <InlineNotice tone="error" icon="circle-x" title="Not sent" body={error} /> : null}
    >
      <View className="rounded-card border border-outline bg-surface px-4 py-1">
        <SummaryRow label="Name" value={name} />
        <View className="gg-divider" />
        <SummaryRow label="Mobile" value={phone} />
        <View className="gg-divider" />
        <SummaryRow label="Motorcycle" value={motorcycleLabel(draft.description, plate)} />
        <View className="gg-divider" />
        <SummaryRow
          label="Documents"
          value={`${count} of ${DOCUMENT_CARDS.length} added`}
          tone={complete ? "success" : undefined}
        />
      </View>

      {verification ? (
        <Pressable
          onPress={() => setAgreed((value) => !value)}
          accessibilityRole="checkbox"
          accessibilityState={{ checked: agreed }}
          aria-checked={agreed}
          accessibilityLabel={verification.consentWording}
          className="flex-row items-start gap-3 rounded-card border border-outline bg-surface p-4"
        >
          <View
            className={
              agreed
                ? "mt-0.5 h-6 w-6 items-center justify-center rounded-sm bg-accent"
                : "mt-0.5 h-6 w-6 items-center justify-center rounded-sm border-2 border-text-muted bg-surface"
            }
          >
            {agreed ? <Check size={16} color={colors.accentOn} strokeWidth={3} /> : null}
          </View>
          <Text className="min-w-0 flex-1 text-body text-text-primary">
            {`${verification.consentWording} `}
            <Text
              className="text-body text-text-primary underline"
              accessibilityRole="link"
              onPress={() => router.push("/legal")}
            >
              Privacy notice
            </Text>
          </Text>
        </Pressable>
      ) : null}

      <View className="flex-row items-start gap-3 rounded-card bg-notice-tint p-4">
        <Clock size={16} color={colors.textPrimary} style={{ marginTop: 2 }} />
        <Text className="min-w-0 flex-1 text-body text-text-primary">
          Ops usually checks within 1 business day. You can take jobs once approved.
        </Text>
      </View>
    </StepFrame>
  );
}
