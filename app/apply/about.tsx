import { useAuth, useClerk, useUser } from "@clerk/expo";
import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { Text, View } from "react-native";

import { StepField, StepFrame } from "@/components/apply/StepFrame";
import { InlineNotice } from "@/components/InlineNotice";
import { PasswordField } from "@/components/PasswordField";
import { TextField } from "@/components/TextField";
import { useConfirmedSignOut } from "@/hooks/useConfirmedSignOut";
import { aboutProblems, type ApplicantMode } from "@/lib/applySteps";
import { loadRiderDetails, saveRiderDetails } from "@/lib/riderProfile";
import { PASSWORD_RULE } from "@/lib/signup";
import { useRiderApply } from "@/store/riderApply";
import { useSession } from "@/store/session";

/**
 * Step 1 of 4 · About you (issue report 3D146B7C).
 *
 * Name, mobile, email and password — the email the same one the rider sent
 * GRIDGO's page for tester access, because that is the address the store lets
 * install the app. Nothing is sent from here: the account and the application
 * are made together at the end of the next step. A rider who has already
 * applied and stepped back here edits their name and mobile in place.
 */
export default function AboutYouStep() {
  const router = useRouter();
  const user = useSession((s) => s.user);
  const leaveApplication = useSession((s) => s.leaveApplication);
  const { isSignedIn } = useAuth();
  const { user: clerkUser } = useUser();
  const { signOut } = useClerk();
  const confirmedSignOut = useConfirmedSignOut();
  const draft = useRiderApply((s) => s.draft);
  const password = useRiderApply((s) => s.password);
  const passwordError = useRiderApply((s) => s.passwordError);
  const patchDraft = useRiderApply((s) => s.patchDraft);
  const setPassword = useRiderApply((s) => s.setPassword);
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const mode: ApplicantMode = user ? "enrolled" : isSignedIn ? "identity" : "new";
  const problems = aboutProblems(draft, password, mode);
  const shown = checked ? problems : {};
  const signedInEmail = clerkUser?.primaryEmailAddress?.emailAddress ?? user?.email ?? "";

  // A rider who applied already: start from what GRIDGO holds.
  useEffect(() => {
    if (mode !== "enrolled") return;
    void loadRiderDetails().then((outcome) => {
      if (outcome.status !== "ok") return;
      const current = useRiderApply.getState().draft;
      patchDraft({
        name: current.name || outcome.value.name || "",
        phone: current.phone || outcome.value.phone || "",
      });
    });
  }, [mode, patchDraft]);

  function back() {
    if (mode === "enrolled") {
      void confirmedSignOut();
      return;
    }
    if (mode === "identity") {
      leaveApplication();
      void signOut().catch(() => {});
    }
    if (router.canGoBack()) router.back();
    else router.replace("/(auth)/welcome");
  }

  async function next() {
    if (passwordError) useRiderApply.setState({ passwordError: null });
    setChecked(true);
    setError(null);
    if (Object.keys(problems).length > 0 || busy) return;
    if (mode !== "enrolled") {
      router.push("/apply/vehicle");
      return;
    }
    setBusy(true);
    try {
      const loaded = await loadRiderDetails();
      if (loaded.status !== "ok") {
        setError(loaded.status === "failed" ? loaded.message : "GRIDGO could not open your details. Try again.");
        return;
      }
      const patch: { name?: string; phone?: string } = {};
      if (draft.name.trim() !== (loaded.value.name ?? "")) patch.name = draft.name.trim();
      if (draft.phone.trim() !== (loaded.value.phone ?? "")) patch.phone = draft.phone.trim();
      if (Object.keys(patch).length > 0) {
        const saved = await saveRiderDetails(loaded.value.version, patch);
        if (saved.status !== "ok") {
          setError(saved.status === "failed" ? saved.message : "Your details changed on another phone. Try again.");
          return;
        }
      }
      router.push("/apply/vehicle");
    } finally {
      setBusy(false);
    }
  }

  return (
    <StepFrame
      step={1}
      duration="1 MIN"
      title="About you"
      lede="Bahin nimo. How GRIDGO and Ops reach you."
      onBack={back}
      actionLabel={busy ? "Saving…" : "Next"}
      onAction={() => void next()}
      actionDisabled={busy}
      footerExtra={error ? <InlineNotice tone="error" icon="circle-x" title="Not saved" body={error} /> : null}
    >
      {mode === "identity" ? (
        <Text className="text-body text-text-secondary">
          {signedInEmail
            ? `Signed in as ${signedInEmail}. Add your mobile number to apply.`
            : "You are signed in. Add your mobile number to apply."}
        </Text>
      ) : null}

      {mode !== "identity" ? (
        <StepField label="Full name" error={shown.name}>
          <TextField
            value={draft.name}
            onChange={(name) => patchDraft({ name })}
            kind="name"
            placeholder="Juan Dela Cruz"
            accessibilityLabel="Full name"
          />
        </StepField>
      ) : null}

      <StepField label="Mobile number" error={shown.phone}>
        <TextField
          value={draft.phone}
          onChange={(phone) => patchDraft({ phone })}
          kind="phone"
          placeholder="0917 123 4567"
          accessibilityLabel="Mobile number"
        />
      </StepField>

      {mode === "new" ? (
        <>
          <StepField
            label="Email"
            hint="Use the same Google Play email or Apple ID you sent our page."
            error={shown.email}
          >
            <TextField
              value={draft.email}
              onChange={(email) => patchDraft({ email })}
              kind="email"
              placeholder="you@gmail.com"
              accessibilityLabel="Email"
            />
          </StepField>
          <StepField label="Password" hint={PASSWORD_RULE} error={passwordError ?? shown.password}>
            <PasswordField
              value={password}
              onChangeText={setPassword}
              autoComplete="new-password"
              placeholder="Choose a password"
              accessibilityLabel="Password"
            />
          </StepField>
        </>
      ) : null}

      {mode === "enrolled" && signedInEmail ? (
        <StepField label="Email">
          <View className="gg-field justify-center px-4 opacity-60">
            <Text className="text-body text-text-primary">{signedInEmail}</Text>
          </View>
        </StepField>
      ) : null}
    </StepFrame>
  );
}
