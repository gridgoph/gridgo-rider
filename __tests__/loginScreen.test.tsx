import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { StyleSheet } from "react-native";

jest.mock("expo-router", () => ({
  router: { push: jest.fn() },
  Redirect: () => null,
  useRouter: () => ({ push: jest.fn() }),
}));

jest.mock("@/lib/api", () => ({
  getApiBase: () => "https://gridgo.example",
  health: jest.fn().mockResolvedValue({ ok: true }),
}));

const mockSessionState = {
  user: null,
  login: jest.fn(),
  loading: false,
  error: null as string | null,
  clearError: jest.fn(),
};

jest.mock("@/store/session", () => ({
  isSignedIn: () => false,
  isClerkAdoptionBlocked: () => false,
  useSession: (selector: (s: Record<string, unknown>) => unknown) =>
    selector(mockSessionState),
}));

import LoginScreen from "@/app/(auth)/login";

describe("Sign in", () => {
  beforeEach(() => {
    mockSessionState.error = null;
  });

  // @testing-library/react-native 14 made render async by default.
  it("starts with empty email and password fields", async () => {
    await render(<LoginScreen />);

    expect(screen.getByLabelText("Email").props.value).toBe("");
    expect(screen.getByLabelText("Password").props.value).toBe("");
  });

  it("defaults the password to hidden and flips the accessible label", async () => {
    await render(<LoginScreen />);

    expect(screen.getByLabelText("Show password")).toBeTruthy();
    expect(screen.getByLabelText("Password").props.secureTextEntry).toBe(true);

    await act(async () => {
      fireEvent.press(screen.getByTestId("password-visibility"));
    });

    expect(screen.getByLabelText("Hide password")).toBeTruthy();
    expect(screen.getByLabelText("Password").props.secureTextEntry).toBe(false);

    await act(async () => {
      fireEvent.press(screen.getByTestId("password-visibility"));
    });

    expect(screen.getByLabelText("Show password")).toBeTruthy();
    expect(screen.getByLabelText("Password").props.secureTextEntry).toBe(true);
  });

  it("keeps Android native field text centered and away from both strokes", async () => {
    await render(<LoginScreen />);

    expect(StyleSheet.flatten(screen.getByLabelText("Email").props.style)).toMatchObject({
      paddingStart: 16,
      paddingEnd: 16,
      includeFontPadding: false,
      textAlignVertical: "center",
    });
    expect(StyleSheet.flatten(screen.getByLabelText("Password").props.style)).toMatchObject({
      paddingStart: 16,
      paddingEnd: 56,
      includeFontPadding: false,
      textAlignVertical: "center",
    });
  });

  it("shows the welcome and next steps, without a host or health chip", async () => {
    await render(<LoginScreen />);

    expect(screen.getByText("Welcome Back.")).toBeTruthy();
    expect(screen.getByText("Let’s sign in")).toBeTruthy();
    expect(screen.getByText("Recover password")).toBeTruthy();
    expect(screen.getByText("Continue with Google")).toBeTruthy();
    expect(screen.getByText("Need an account? Sign up")).toBeTruthy();
    expect(screen.queryByText(/gridgo\.example/)).toBeNull();
    expect(screen.queryByText("Reachable")).toBeNull();
    expect(screen.queryByText("Checking…")).toBeNull();
    expect(screen.queryByText("Unreachable")).toBeNull();
    expect(screen.queryByText(/Turn on alerts/i)).toBeNull();
    expect(screen.queryByText(/Client accounts/i)).toBeNull();
  });

  it("makes a wrong-app Clerk rejection explicit", async () => {
    mockSessionState.error = "This account belongs in the GRIDGO Client app.";

    await render(<LoginScreen />);

    expect(screen.getByText("Not signed in")).toBeTruthy();
    expect(
      screen.getByText("This account belongs in the GRIDGO Client app."),
    ).toBeTruthy();
  });
});
