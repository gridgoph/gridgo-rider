import { useAuth, useClerk, useSignUp } from "@clerk/expo";
import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";

import { StepField, StepFrame } from "@/components/apply/StepFrame";
import { CodeField } from "@/components/CodeField";
import { InlineNotice } from "@/components/InlineNotice";
import { SignupConsentFields } from "@/components/legal/SignupConsentFields";
import { TextField } from "@/components/TextField";
import * as api from "@/lib/api";
import { enrollProfile, vehicleProblems, API_VEHICLE_TYPE, type ApplicantMode } from "@/lib/applySteps";
import {
  awaitClerkSessionToken,
  clerkErrorMessage,
  clerkPasswordError,
  isAlreadySignedInError,
  splitPersonName,
} from "@/lib/clerkAuth";
import { continuationAfterSignUp } from "@/lib/clerkSignUp";
import {
  EMPTY_SIGNUP_CONSENT,
  enrollmentConsentBody,
  signupConsentProblem,
  signupDocuments,
  type SignupConsent,
} from "@/lib/legal";
import { legalContext } from "@/lib/legalContext";
import { formatLicenseExpiry, parseLicenseExpiry } from "@/lib/riderOnboarding";
import { loadRiderDetails, saveRiderDetails } from "@/lib/riderProfile";
import { enrollmentIdempotencyKey } from "@/lib/signup";
import { useLegalLibrary } from "@/store/legalLibrary";
import { useRiderApply, type VehicleChoice } from "@/store/riderApply";
import { useSession } from "@/store/session";

/** Clerk's emailed verification codes are six digits. */
const CODE_LENGTH = 6;
/** Long enough that the first code has time to arrive before another is asked for. */
const RESEND_COOLDOWN_SECONDS = 30;

const VEHICLES: readonly { id: VehicleChoice; label: string }[] = [
  { id: "motorcycle", label: "Motorcycle" },
  { id: "scooter", label: "Scooter" },
];

/**
 * Step 2 of 4 · Your motorcycle (issue report 3D146B7C).
 *
 * For a new rider this is where the account is made: Clerk creates the sign-in
 * from step 1's email and password, may email a code, and then
 * `POST /auth/clerk/enroll/rider` files the profile. Documents need an account
 * to upload against, which is why this happens before step 3 rather than at
 * the end. The terms the account is opened under are agreed here, beside the
 * button that opens it.
 *
 * The licence expiry is not part of the profile: the API keeps it on the
 * licence photo, so it travels with that upload on the next step.
 */
