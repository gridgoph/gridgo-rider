import { useFocusEffect, useRouter } from "expo-router";
import { Check, Search, TriangleAlert } from "lucide-react-native";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { AppState, Pressable, ScrollView, Text, View } from "react-native";

import { SourceChoice, StoredThumb } from "@/components/apply/DocumentCard";
import { PerkCard } from "@/components/apply/PerkCard";
import { InlineNotice } from "@/components/InlineNotice";
import { PrimaryButton } from "@/components/PrimaryButton";
import { Screen } from "@/components/Screen";
import { SecondaryButton } from "@/components/SecondaryButton";
import { useConfirmedSignOut } from "@/hooks/useConfirmedSignOut";
import { useDocumentUpload } from "@/hooks/useDocumentUpload";
import { useThemeColors } from "@/hooks/useTheme";
import * as api from "@/lib/api";
import {
  applyScreenFor,
  currentDocument,
  DOCUMENT_TITLES,
  okCards,
  reuploadTitle,
  sentAtLabel,
  showsWelcomePerk,
  submitIdempotencyKey,
} from "@/lib/riderOnboarding";
import { useRiderApply, type AskedDocument } from "@/store/riderApply";
import { useSession } from "@/store/session";

/** How often a waiting rider's screen asks again, besides every return to the app. */
const REFRESH_MS = 30_000;

function IconDisc({ tone }: { tone: "review" | "reupload" }) {
  const colors = useThemeColors();
  return tone === "review" ? (
    <View className="h-14 w-14 items-center justify-center rounded-pill bg-action-yellow">
      <Search size={28} color={colors.actionYellowOn} strokeWidth={2.5} />
    </View>
  ) : (
    <View className="h-14 w-14 items-center justify-center rounded-pill bg-warning-tint">
      <TriangleAlert size={28} color={colors.warning} strokeWidth={2.25} />
    </View>
  );
}

function TimelineStep({ state, title, detail }: { state: "done" | "current" | "todo"; title: string; detail?: string }) {
  const colors = useThemeColors();
  return (
    <View className="flex-row items-center gap-3">
      {state === "done" ? (
        <View className="h-7 w-7 items-center justify-center rounded-pill bg-success">
          <Check size={16} color={colors.accentOn} strokeWidth={3} />
        </View>
      ) : state === "current" ? (
        <View className="h-7 w-7 items-center justify-center rounded-pill bg-accent">
          <View className="h-2.5 w-2.5 rounded-pill bg-action-yellow" />
        </View>
      ) : (
        <View className="h-7 w-7 rounded-pill border-2 border-outline" />
      )}
      <View className="min-w-0 flex-1">
        <Text className={state === "todo" ? "text-body-lg font-bold text-text-muted" : "text-body-lg font-bold text-text-primary"}>
          {title}
        </Text>
        {detail ? <Text className="text-caption text-text-muted">{detail}</Text> : null}
      </View>
    </View>
  );
}

function ReuploadCard({ asked, replaced, thumbFileId, onRetake, busy, children }: {
  asked: AskedDocument;
  replaced: boolean;
  /** The new file once replaced, else the one Operations sent back. */
  thumbFileId: string | null;
  onRetake: () => void;
  busy: boolean;
  children?: ReactNode;
}) {
  const title = DOCUMENT_TITLES[asked.kind];
  return (
    <View className={replaced ? "gap-3 rounded-card border border-outline bg-surface p-3" : "gap-3 rounded-card border-2 border-warning bg-surface p-3"}>
      <View className="flex-row items-center gap-3">
        <View className="h-10 w-14 items-center justify-center overflow-hidden rounded-field bg-surface-variant">
          {thumbFileId ? <StoredThumb key={thumbFileId} fileId={thumbFileId} label={title} /> : null}
        </View>
        <View className="min-w-0 flex-1">
          <Text className="text-body-lg font-bold text-text-primary">{title}</Text>
          <Text className={replaced ? "text-body font-bold text-success" : "text-body font-bold text-warning"}>
            {replaced ? "New photo added" : "Needs re-upload"}
          </Text>
        </View>
      </View>
      {replaced ? null : (
        <View className="gap-1 rounded-field bg-surface-variant p-3">
          <Text className="text-overline font-bold text-text-muted">FROM GRIDGO OPS</Text>
          <Text className="text-body text-text-primary">{`"${asked.reason}"`}</Text>
        </View>
      )}
      {replaced ? null : (
        <Pressable
          onPress={onRetake}
          disabled={busy}
          accessibilityRole="button"
          className="min-h-12 items-center justify-center rounded-field bg-accent px-4"
        >
          <Text className="text-body-lg font-bold text-accent-on">{busy ? "Sending…" : `Retake ${title} photo`}</Text>
        </Pressable>
      )}
      {children}
    </View>
  );
}

/**
 * Under review and Needs re-upload (issue report 3D146B7C).
 *
 * Under review: the three-step timeline — Sent, Ops review, Approved — and the
 * welcome perk while the API says it is on. Needs re-upload: Operations' own
 * words for each document sent back, a retake for only that one, the rest
 * marked OK, and Send again once every asked document is replaced.
 *
 * The screen asks again on every return to the app and every half minute;
 * an approval moves the whole app on through the gate (`useApplyGate`).
 */
