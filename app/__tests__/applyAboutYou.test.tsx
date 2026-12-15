import { fireEvent, render, screen } from "@testing-library/react-native";

import AboutYouStep from "@/app/apply/about";
import MotorcycleStep from "@/app/apply/vehicle";
import { useLegalLibrary } from "@/store/legalLibrary";
import { EMPTY_APPLY_DRAFT, useRiderApply } from "@/store/riderApply";

const mockPush = jest.fn();
const mockDismissTo = jest.fn();
const mockPassword = jest.fn();

jest.mock("expo-router", () => ({
  Redirect: () => null,
  useRouter: () => ({ replace: jest.fn(), push: mockPush, dismissTo: mockDismissTo, back: jest.fn(), canGoBack: () => true }),
}));

jest.mock("@clerk/expo", () => ({
  useSignUp: () => ({ signUp: { password: mockPassword } }),
  useAuth: () => ({ isSignedIn: false, getToken: jest.fn(async () => null) }),
  useUser: () => ({ user: null }),
  useClerk: () => ({ setActive: jest.fn(), signOut: jest.fn(async () => undefined) }),
}));

/**
 * Step 1 of 4 · About you (issue report 3D146B7C). Nothing is sent from this
 * step: it holds the rider until name, mobile, email and a password Clerk will
 * take are all there, then moves to Your motorcycle.
 */
describe("About you", () => {
  beforeEach(() => {
    mockPush.mockClear();
    useRiderApply.setState({ draft: EMPTY_APPLY_DRAFT, password: "", passwordError: null });
  });

  it("shows the step, its Bisaya line and the store email hint", async () => {
    const view = await render(<AboutYouStep />);
    expect(screen.getByText("STEP 1 OF 4 · 1 MIN")).toBeTruthy();
    expect(screen.getByText("About you")).toBeTruthy();
    expect(screen.getByText("Bahin nimo. How GRIDGO and Ops reach you.")).toBeTruthy();
    expect(screen.getByText("Use the same Google Play email or Apple ID you sent our page.")).toBeTruthy();
    expect(screen.getByText("At least 8 characters, 1 capital, 1 symbol")).toBeTruthy();
    await view.unmount();
  });

  it("holds a short password on the field and moves on once everything is there", async () => {
    const view = await render(<AboutYouStep />);
    await fireEvent.changeText(screen.getByLabelText("Full name"), "Juan Dela Cruz");
    await fireEvent.changeText(screen.getByLabelText("Mobile number"), "0917 123 4567");
    await fireEvent.changeText(screen.getByLabelText("Email"), "juan.rider@example.com");
    await fireEvent.changeText(screen.getByLabelText("Password"), "Short!7");
    await fireEvent.press(screen.getByText("Next"));

    expect(await screen.findByText("Use at least 8 characters.")).toBeTruthy();
    expect(mockPush).not.toHaveBeenCalled();

    await fireEvent.changeText(screen.getByLabelText("Password"), "Abcdefg!");
    await fireEvent.press(screen.getByText("Next"));
    expect(mockPush).toHaveBeenCalledWith("/apply/vehicle");
    // The password never reaches storage.
    expect(useRiderApply.getState().draft).not.toHaveProperty("password");
    await view.unmount();
  });

  it("names a mobile number that is not one", async () => {
    const view = await render(<AboutYouStep />);
    await fireEvent.changeText(screen.getByLabelText("Mobile number"), "12345");
    await fireEvent.press(screen.getByText("Next"));
    expect(await screen.findByText("Enter a mobile number like 0917 123 4567.")).toBeTruthy();
    expect(screen.getByText("Enter your full name.")).toBeTruthy();
    expect(mockPush).not.toHaveBeenCalled();
    await view.unmount();
  });

  it("returns a Clerk refusal from the motorcycle step to the password field", async () => {
    const refusal = "This password was found in a breach.";
    mockPassword.mockResolvedValue({ error: { errors: [
      { message: "Check your application." },
      { code: "form_password_pwned", longMessage: refusal },
    ] } });
    useLegalLibrary.setState({ status: "unsupported", load: jest.fn() });
    useRiderApply.setState({
      draft: {
        ...EMPTY_APPLY_DRAFT,
        name: "Test Rider",
        email: "rider@example.test",
        phone: "09171234567",
        plateNumber: "ABC 123",
        licenseNumber: "TEST",
        licenseExpiry: "Mar 14, 2099",
      },
      password: "Abcdefg!",
    });
    const vehicle = await render(<MotorcycleStep />);
    await fireEvent.press(screen.getByText("Next"));
    await fireEvent.press(screen.getByTestId("signup-agree"));
    await fireEvent.press(screen.getByText("Agree and continue"));
    expect(mockDismissTo).toHaveBeenCalledWith("/apply/about");
    await vehicle.unmount();

    await render(<AboutYouStep />);
    expect(screen.getByText(refusal)).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText("Password"), "Abcdefg#");
    expect(screen.queryByText(refusal)).toBeNull();
    expect(useRiderApply.getState().draft.plateNumber).toBe("ABC 123");
  });
});
