import { readFileSync } from "fs";
import { join } from "path";

import { canPresentUpdateSheet, updateSheetHold } from "@/hooks/useAppUpdateCheck";

jest.mock("expo-router", () => ({
  router: { push: jest.fn(), back: jest.fn() },
  useRootNavigationState: jest.fn(),
  useSegments: jest.fn(() => []),
}));

const read = (path: string) => readFileSync(join(__dirname, "..", path), "utf8");

describe("the update prompt", () => {
  it("is mounted from the root shell, so it runs signed in or out", () => {
    const layout = read("app/_layout.tsx");
    expect(layout).toContain("useAppUpdateCheck");
    expect(layout).toMatch(/<AppUpdatePrompt ready=\{!introPlaying && !blocked && !openingOffer\} \/>/);
  });

  it("is the platform's sheet, never a Modal", () => {
    const layout = read("app/_layout.tsx");
    expect(layout).toMatch(/name="app-update" options=\{\{ \.\.\.confirmSheetScreenOptions, contentStyle: sheetContent \}\}/);
    const route = read("app/app-update.tsx");
    expect(route).not.toMatch(/<Modal\b/);
  });

  it("reads the dev override as the literal Expo inlines", () => {
    // A member access on `env` ships unset: Expo inlines only this spelling.
    expect(read("hooks/useAppUpdateCheck.ts")).toContain(
      "process.env.EXPO_PUBLIC_UPDATE_CHECK_FORCE_VERSION_CODE",
    );
  });

  it("reads the distribution flag as the literal Expo inlines, wherever an APK is offered", () => {
    // A Play build must never offer the side-load APK; a runtime read would.
    expect(read("lib/buildDistribution.ts")).toContain("process.env.EXPO_PUBLIC_APP_DISTRIBUTION");
    expect(read("hooks/useAppUpdateCheck.ts")).toContain("offersSideloadUpdates(buildDistribution())");
    expect(read("hooks/usePushNotifications.ts")).toContain(
      "releaseNoticeDestination(data, title, installChannel())",
    );
  });

  it("waits for the launch redirect to land and never stacks on another sheet", () => {
    expect(canPresentUpdateSheet([])).toBe(false);
    expect(canPresentUpdateSheet(["sso-callback"])).toBe(false);
    expect(canPresentUpdateSheet(["confirm"])).toBe(false);
    expect(canPresentUpdateSheet(["trip", "start"])).toBe(false);
    expect(canPresentUpdateSheet(["app-update"])).toBe(false);
    expect(canPresentUpdateSheet(["push-permission"])).toBe(false);

    expect(canPresentUpdateSheet(["(auth)", "welcome"])).toBe(true);
    expect(canPresentUpdateSheet(["(tabs)", "active"])).toBe(true);
  });

  it("says which gate is holding a waiting sheet, so a sheet that never shows is diagnosable", () => {
    const clear = {
      ready: true,
      navigatorReady: true,
      appState: "active" as const,
      confirmOpen: false,
      segments: ["(auth)", "welcome"],
    };
    expect(updateSheetHold(clear)).toBeNull();
    expect(updateSheetHold({ ...clear, ready: false })).toBe("the opening is still playing");
    expect(updateSheetHold({ ...clear, navigatorReady: false })).toBe(
      "the navigator has not mounted",
    );
    expect(updateSheetHold({ ...clear, appState: "background" })).toBe(
      "the app is background, not in front",
    );
    expect(updateSheetHold({ ...clear, confirmOpen: true })).toBe("another sheet is open");
    // gridgo-rider#248: an offer's clock is running, so the notice waits.
    expect(updateSheetHold({ ...clear, offerUp: true })).toBe("a job offer is on screen");
    // Launch or resume: an offer may already be live and not yet read.
    expect(updateSheetHold({ ...clear, offerUp: true, offerChecking: true })).toBe(
      "waiting for the first job-offer read",
    );
    expect(updateSheetHold({ ...clear, segments: [] })).toBe(
      'route "/" is about to be replaced or is a sheet',
    );
  });

  it("steps aside for an arriving job offer without counting it as an answer", () => {
    const route = read("app/app-update.tsx");
    expect(route).toContain("useLiveOffer(offerArriving)");
    // Settled as interrupted once the sheet has actually gone, never while it is still mounted.
    expect(route).toContain('replaced || yielded.current ? "interrupted" : "later"');
    // And it leaves by its own route, never a blind back (review of gridgo-rider#250).
    expect(route).toContain("useSheetExit()");
    expect(route).not.toContain("router.back()");
    expect(read("app/_layout.tsx")).toContain("<ShellOffer />");
  });

  it("does not count the stack being replaced under the sheet as Later", () => {
    const route = read("app/app-update.tsx");
    expect(route).toContain('settleUpdateSheet(replaced || yielded.current ? "interrupted" : "later", { sheet })');
    // The layout keys its stack on the same owner the sheet compares.
    expect(read("app/_layout.tsx")).toContain("useSession((s) => rootStackOwner(s.user))");
  });
});
