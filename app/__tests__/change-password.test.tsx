import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";

import ChangePasswordScreen from "@/app/change-password";

const mockBack = jest.fn();

jest.mock("expo-router", () => ({
  router: { push: jest.fn(), back: (...args: unknown[]) => mockBack(...args) },
}));

jest.mock("expo-image-picker", () => {
  throw new Error("Cannot find native module 'ExponentImagePicker'");
});

const mockUpdatePassword = jest.fn(async () => undefined);

const mockClerkUser = {
  passwordEnabled: true,
  updatePassword: mockUpdatePassword,
};

jest.mock("@clerk/expo", () => ({
  useUser: () => ({ user: mockClerkUser, isLoaded: true }),
}));

/** Fill a labelled box and let the value land before the next is typed. */
async function type(label: string, value: string) {
  await fireEvent.changeText(screen.getByLabelText(label), value);
  await waitFor(() => expect(screen.getByLabelText(label).props.value).toBe(value));
}

/**
 * Setting a new password on the sign-in.
 *
 * Clerk's own user resource does this — `user.updatePassword` — so the rider
 * stays signed in. The assertion that matters most is `signOutOfOtherSessions`.
 *
 * Validation-only tests come first. The submit drives async state, and this
 * stack can empty later renders in the same file once that has happened.
 */
describe("changing the sign-in password", () => {
  beforeEach(() => {
    mockBack.mockClear();
    mockUpdatePassword.mockClear();
  });

  it("names the needed validation under the field that still fails it", async () => {
    const view = await render(<ChangePasswordScreen />);

    expect(screen.getByText("Change your password")).toBeTruthy();
    expect(screen.getByText("At least 8 characters, 1 capital, 1 symbol")).toBeTruthy();
    expect(screen.getByLabelText("Show current password")).toBeTruthy();
    expect(screen.getByLabelText("Show new password")).toBeTruthy();
    expect(screen.getByLabelText("Show confirm new password")).toBeTruthy();

    await type("New password", "short");
    expect(screen.getByText("Use at least 8 characters.")).toBeTruthy();

    await fireEvent.press(screen.getByText("Change password"));

    expect(await screen.findByText("Enter the password you sign in with now.")).toBeTruthy();
    expect(screen.getByText("Use at least 8 characters.")).toBeTruthy();
    expect(mockUpdatePassword).not.toHaveBeenCalled();
    await view.unmount();
  });

  it("shows Clerk's refusal under the new password until the rider edits it", async () => {
    const message = "This password has appeared in a breach.";
    mockUpdatePassword.mockRejectedValueOnce({
      errors: [{ message: "Check the form." }, { code: "form_password_pwned", message }],
    });
    await render(<ChangePasswordScreen />);
    await type("Current password", "legacy");
    await type("New password", "Abcdefg!");
    await type("Confirm new password", "Abcdefg!");
    await fireEvent.press(screen.getByText("Change password"));
    expect(await screen.findByText(message)).toBeTruthy();
    expect(screen.queryByText("Not changed")).toBeNull();
    await type("New password", "Abcdefg#");
    expect(screen.queryByText(message)).toBeNull();
  });

  it("sends both passwords to Clerk and signs every other session out", async () => {
    const view = await render(<ChangePasswordScreen />);

    expect(
      screen.getByText(/signs you out everywhere else you are signed in/i),
    ).toBeTruthy();

    await type("Current password", "old-rider-password-1");
    await type("New password", "New-rider-password-2");
    await type("Confirm new password", "New-rider-password-2");

    await fireEvent.press(screen.getByText("Change password"));

    await waitFor(() =>
      expect(mockUpdatePassword).toHaveBeenCalledWith({
        currentPassword: "old-rider-password-1",
        newPassword: "New-rider-password-2",
        signOutOfOtherSessions: true,
      }),
    );

    await waitFor(() => expect(screen.getByText("Password changed")).toBeTruthy());
    expect(mockBack).not.toHaveBeenCalled();
    await view.unmount();
  });
});
