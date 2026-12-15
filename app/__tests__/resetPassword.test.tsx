import { fireEvent, render, screen } from "@testing-library/react-native";

import ResetPasswordScreen from "@/app/(auth)/reset-password";

const mockSubmit = jest.fn();

jest.mock("expo-router", () => ({ Redirect: () => null }));

jest.mock("@clerk/expo", () => ({
  useSignIn: () => ({
    fetchStatus: "idle",
    signIn: {
      create: async () => ({ error: null }),
      resetPasswordEmailCode: {
        sendCode: async () => ({ error: null }),
        verifyCode: async () => ({ error: null }),
        submitPassword: mockSubmit,
      },
    },
  }),
}));

it("checks a new recovery password locally and clears a Clerk refusal on edit", async () => {
  const refusal = "This password appeared in a data breach.";
  mockSubmit.mockResolvedValue({ error: { errors: [{ code: "form_password_pwned", message: refusal }] } });
  await render(<ResetPasswordScreen />);
  await fireEvent.changeText(screen.getByLabelText("Email"), "rider@example.test");
  await fireEvent.press(screen.getByText("Send recovery code"));
  await fireEvent.changeText(await screen.findByLabelText("Recovery code"), "123456");
  await fireEvent.press(screen.getByText("Verify code"));

  expect(await screen.findByText("At least 8 characters, 1 capital, 1 symbol")).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText("New password"), "Abcdefgh");
  await fireEvent.press(screen.getByText("Save new password"));
  expect(screen.getByText("Add a symbol, like ! or #.")).toBeTruthy();
  expect(mockSubmit).not.toHaveBeenCalled();

  await fireEvent.changeText(screen.getByLabelText("New password"), "Abcdefg!");
  await fireEvent.changeText(screen.getByLabelText("Confirm password"), "Abcdefg!");
  await fireEvent.press(screen.getByText("Save new password"));
  expect(await screen.findByText(refusal)).toBeTruthy();
  expect(screen.queryByText("Try again")).toBeNull();
  await fireEvent.changeText(screen.getByLabelText("New password"), "Abcdefg#");
  expect(screen.queryByText(refusal)).toBeNull();
});
