import { fireEvent, render, screen } from "@testing-library/react-native";
import { Platform } from "react-native";

import { PushEnableCard } from "@/components/PushEnableCard";
import { usePush } from "@/store/push";
import { useSession } from "@/store/session";

const originalOS = Platform.OS;

beforeEach(() => {
  Object.defineProperty(Platform, "OS", { value: "ios", configurable: true });
  useSession.setState({
    user: { id: "rider-1", email: "rider@example.ph", name: "Rider", role: "rider" },
  });
  usePush.setState({ supported: true, permission: "granted", busy: false, error: null, channel: "unknown" });
});

afterEach(() => {
  Object.defineProperty(Platform, "OS", { value: originalOS, configurable: true });
});

it("gives the first registration time to finish without showing a card", async () => {
  usePush.setState({ busy: true });
  await render(<PushEnableCard />);

  expect(screen.toJSON()).toBeNull();
});

it("hides the registration card when permission could not be read", async () => {
  usePush.setState({ permission: "unknown", error: "Permission read failed" });
  await render(<PushEnableCard />);

  expect(screen.toJSON()).toBeNull();
});

it("shows that a retry is still running and disables another tap", async () => {
  usePush.setState({ busy: true, error: "Registration failed" });
  await render(<PushEnableCard />);

  expect(screen.getByText("Finish setting up alerts")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Trying again…", disabled: true })).toBeTruthy();
});

it("retries registration without asking for permission", async () => {
  const registerIfGranted = jest.fn(async () => undefined);
  const enable = jest.fn(async () => true);
  usePush.setState({ error: "Registration failed", registerIfGranted, enable });
  await render(<PushEnableCard />);

  fireEvent.press(screen.getByRole("button", { name: "Try again" }));
  expect(registerIfGranted).toHaveBeenCalledTimes(1);
  expect(enable).not.toHaveBeenCalled();
});
