import { fireEvent, render, screen } from "@testing-library/react-native";

import AcceptInvitationScreen from "@/app/(auth)/accept-invitation";

const mockTicket = jest.fn(async () => ({ error: null }));
const mockPassword = jest.fn();

jest.mock("expo-router", () => ({
  Redirect: () => null,
  useLocalSearchParams: () => ({ __clerk_ticket: "ticket_123" }),
}));

jest.mock("@clerk/expo", () => ({
  useSignUp: () => ({
    fetchStatus: "idle",
    signUp: {
      status: "missing_requirements",
      ticket: mockTicket,
      password: mockPassword,
      finalize: jest.fn(async () => ({ error: null })),
    },
  }),
}));

/** Same rule, same words as apply (gridgo-supplier#215). */
describe("accept invitation password", () => {
  it("states Clerk's minimum and does not send a shorter password", async () => {
    const view = await render(<AcceptInvitationScreen />);

    expect(screen.getByText("At least 8 characters, 1 capital, 1 symbol")).toBeTruthy();

    await fireEvent.changeText(screen.getByLabelText("Password"), "Short!7");
    await fireEvent.changeText(screen.getByLabelText("Confirm password"), "Short!7");
    await fireEvent.press(screen.getByRole("button", { name: "Activate rider account" }));

    expect(await screen.findByText("Use at least 8 characters.")).toBeTruthy();
    expect(screen.queryByText("Invitation not accepted")).toBeNull();
    expect(mockTicket).not.toHaveBeenCalled();
    expect(mockPassword).not.toHaveBeenCalled();
    await view.unmount();
  });

  it("shows a leak inline and clears it on a retry with an unrelated error", async () => {
    const refusal = "This password was leaked.";
    mockPassword.mockResolvedValueOnce({ error: { errors: [
      { message: "Another problem." },
      { code: "form_password_pwned", longMessage: refusal },
    ] } }).mockRejectedValueOnce(new Error("Password reset is incomplete."));
    await render(<AcceptInvitationScreen />);
    await fireEvent.changeText(screen.getByLabelText("Password"), "Abcdefg!");
    await fireEvent.changeText(screen.getByLabelText("Confirm password"), "Abcdefg!");
    await fireEvent.press(screen.getByText("Activate rider account"));
    expect(await screen.findByText(refusal)).toBeTruthy();
    expect(screen.queryByText("Invitation not accepted")).toBeNull();

    await fireEvent.press(screen.getByText("Activate rider account"));
    expect(await screen.findByText("Invitation not accepted")).toBeTruthy();
    expect(screen.queryByText(refusal)).toBeNull();
  });
});
