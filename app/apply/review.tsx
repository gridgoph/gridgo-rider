import { useFocusEffect, useRouter } from "expo-router";
import { Check, Clock } from "lucide-react-native";
import { useCallback, useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";

import { StepFrame } from "@/components/apply/StepFrame";
import { InlineNotice } from "@/components/InlineNotice";
import { useThemeColors } from "@/hooks/useTheme";
import * as api from "@/lib/api";
import {
  addedCount,
  START_RIDING_TOTAL,
  startRidingMissing,
  submitIdempotencyKey,
  UNLOCK_CARDS,
  unlockMissing,
} from "@/lib/riderOnboarding";
import { loadRiderDetails } from "@/lib/riderProfile";
import { useRiderApply } from "@/store/riderApply";
import { setRiderOnline } from "@/store/riderOnline";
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
 * Step 4 of 4 · Review and start (issue reports 3D146B7C, 0ABEEDCA).
 *
 * The summary, then the document privacy consent: the server's own wording
 * beside a box that starts unticked, because a box GRIDGO ticked records
 * nothing the rider did. "Start riding" names version 1 of that wording
 * (`POST /me/rider/start`); the server checks the Start riding items and makes
 * the rider a Starter rider at once, with no Operations approval. A rider who
 * also added the Unlock more orders documents is sent for full review in the
 * same tap (`POST /me/approval-cases/rider/submit`).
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
  const startMissing = startRidingMissing(documents, application?.riderPayoutAccount);
  const startReady = startMissing.length === 0;
  const unlockAdded = addedCount(documents, UNLOCK_CARDS);
  const unlockComplete = unlockMissing(documents).length === 0;
  // The cap is the server's (`starter.maxOrderTotalMinor`), whole pesos.
  const capMinor = application?.starter?.maxOrderTotalMinor ?? 150_000;
  const cap = `₱${Math.floor(capMinor / 100).toLocaleString("en-PH")}`;
  const name = details?.name || user?.name || draft.name;
  const phone = draft.phone || details?.phone || "";
  const plate = details?.plate || draft.plateNumber;

  async function start() {
    if (!agreed || sending || !application?.approvalCase || !verification || !user) return;
    setSending(true);
    setError(null);
    try {
      // The version moves with every document added; start from the newest.
      const fresh = (await useRiderApply.getState().load(user.id)) ?? application;
      const version = fresh.approvalCase?.version ?? application.approvalCase.version;
      await api.startRiding(version, verification.consentVersion);
      if (unlockComplete) {
        const started = await useRiderApply.getState().load(user.id);
        try {
          await api.submitRiderApplication(
            started?.approvalCase?.version ?? version + 1,
            verification.consentVersion,
            sendKey,
          );
        } catch {
          // Starting worked; the banner offers Send for review again.
          setSendKey(submitIdempotencyKey());
        }
      }
      await useRiderApply.getState().load(user.id);
      setRiderOnline(user.id, true);
      router.replace("/(tabs)/map");
    } catch (caught) {
      const code = api.apiErrorCode(caught);
      void useRiderApply.getState().load(user.id);
      setError(
        code === "rider_documents_incomplete"
          ? "Something from Start riding is missing. Go back and add it."
          : code === "approval_case_stale"
            ? "Your documents just changed. Tap Start riding again."
            : code === "document_expired"
              ? "Your license has expired. Go back and add a current one."
              : api.apiErrorMessage(caught, "GRIDGO could not start you. Check your connection and try again."),
      );
    } finally {
      setSending(false);
    }
  }

  return (
    <StepFrame
      step={4}
      duration="30 SEC"
      title="Review and start"
      lede="Check your details. You can take orders as soon as you start."
      onBack={() => (router.canGoBack() ? router.back() : router.replace("/apply/documents"))}
      note={!startReady ? "Go back and finish Start riding first" : !agreed ? "Tick the box to start" : null}
      actionLabel={sending ? "Starting…" : "Start riding"}
      onAction={() => void start()}
      actionDisabled={!agreed || !startReady || sending || !verification}
      footerExtra={error ? <InlineNotice tone="error" icon="circle-x" title="Not started" body={error} /> : null}
    >
      <View className="rounded-card border border-outline bg-surface px-4 py-1">
        <SummaryRow label="Name" value={name} />
        <View className="gg-divider" />
        <SummaryRow label="Mobile" value={phone} />
        <View className="gg-divider" />
        <SummaryRow label="Motorcycle" value={motorcycleLabel(draft.description, plate)} />
        <View className="gg-divider" />
        <SummaryRow
          label="Start riding"
          value={`${START_RIDING_TOTAL - startMissing.length} of ${START_RIDING_TOTAL} added`}
          tone={startReady ? "success" : undefined}
        />
        <View className="gg-divider" />
        <SummaryRow
          label="Unlock more orders"
          value={unlockComplete ? "3 of 3 · sent for review" : `${unlockAdded} of ${UNLOCK_CARDS.length} · add later`}
          tone={unlockComplete ? "success" : undefined}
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
          {unlockComplete
            ? `You start as a Starter rider: up to 5 prepaid orders of up to ${cap} each. Ops checks the rest within 24 hours, then the limit goes.`
            : `You start as a Starter rider: up to 5 prepaid orders of up to ${cap} each. Add your OR/CR, motorcycle photo and resume to unlock more.`}
        </Text>
      </View>
    </StepFrame>
  );
}
