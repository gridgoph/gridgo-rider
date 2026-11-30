import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(__dirname, "..");

function source(path: string): string {
  return readFileSync(join(ROOT, path), "utf8");
}

describe("public rider self-signup", () => {
  it("configures Clerk and SecureStore through Expo", () => {
    const appJson = JSON.parse(source("app.json")) as {
      expo: { plugins: Array<string | [string, unknown]> };
    };
    const pluginNames = appJson.expo.plugins.map((plugin) =>
      typeof plugin === "string" ? plugin : plugin[0],
    );

    expect(pluginNames).toEqual(expect.arrayContaining(["@clerk/expo", "expo-secure-store"]));
  });

  it("ships the four public apply steps", () => {
    for (const step of ["about", "vehicle", "documents", "review"]) {
      expect(existsSync(join(ROOT, `app/apply/${step}.tsx`))).toBe(true);
    }
    // The old one-page form is gone, not left reachable beside the steps.
    expect(existsSync(join(ROOT, "app/(auth)/signup.tsx"))).toBe(false);
  });

  it("makes Start sign-up the welcome primary, with sign-in beside it", () => {
    const welcome = source("app/(auth)/welcome.tsx");
    expect(welcome).toContain('label="Start sign-up"');
    expect(welcome).toMatch(/label="Start sign-up"[\s\S]*size="large"/);
    expect(welcome).toContain("I already have an account");
    expect(welcome).toContain("/apply/about");
    expect(welcome).toContain("/(auth)/login");
    expect(welcome).not.toMatch(/Client accounts/i);
  });

  it("keeps invitation accept as a secondary path", () => {
    const invitation = source("app/(auth)/accept-invitation.tsx");
    const layout = source("app/_layout.tsx");
    expect(layout).toContain('name="(auth)/accept-invitation"');
    expect(invitation).toContain("__clerk_ticket");
    expect(invitation).toContain("signUp.ticket");
  });

  it("applies through Clerk enrollment, never the retired signup route", () => {
    // The API answers 404 on /auth/signup and /auth/login. A call site that
    // comes back is a dead end that reads to a rider as a rejected form.
    const vehicle = source("app/apply/vehicle.tsx");
    const about = source("app/apply/about.tsx");
    const login = source("app/(auth)/login.tsx");
    const api = source("lib/api.ts");

    expect(api).toContain("/auth/clerk/enroll/rider");
    expect(api).toContain("Idempotency-Key");
    expect(vehicle).toContain("enrollRider(");
    expect(vehicle).toContain("signUp.password(");
    expect(about).toContain("leaveApplication()");

    // No screen may reach for a retired route. The login screen calling
    // /auth/login and returning early on its 404 is the exact regression that
    // made rider sign-in impossible, so the screens are pinned. The quoted
    // form is what a call site uses, so prose explaining the retirement stays
    // allowed.
    for (const file of [about, vehicle, login]) {
      expect(file).not.toContain('"/auth/signup"');
      expect(file).not.toContain('"/auth/login"');
    }
    expect(api).not.toContain('"/auth/signup"');
    // Role is the server's to grant from a membership row, never this app's
    // to assert in a request body.
    expect(api).not.toContain('role: "rider"');
  });

  it("does not put Turn on alerts on login", () => {
    const login = source("app/(auth)/login.tsx");
    expect(login).not.toContain("PushEnableCard");
  });

  it("uses the native stack header for auth screens, not a custom back control", () => {
    expect(existsSync(join(ROOT, "components/AuthBackButton.tsx"))).toBe(false);
    const layout = source("app/_layout.tsx");
    for (const route of [
      "(auth)/login",
      "(auth)/accept-invitation",
      "(auth)/reset-password",
    ]) {
      expect(layout).toContain(`name="${route}"`);
    }
    expect(layout).toMatch(/name="\(auth\)\/login"[\s\S]*?multiOriginPushedScreenOptions/);
    const authFiles = [
      "app/(auth)/login.tsx",
      "app/(auth)/accept-invitation.tsx",
      "app/(auth)/reset-password.tsx",
    ];
    expect(authFiles.map(source).join("\n")).not.toContain("AuthBackButton");
  });

  it("does not statically import expo-notifications on the launch path", () => {
    // A static import evaluates the native module. Expo Go Android SDK 53
    // throws from that evaluation; require() inside try/catch does not.
    const launchFiles = [
      "store/push.ts",
      "hooks/usePushNotifications.ts",
      "store/session.ts",
      "app/_layout.tsx",
    ];
    for (const file of launchFiles) {
      expect(source(file)).not.toMatch(
        /import\s+\*\s+as\s+Notifications\s+from\s+["']expo-notifications["']/,
      );
    }
    expect(source("lib/expoNotifications.ts")).toContain("require(\"expo-notifications\")");
  });
});
