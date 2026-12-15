import { useSignIn } from "@clerk/expo";
import { Redirect } from "expo-router";
import { useRef, useState } from "react";
import { Text, TextInput, View } from "react-native";

import { FormScroll } from "@/components/FormScroll";
import { InlineNotice } from "@/components/InlineNotice";
import { PasswordField } from "@/components/PasswordField";
import { PasswordRule } from "@/components/PasswordRule";
import { PrimaryButton } from "@/components/PrimaryButton";
import { Screen } from "@/components/Screen";
import { fieldInputStyle } from "@/constants/theme";
import { useThemeColors } from "@/hooks/useTheme";
import { clerkErrorMessage, clerkPasswordError } from "@/lib/clerkAuth";
import { newPasswordProblem } from "@/lib/signup";
import { useSession } from "@/store/session";

type Step = "email" | "code" | "password";

export default function ResetPasswordScreen() {
  const { fetchStatus, signIn } = useSignIn();
  const colors = useThemeColors();
  const user = useSession((state) => state.user);
  const [step, setStep] = useState<Step>("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The shortfall is said once the rider has left the field or pressed the
  // button, not on every keystroke while they are still typing.
  const [checkedPassword, setCheckedPassword] = useState(false);
  const confirmationField = useRef<TextInput>(null);

  function clearErrors() {
    setPasswordError(null);
    setError(null);
  }

  if (user) return <Redirect href="/(tabs)/map" />;

  async function sendCode() {
    if (fetchStatus === "fetching" || !email.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const created = await signIn.create({ identifier: email.trim() });
      if (created.error) throw created.error;
      const sent = await signIn.resetPasswordEmailCode.sendCode();
      if (sent.error) throw sent.error;
      setStep("code");
    } catch (caught) {
      setError(clerkErrorMessage(caught, "We could not send a recovery code. Try again."));
    } finally {
      setBusy(false);
    }
  }

  async function verifyCode() {
    if (fetchStatus === "fetching" || !code.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const verified = await signIn.resetPasswordEmailCode.verifyCode({ code: code.trim() });
      if (verified.error) throw verified.error;
      setStep("password");
    } catch (caught) {
      setError(clerkErrorMessage(caught, "That recovery code is not valid. Try again."));
    } finally {
      setBusy(false);
    }
  }

  async function savePassword() {
    if (fetchStatus === "fetching" || busy) return;
    clearErrors();
    setCheckedPassword(true);
    if (newPasswordProblem(password)) return;
    if (password !== confirmation) {
      setError("The passwords do not match.");
      return;
    }
    setBusy(true);
    try {
      const submitted = await signIn.resetPasswordEmailCode.submitPassword({ password });
      if (submitted.error) throw submitted.error;
      if (signIn.status !== "complete") throw new Error("Password reset is incomplete.");
      const completed = await signIn.finalize();
      if (completed.error) throw completed.error;
    } catch (caught) {
      const refusal = clerkPasswordError(caught);
      if (refusal) setPasswordError(refusal);
      else setError(clerkErrorMessage(caught, "Your password was not changed. Try again."));
      setBusy(false);
    }
  }

  const title = step === "email" ? "Recover password." : step === "code" ? "Check your email." : "Choose a new password.";
  const body =
    step === "email"
      ? "We’ll send a one-time code to your GRIDGO account email."
      : step === "code"
        ? `Enter the code sent to ${email.trim()}.`
        : "Use a password you do not use for another account.";

  return (
    <Screen edges={["bottom"]}>
      <FormScroll contentClassName="gg-page grow gap-8 py-6">
        <View className="gap-2">
          <Text className="text-h1 text-text-primary">{title}</Text>
          <Text className="text-body-lg text-text-secondary">{body}</Text>
        </View>

        <View className="gap-4">
          {step === "email" ? (
            <View className="gap-2">
              <Text className="text-overline text-text-muted">EMAIL</Text>
              <TextInput
                className="gg-field"
                style={fieldInputStyle}
                autoCapitalize="none"
                autoComplete="email"
                keyboardType="email-address"
                value={email}
                onChangeText={setEmail}
                placeholder="you@example.com"
                placeholderTextColor={colors.textMuted}
                accessibilityLabel="Email"
                returnKeyType="send"
                onSubmitEditing={() => void sendCode()}
              />
            </View>
          ) : step === "code" ? (
            <View className="gap-2">
              <Text className="text-overline text-text-muted">RECOVERY CODE</Text>
              <TextInput
                className="gg-field"
                style={fieldInputStyle}
                autoComplete="one-time-code"
                keyboardType="number-pad"
                value={code}
                onChangeText={setCode}
                placeholder="Enter the code"
                placeholderTextColor={colors.textMuted}
                accessibilityLabel="Recovery code"
                returnKeyType="done"
                onSubmitEditing={() => void verifyCode()}
              />
            </View>
          ) : (
            <>
              <View className="gap-2">
                <Text className="text-overline text-text-muted">NEW PASSWORD</Text>
                <PasswordField
                  value={password}
                  onChangeText={(value) => {
                    clearErrors();
                    setPassword(value);
                  }}
                  editable={!busy}
                  autoComplete="new-password"
                  placeholder="Choose a new password"
                  accessibilityLabel="New password"
                  returnKeyType="next"
                  onBlur={() => setCheckedPassword((checked) => checked || password.length > 0)}
                  onSubmitEditing={() => confirmationField.current?.focus()}
                />
                <PasswordRule
                  problem={passwordError ?? (checkedPassword ? newPasswordProblem(password) : null)}
                />
              </View>
              <View className="gap-2">
                <Text className="text-overline text-text-muted">CONFIRM PASSWORD</Text>
                <PasswordField
                  ref={confirmationField}
                  value={confirmation}
                  onChangeText={(value) => {
                    clearErrors();
                    setConfirmation(value);
                  }}
                  editable={!busy}
                  autoComplete="new-password"
                  placeholder="Repeat your password"
                  accessibilityLabel="Confirm password"
                  returnKeyType="go"
                  testID="reset-confirmation-visibility"
                  onSubmitEditing={() => void savePassword()}
                />
              </View>
            </>
          )}

          {error ? (
            <InlineNotice tone="error" icon="circle-x" title="Try again" body={error} />
          ) : null}

          <PrimaryButton
            label={
              busy
                ? "Working…"
                : step === "email"
                  ? "Send recovery code"
                  : step === "code"
                    ? "Verify code"
                    : "Save new password"
            }
            onPress={() =>
              void (step === "email" ? sendCode() : step === "code" ? verifyCode() : savePassword())
            }
            disabled={busy || fetchStatus === "fetching"}
            size="large"
          />
        </View>
      </FormScroll>
    </Screen>
  );
}
