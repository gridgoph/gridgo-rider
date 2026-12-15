import { useSignUp } from "@clerk/expo";
import { Redirect, useLocalSearchParams } from "expo-router";
import { useRef, useState } from "react";
import { Text, TextInput, View } from "react-native";

import { FormScroll } from "@/components/FormScroll";
import { GridgoLogo } from "@/components/GridgoLogo";
import { InlineNotice } from "@/components/InlineNotice";
import { PasswordField } from "@/components/PasswordField";
import { PasswordRule } from "@/components/PasswordRule";
import { PrimaryButton } from "@/components/PrimaryButton";
import { Screen } from "@/components/Screen";
import { clerkErrorMessage, clerkPasswordError } from "@/lib/clerkAuth";
import { newPasswordProblem } from "@/lib/signup";
import { useSession } from "@/store/session";

export default function AcceptInvitationScreen() {
  const params = useLocalSearchParams<{ __clerk_ticket?: string | string[] }>();
  const ticketParam = params.__clerk_ticket;
  const ticket = Array.isArray(ticketParam) ? ticketParam[0] : ticketParam;
  const { fetchStatus, signUp } = useSignUp();
  const user = useSession((state) => state.user);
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

  async function acceptInvitation() {
    if (fetchStatus === "fetching" || !ticket || busy) return;
    clearErrors();
    setCheckedPassword(true);
    if (newPasswordProblem(password)) return;
    if (password !== confirmation) {
      setError("The passwords do not match.");
      return;
    }

    setBusy(true);
    try {
      const ticketAttempt = await signUp.ticket({ ticket });
      if (ticketAttempt.error) throw ticketAttempt.error;

      if (signUp.status !== "complete") {
        const passwordAttempt = await signUp.password({ password });
        if (passwordAttempt.error) throw passwordAttempt.error;
      }

      if (signUp.status !== "complete") {
        throw new Error("Invitation needs another verification step.");
      }
      const completed = await signUp.finalize();
      if (completed.error) throw completed.error;
    } catch (caught) {
      const refusal = clerkPasswordError(caught);
      if (refusal) setPasswordError(refusal);
      else {
        setError(
          clerkErrorMessage(
            caught,
            "This invitation could not be accepted. Ask Operations to send a fresh invite.",
          ),
        );
      }
      setBusy(false);
    }
  }

  return (
    <Screen edges={["bottom"]}>
      <FormScroll contentClassName="gg-page grow gap-8 py-6">
        <View className="gap-6">
          <GridgoLogo role="rider" />
          <View className="gap-2">
            <Text className="text-h1 text-text-primary">Join the rider team.</Text>
            <Text className="text-body-lg text-text-secondary">
              Use the private link sent by GRIDGO Operations to activate your account.
            </Text>
          </View>
        </View>

        {!ticket ? (
          <InlineNotice
            tone="info"
            icon="info"
            title="Open your invitation link"
            body="This screen cannot create a rider account by itself. Return to the email from Operations and tap Accept invitation."
          />
        ) : (
          <View className="gap-4">
            <View className="gap-2">
              <Text className="text-overline text-text-muted">PASSWORD</Text>
              <PasswordField
                value={password}
                onChangeText={(value) => {
                  clearErrors();
                  setPassword(value);
                }}
                editable={!busy}
                autoComplete="new-password"
                placeholder="Choose a password"
                accessibilityLabel="Password"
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
                testID="confirmation-visibility"
                onSubmitEditing={() => void acceptInvitation()}
              />
            </View>

            {error ? (
              <InlineNotice
                tone="error"
                icon="circle-x"
                title="Invitation not accepted"
                body={error}
              />
            ) : null}

            <View nativeID="clerk-captcha" />
            <PrimaryButton
              label={busy ? "Activating…" : "Activate rider account"}
              onPress={() => void acceptInvitation()}
              disabled={busy || fetchStatus === "fetching"}
              size="large"
            />
          </View>
        )}
      </FormScroll>
    </Screen>
  );
}