export default function ApplicationStatus() {
  const router = useRouter();
  const user = useSession((s) => s.user);
  const refreshUser = useSession((s) => s.refreshUser);
  const application = useRiderApply((s) => s.application);
  const asked = useRiderApply((s) => s.asked);
  const perk = useRiderApply((s) => s.perk);
  const signOut = useConfirmedSignOut();
  const upload = useDocumentUpload({ keepSaved: true });
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sendKey, setSendKey] = useState(() => submitIdempotencyKey());

  const userId = user?.id;
  const refresh = useCallback(async () => {
    if (!userId) return;
    const next = await useRiderApply.getState().load(userId);
    // Approved, refused or suspended: the account itself has moved on.
    if (next && applyScreenFor(next) === null) void refreshUser();
  }, [userId, refreshUser]);

  useFocusEffect(
    useCallback(() => {
      void refresh();
      void useRiderApply.getState().loadPerk();
      const timer = setInterval(() => void refresh(), REFRESH_MS);
      const sub = AppState.addEventListener("change", (state) => {
        if (state === "active") void refresh();
      });
      return () => {
        clearInterval(timer);
        sub.remove();
      };
    }, [refresh]),
  );

  const screen = applyScreenFor(application);
  // Still filling in documents: that is a different screen.
  useEffect(() => {
    if (screen === "documents") router.replace("/apply/documents");
  }, [screen, router]);

  const documents = application?.documents ?? [];
  const reupload = screen === "needs_reupload";
  const askedKinds = asked.map((item) => item.kind);
  const outstanding = asked.filter((item) => !currentDocument(documents, item.kind));
  const allReplaced = reupload && asked.length > 0 && outstanding.length === 0;

  async function sendAgain() {
    const approvalCase = application?.approvalCase;
    const verification = application?.riderVerification;
    if (!approvalCase || !verification || sending || !allReplaced) return;
    setSending(true);
    setError(null);
    try {
      // The rider agreed to this same wording when they first sent.
      await api.submitRiderApplication(approvalCase.version, verification.consentVersion, sendKey);
      await refresh();
    } catch (caught) {
      setSendKey(submitIdempotencyKey());
      void refresh();
      setError(api.apiErrorMessage(caught, "Not sent. Check your connection and try again."));
    } finally {
      setSending(false);
    }
  }

  return (
    <Screen>
      <View className="flex-1">
        <ScrollView className="flex-1" contentContainerClassName="gg-page gap-4 pb-3 pt-4">
          <View className="gap-3">
            <IconDisc tone={reupload ? "reupload" : "review"} />
            <Text className="text-h1 text-text-primary" accessibilityRole="header">
              {reupload ? reuploadTitle(Math.max(asked.length, 1)) : "We're checking your documents"}
            </Text>
            <Text className="text-body-lg text-text-secondary">
              {reupload
                ? "Fix it and we'll check again. Everything else is fine."
                : "Ops usually finishes within 1 business day. We'll send a notification when you're approved."}
            </Text>
          </View>

          {reupload ? (
            <View className="gap-3">
              {asked.map((item) => (
                <ReuploadCard
                  key={item.kind}
                  asked={item}
                  replaced={currentDocument(documents, item.kind) !== null}
                  thumbFileId={
                    currentDocument(documents, item.kind)?.fileId
                    ?? documents.find((document) => document.kind === item.kind)?.fileId
                    ?? null
                  }
                  busy={upload.sending === item.kind}
                  onRetake={() => upload.open(item.kind)}
                >
                  {upload.choosing === item.kind ? (
                    <SourceChoice
                      prompt={DOCUMENT_TITLES[item.kind]}
                      cameraAvailable={upload.cameraAvailable}
                      onCamera={() => void upload.pick("camera")}
                      onFile={() => void upload.pick("file")}
                      onCancel={upload.cancel}
                    />
                  ) : null}
                </ReuploadCard>
              ))}
              {okCards(documents, askedKinds).length > 0 ? (
                <View className="rounded-card border border-outline bg-surface px-4 py-1">
                  {okCards(documents, askedKinds).map((card, index) => (
                    <View key={card.id}>
                      {index > 0 ? <View className="gg-divider" /> : null}
                      <View className="flex-row items-center justify-between py-2.5">
                        <Text className="text-body text-text-primary">{card.title}</Text>
                        <Text className="text-body font-bold text-success">OK</Text>
                      </View>
                    </View>
                  ))}
                </View>
              ) : null}
            </View>
          ) : (
            <>
              <View className="gap-5 rounded-card border border-outline bg-surface p-4">
                <TimelineStep
                  state="done"
                  title="Sent"
                  detail={application?.approvalCase?.submittedAt ? sentAtLabel(application.approvalCase.submittedAt) : undefined}
                />
                <TimelineStep state="current" title="Ops review" detail="License, OR/CR, motorcycle, resume" />
                <TimelineStep state="todo" title="Approved, ready for jobs" />
              </View>
              {showsWelcomePerk(perk) ? (
                <PerkCard body="7 days commission-free. Your 7 days start on your first delivery, so you don't lose days while waiting." />
              ) : null}
            </>
          )}
        </ScrollView>

        <View className="gg-page gap-3 pb-4 pt-2">
          {upload.error ?? error ? (
            <InlineNotice tone="error" icon="circle-x" title="Not sent" body={(upload.error ?? error) as string} />
          ) : null}
          {reupload ? (
            <PrimaryButton
              label={sending ? "Sending…" : "Send again"}
              onPress={() => void sendAgain()}
              disabled={!allReplaced || sending}
              size="large"
            />
          ) : (
            <SecondaryButton label="Message GRIDGO Ops" onPress={() => router.push("/chat")} size="large" />
          )}
          <Pressable
            onPress={() => void signOut()}
            accessibilityRole="button"
            className="min-h-11 items-center justify-center"
          >
            <Text className="text-button text-text-secondary">Sign out</Text>
          </Pressable>
        </View>
      </View>
    </Screen>
  );
}
