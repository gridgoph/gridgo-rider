import { render, screen } from "@testing-library/react-native";

import { useSession } from "@/store/session";

import WelcomeScreen from "@/app/(auth)/welcome";

jest.mock("expo-router", () => ({
  router: { replace: jest.fn(), push: jest.fn() },
  useRouter: () => jest.requireMock("expo-router").router,
  Redirect: () => null,
}));

jest.mock("@/hooks/useRiderAuthHold", () => ({ useRiderAuthHold: () => null }));

const OFFER = "Keep 100% for your first 7 days.";
const LINE = "Your 7 days start on your first delivery, not on sign-up. Sign-up is free.";

function answer(status: number, body: unknown) {
  return Promise.resolve({ ok: status >= 200 && status < 300, status, json: () => Promise.resolve(body) });
}

describe("Welcome: the commission-free offer", () => {
  const realFetch = global.fetch;
  let fetchMock: jest.Mock;

  beforeEach(() => {
    useSession.setState({ user: null });
    fetchMock = jest.fn();
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  afterAll(() => {
    global.fetch = realFetch;
  });

  it("says it when the API says the week is switched on", async () => {
    fetchMock.mockReturnValue(answer(200, { settings: { riderCommissionFreeEnabled: true } }));
    await render(<WelcomeScreen />);
    expect(await screen.findByText(OFFER)).toBeTruthy();
    expect(screen.getByText(LINE)).toBeTruthy();
    expect(String(fetchMock.mock.calls[0]?.[0])).toMatch(/\/settings$/);
  });

  it("stays silent while it is off", async () => {
    fetchMock.mockReturnValue(answer(200, { settings: { riderCommissionFreeEnabled: false } }));
    await render(<WelcomeScreen />);
    expect(await screen.findByText("Ride with GRIDGO.")).toBeTruthy();
    expect(screen.queryByText(OFFER)).toBeNull();
  });

  it("stays silent when the API will not tell a signed-out phone (401)", async () => {
    fetchMock.mockReturnValue(answer(401, { error: "unauthorized" }));
    await render(<WelcomeScreen />);
    expect(await screen.findByText("Start sign-up")).toBeTruthy();
    expect(screen.queryByText(OFFER)).toBeNull();
  });

  it("stays silent when the API cannot be reached", async () => {
    fetchMock.mockRejectedValue(new Error("offline"));
    await render(<WelcomeScreen />);
    expect(await screen.findByText("Start sign-up")).toBeTruthy();
    expect(screen.queryByText(OFFER)).toBeNull();
  });
});
