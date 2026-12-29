import { riderPreview } from "@/hooks/useDesignPreview";
import * as api from "@/lib/api";
import { parseStoredSession, serialiseSession } from "@/lib/sessionStorage";
import { useSession } from "@/store/session";

const tester: api.User = {
  id: "test-rider", name: "Rider", role: "rider", email: "rider@test.invalid",
  designPreview: { enabled: true },
};
const ordinary = { ...tester, designPreview: undefined };
const enabled = () => riderPreview(useSession.getState().user);

beforeEach(() => { useSession.setState({ user: tester }); });
afterEach(() => {
  jest.restoreAllMocks();
  useSession.getState().clearSession();
});

it("requires a confirmed rider and literal true, including for legacy sign-in", async () => {
  expect(enabled()).toBe(true);
  expect(riderPreview({ ...tester, role: "client" })).toBe(false);
  expect(riderPreview({ ...tester, accountStatus: "suspended" })).toBe(false);
  expect(riderPreview({ ...tester, designPreview: { enabled: "true" as unknown as boolean } })).toBe(false);
  jest.spyOn(api, "login").mockResolvedValue({ token: "fixture", user: tester });
  await useSession.getState().login("test", "test");
  expect(enabled()).toBe(false);
  jest.spyOn(api, "me").mockResolvedValueOnce(tester).mockRejectedValueOnce(new Error("offline"));
  await useSession.getState().refreshUser();
  expect(enabled()).toBe(true);
  await useSession.getState().refreshUser();
  expect(enabled()).toBe(false);
});

it("neither writes nor trusts an old saved preview", () => {
  const session = { token: "fixture", user: tester };
  expect(serialiseSession(session)).not.toContain("designPreview");
  expect(parseStoredSession(JSON.stringify(session))?.user).not.toHaveProperty("designPreview");
});

it("a delayed grant cannot undo revocation or cross accounts", async () => {
  let resolve!: (user: api.User) => void;
  const late = () => new Promise<api.User>((done) => { resolve = done; });
  const me = jest.spyOn(api, "me").mockImplementationOnce(late).mockResolvedValueOnce(ordinary);
  const first = useSession.getState().refreshUser();
  await useSession.getState().refreshUser();
  resolve(tester);
  await first;
  expect(enabled()).toBe(false);
  me.mockImplementationOnce(late);
  const next = useSession.getState().refreshUser();
  useSession.getState().clearSession();
  useSession.setState({ user: { ...ordinary, id: "another" } });
  resolve(tester);
  await next;
  expect(useSession.getState().user?.id).toBe("another");
  expect(enabled()).toBe(false);
  me.mockResolvedValueOnce(tester);
  await useSession.getState().refreshUser();
  expect(enabled()).toBe(false);
});