export default function MotorcycleStep() {
  const router = useRouter();
  const user = useSession((s) => s.user);
  const enrollRider = useSession((s) => s.enrollRider);
  const storeError = useSession((s) => s.error);
  const clearError = useSession((s) => s.clearError);
  const { signUp } = useSignUp();
  const { isSignedIn, getToken } = useAuth();
  const { setActive } = useClerk();
  const draft = useRiderApply((s) => s.draft);
  const password = useRiderApply((s) => s.password);
  const patchDraft = useRiderApply((s) => s.patchDraft);
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [code, setCode] = useState("");
  const [resendIn, setResendIn] = useState(0);
  const [enrollKey] = useState(() => enrollmentIdempotencyKey());
  const [consent, setConsent] = useState<SignupConsent>(EMPTY_SIGNUP_CONSENT);
  const [agreedTo, setAgreedTo] = useState<string | null>(null);
  // The agreement opens as a panel above the button once the fields are right,
  // so the step itself fits one screen.
  const [agreeing, setAgreeing] = useState(false);
  const libraryDocuments = useLegalLibrary((s) => s.documents);
  const libraryStatus = useLegalLibrary((s) => s.status);

  const mode: ApplicantMode = user ? "enrolled" : isSignedIn ? "identity" : "new";
  const problems = vehicleProblems(draft);
  const shown = checked ? problems : {};

  const consentDocuments = signupDocuments(libraryDocuments);
  const consentSignature = consentDocuments?.map((doc) => doc.id).join("|") ?? "";
  const shownConsent: SignupConsent = { ...consent, agreed: consent.agreed && agreedTo === consentSignature };
  const consentProblem = mode === "enrolled"
    ? null
    : signupConsentProblem(shownConsent, libraryStatus === "unsupported" || consentDocuments != null);

  useEffect(() => {
    if (mode !== "enrolled") void useLegalLibrary.getState().load({ force: true });
  }, [mode]);

  // A rider who applied already: start from what GRIDGO holds.
  useEffect(() => {
    if (mode !== "enrolled" || !user) return;
    void loadRiderDetails().then((outcome) => {
      if (outcome.status !== "ok") return;
      const current = useRiderApply.getState().draft;
      patchDraft({
        plateNumber: current.plateNumber || outcome.value.plateNumber,
        licenseNumber: current.licenseNumber || outcome.value.licenseNumber || "",
      });
    });
    const front = useRiderApply.getState().application?.documents.find((d) => d.kind === "drivers_license");
    if (front?.expiresOn && !useRiderApply.getState().draft.licenseExpiry) {
      patchDraft({ licenseExpiry: formatLicenseExpiry(front.expiresOn) });
    }
  }, [mode, user, patchDraft]);

  useEffect(() => {
    if (resendIn <= 0) return;
    const timer = setTimeout(() => setResendIn((left) => left - 1), 1000);
    return () => clearTimeout(timer);
  }, [resendIn]);

  async function continueSignUp(allowEmailCode = true): Promise<"ready" | "email_code" | "blocked"> {
    if (!signUp) return "blocked";
    const step = continuationAfterSignUp({
      status: signUp.status,
      unverifiedFields: signUp.unverifiedFields,
      missingFields: signUp.missingFields,
      existingSession: signUp.existingSession,
    });
    if (step.kind === "existing_session") {
      try {
        await setActive({ session: step.sessionId });
      } catch {
        // Already the active session — the token wait is the real test.
      }
      return "ready";
    }
    if (step.kind === "complete") {
      const finalized = await signUp.finalize();
      if (finalized.error && !isAlreadySignedInError(finalized.error)) throw finalized.error;
      return "ready";
    }
    if (step.kind === "email_code") {
      if (!allowEmailCode) throw new Error("Your email is verified, but the account still needs attention.");
      const sent = await signUp.verifications.sendEmailCode();
      if (sent.error) throw sent.error;
      setVerifying(true);
      setResendIn(RESEND_COOLDOWN_SECONDS);
      return "email_code";
    }
    setError(step.message);
    return "blocked";
  }

  async function ensureClerkSession(): Promise<"ready" | "email_code" | "blocked"> {
    if (isSignedIn) return "ready";
    if (!signUp) {
      setError("GRIDGO could not start your application. Try again in a moment.");
      return "blocked";
    }
    const result = await signUp.password({
      emailAddress: draft.email.trim().toLowerCase(),
      password,
      ...splitPersonName(draft.name),
    });
    if (result.error) {
      if (isAlreadySignedInError(result.error)) return "ready";
      throw result.error;
    }
    return continueSignUp();
  }

  /** File the application, then go to the documents. */
  async function enroll(): Promise<void> {
    api.setTokenProvider(getToken);
    const token = await awaitClerkSessionToken(getToken);
    if (!token) {
      setError("GRIDGO could not confirm your sign-in. Wait a moment and try again.");
      return;
    }
    const legalConsent = consentDocuments
      ? enrollmentConsentBody(consentDocuments.map((doc) => doc.id), shownConsent, await legalContext())
      : undefined;
    const filed = await enrollRider({ profile: enrollProfile(draft), legalConsent }, enrollKey);
    if (!filed) {
      void useLegalLibrary.getState().load({ force: true });
      return;
    }
    const enrolled = useSession.getState().user;
    if (enrolled) await useRiderApply.getState().load(enrolled.id);
    useRiderApply.getState().setPassword("");
    router.replace("/apply/documents");
  }

  async function saveEnrolled(): Promise<void> {
    const loaded = await loadRiderDetails();
    if (loaded.status !== "ok") {
      setError(loaded.status === "failed" ? loaded.message : "GRIDGO could not open your details. Try again.");
      return;
    }
    const patch: api.RiderSelfProfilePatch = {};
    if (loaded.value.vehicleType !== API_VEHICLE_TYPE) patch.vehicleType = API_VEHICLE_TYPE;
    if (draft.plateNumber.trim() !== loaded.value.plateNumber) patch.plateNumber = draft.plateNumber.trim();
    if (draft.licenseNumber.trim() !== (loaded.value.licenseNumber ?? "")) {
      patch.licenseNumber = draft.licenseNumber.trim();
    }
    if (Object.keys(patch).length > 0) {
      const saved = await saveRiderDetails(loaded.value.version, patch);
      if (saved.status !== "ok") {
        setError(saved.status === "failed" ? saved.message : "Your details changed on another phone. Try again.");
        return;
      }
    }
    router.replace("/apply/documents");
  }

  async function next() {
    setChecked(true);
    setError(null);
    clearError();
    if (busy) return;
    if (Object.keys(problems).length > 0) return;
    if (mode !== "enrolled" && !agreeing) {
      setAgreeing(true);
      return;
    }
    if (consentProblem) {
      setError(consentProblem);
      return;
    }
    // Saved in the form the screens print it.
    const iso = parseLicenseExpiry(draft.licenseExpiry);
    if (iso) patchDraft({ licenseExpiry: formatLicenseExpiry(iso) });
    setBusy(true);
    try {
      if (mode === "enrolled") {
        await saveEnrolled();
        return;
      }
      const clerk = await ensureClerkSession();
      if (clerk !== "ready") return;
      await enroll();
    } catch (caught) {
      // Clerk checks the password here, but the field lives on About you.
      const passwordError = mode === "new" && clerkPasswordError(caught);
      if (passwordError) {
        useRiderApply.setState({ passwordError });
        router.dismissTo("/apply/about");
        return;
      }
      if (isAlreadySignedInError(caught)) {
        try {
          await enroll();
          return;
        } catch (retry) {
          setError(clerkErrorMessage(retry, "GRIDGO could not send your application. Try again."));
          return;
        }
      }
      setError(clerkErrorMessage(caught, "GRIDGO could not open your account. Check your details and try again."));
    } finally {
      setBusy(false);
    }
  }

  async function verifyEmail() {
    const typed = code.replace(/\D/g, "");
    if (!signUp || typed.length < CODE_LENGTH || busy) return;
    setError(null);
    clearError();
    setBusy(true);
    try {
      const result = await signUp.verifications.verifyEmailCode({ code: typed });
      if (result.error) throw result.error;
      const step = await continueSignUp(false);
      if (step !== "ready") return;
      await enroll();
    } catch (caught) {
      setCode("");
      setError(clerkErrorMessage(caught, "That code did not match. Check the six digits, or send another."));
    } finally {
      setBusy(false);
    }
  }

  async function resendCode() {
    if (!signUp || busy || resendIn > 0) return;
    setError(null);
    setCode("");
    setBusy(true);
    try {
      const sent = await signUp.verifications.sendEmailCode();
      if (sent.error) throw sent.error;
      setResendIn(RESEND_COOLDOWN_SECONDS);
    } catch (caught) {
      setError(clerkErrorMessage(caught, "GRIDGO could not send another code. Try again."));
    } finally {
      setBusy(false);
    }
  }

  function back() {
    if (verifying) {
      setVerifying(false);
      setCode("");
      setError(null);
      return;
    }
    if (router.canGoBack()) router.back();
    else router.replace("/apply/about");
  }

  const shownError = error ?? storeError;
  const errorNotice = shownError ? (
    <InlineNotice tone="error" icon="circle-x" title="Not sent" body={shownError} />
  ) : null;

  if (verifying) {
    return (
      <StepFrame
        step={2}
        duration="1 MIN"
        title="Check your email"
        lede={`GRIDGO sent a ${CODE_LENGTH}-digit code to ${draft.email.trim()}. Enter it to open your account.`}
        onBack={back}
        actionLabel={busy ? "Opening your account…" : "Next"}
        onAction={() => void verifyEmail()}
        actionDisabled={busy || code.length < CODE_LENGTH}
        footerExtra={errorNotice}
      >
        <CodeField
          value={code}
          onChangeText={(next) => {
            setCode(next);
            setError(null);
          }}
          length={CODE_LENGTH}
          invalid={Boolean(error)}
          onComplete={() => void verifyEmail()}
          autoFocus
          accessibilityLabel="Emailed code"
          accessibilityHint={`Enter the ${CODE_LENGTH} digits GRIDGO emailed you`}
          testID="signup-code"
        />
        <Pressable
          onPress={() => void resendCode()}
          disabled={busy || resendIn > 0}
          accessibilityRole="button"
          className="min-h-11 items-center justify-center"
        >
          <Text className={resendIn > 0 ? "text-button text-text-muted" : "text-button text-text-primary"}>
            {resendIn > 0 ? `Send another code in ${resendIn}s` : "Send another code"}
          </Text>
        </Pressable>
      </StepFrame>
    );
  }

  return (
    <StepFrame
      step={2}
      duration="1 MIN"
      title="Your motorcycle"
      lede="Imong motor. The vehicle and licence you ride with."
      onBack={back}
      actionLabel={busy ? "Opening your account…" : agreeing ? "Agree and continue" : "Next"}
      onAction={() => void next()}
      actionDisabled={busy}
      footerExtra={
        <>
          {agreeing ? (
            <View className="rounded-card border border-outline bg-surface">
              <ScrollView style={{ maxHeight: 360 }} contentContainerClassName="gap-2 p-4">
                <SignupConsentFields
                  consent={shownConsent}
                  onChange={(nextConsent) => {
                    setConsent(nextConsent);
                    setAgreedTo(nextConsent.agreed ? consentSignature : null);
                    setError(null);
                  }}
                  documents={consentDocuments}
                  status={libraryStatus}
                  onRetry={() => void useLegalLibrary.getState().load({ force: true })}
                  disabled={busy}
                />
                <Pressable
                  onPress={() => { setAgreeing(false); setError(null); }}
                  disabled={busy}
                  accessibilityRole="button"
                  className="min-h-11 items-center justify-center"
                >
                  <Text className="text-button text-text-secondary">Not yet</Text>
                </Pressable>
              </ScrollView>
            </View>
          ) : null}
          {errorNotice}
        </>
      }
    >
      <View className="gap-2">
        <Text className="text-body font-bold text-text-primary">Vehicle</Text>
        <View className="flex-row gap-3" accessibilityRole="radiogroup">
          {VEHICLES.map((vehicle) => {
            const selected = draft.vehicle === vehicle.id;
            return (
              <Pressable
                key={vehicle.id}
                onPress={() => patchDraft({ vehicle: vehicle.id })}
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
                  {vehicle.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      <StepField
        label="Plate number"
        hint="The plate on the motorcycle you ride for GRIDGO."
        error={shown.plateNumber}
      >
        <TextField
          value={draft.plateNumber}
          onChange={(plateNumber) => patchDraft({ plateNumber })}
          placeholder="123 ABC"
          accessibilityLabel="Plate number"
        />
      </StepField>

      <StepField label="Driver's license number" error={shown.licenseNumber}>
        <TextField
          value={draft.licenseNumber}
          onChange={(licenseNumber) => patchDraft({ licenseNumber })}
          placeholder="K01-23-456789"
          accessibilityLabel="Driver's license number"
        />
      </StepField>

      <StepField label="License expiry" error={shown.licenseExpiry}>
        <TextField
          value={draft.licenseExpiry}
          onChange={(licenseExpiry) => patchDraft({ licenseExpiry })}
          autoCapitalize="words"
          placeholder="Mar 14, 2030"
          accessibilityLabel="License expiry"
        />
      </StepField>

      {/* Clerk's bot check mounts here on web. */}
      <View nativeID="clerk-captcha" />
    </StepFrame>
  );
}
