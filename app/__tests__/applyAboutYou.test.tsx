import { fireEvent, render, screen } from "@testing-library/react-native";

import AboutYouStep from "@/app/apply/about";
import { EMPTY_APPLY_DRAFT, useRiderApply } from "@/store/riderApply";

const mockPush = jest.fn();

jest.mock("expo-router", () => ({
  Redirect: () => null,
  useRouter: () => ({ replace: jest.fn(), push: mockPush, back: jest.fn(), canGoBack: () => true }),
}));

jest.mock("@clerk/expo", () => ({
  useAuth: () => ({ isSignedIn: false, getToken: jest.fn(async () => null) }),
  useUser: () => ({ user: null }),
  useClerk: () => ({ setActive: jest.fn(), signOut: jest.fn(async () => undefined) }),
}));

/**
 * Step 1 of 4 · About you (issue report 3D146B7C). Nothing is sent from this
 * step: it holds the rider until name, mobile, email and a password Clerk will
 * take are all there, then moves to Your motorcycle.
 *
 * The password rule is said on the field before Clerk is ever asked: this app
 * once said "At least 8 characters" while Clerk wanted 15 (gridgo-supplier#215).
 */
describe("About you", () => {
  beforeEach(() => {
    mockPush.mockClear();
    useRiderApply.setState({ draft: EMPTY_APPLY_DRAFT, password: "" });
  });

  it("shows the step, its Bisaya line and the store email hint", async () => {
    const view = await render(<AboutYouStep />);
    expect(screen.getByText("STEP 1 OF 4 · 1 MIN")).toBeTruthy();
    expect(screen.getByText("About you")).toBeTruthy();
    expect(screen.getByText("Bahin nimo. How GRIDGO and Ops reach you.")).toBeTruthy();
    expect(screen.getByText("Use the same Google Play email or Apple ID you sent our page.")).toBeTruthy();
    expect(screen.getByText("At least 15 characters.")).toBeTruthy();
    await view.unmount();
  });

  it("holds a short password on the field and moves on once everything is there", async () => {
    const view = await render(<AboutYouStep />);
    await fireEvent.changeText(screen.getByLabelText("Full name"), "Juan Dela Cruz");
    await fireEvent.changeText(screen.getByLabelText("Mobile number"), "0917 123 4567");
    await fireEvent.changeText(screen.getByLabelText("Email"), "juan.rider@example.com");
    await fireEvent.changeText(screen.getByLabelText("Password"), "eight-ok");
    await fireEvent.press(screen.getByText("Next"));

    expect(await screen.findByText("Use at least 15 characters.")).toBeTruthy();
    expect(mockPush).not.toHaveBeenCalled();

    await fireEvent.changeText(screen.getByLabelText("Password"), "fifteen-or-more-chars");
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
});
