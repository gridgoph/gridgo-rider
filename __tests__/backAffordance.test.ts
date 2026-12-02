import { readdirSync, readFileSync, statSync } from "fs";
import { join } from "path";

/**
 * Every screen a rider can reach must offer a way back.
 *
 * This is enumerated rather than sampled, because "some screens have no Back"
 * is exactly the kind of report that a spot check answers wrongly. A route
 * added without a header — or with one whose back control was never
 * configured — fails here rather than on someone's phone.
 *
 * Two shapes are allowed above the tab shell:
 *
 *  - a pushed screen carrying `multiOriginPushedScreenOptions`, which draws the
 *    platform back control (iOS chevron, Android arrow) and — the part that
 *    matters — never lets the `(tabs)` route group become its label;
 *  - a `confirmSheetScreenOptions` sheet, which has no header and therefore
 *    has to carry a labelled cancel in its own body, in every state;
 *  - the `callScreenOptions` call screen, full-screen with its own Close/Hide;
 *  - a `fullBleedScreenOptions` screen, which owns its whole surface because a
 *    header would take the top of a display being read, and which carries its
 *    own labelled close for the same reason a sheet does. That promise is
 *    checked below rather than taken on trust.
 *
 * Everything else is a root of the app — the launch redirect, welcome,
 * and onboarding — where there is nothing behind to go back to. Auth
 * screens pushed off welcome use the native stack header.
 */

const APP = join(__dirname, "..", "app");

/** Routes that are the first screen in their own right. */
const ROOTS = new Set([
  "index",
  "sso-callback",
  "(auth)/welcome",
  "onboarding",
  "(tabs)",
  // The agreement gate: the auth gate has closed everything behind it, and its
  // way out is Sign out on the screen itself (asserted below).
  "legal/review",
  // A rider's application: where it stands, and the approval. Nothing behind them.
  "apply/index",
  "apply/status",
  "apply/approved",
]);

function routeFiles(dir: string, prefix = ""): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    // Co-located tests are not routes. Skipping the directory keeps a future
    // `app/__tests__` suite from looking like an undeclared Stack.Screen.
    if (entry === "__tests__") return [];
    if (statSync(path).isDirectory()) return routeFiles(path, `${prefix}${entry}/`);
    if (!entry.endsWith(".tsx") || entry.startsWith("_")) return [];
    return [`${prefix}${entry.replace(/\.tsx$/, "")}`];
  });
}

const layout = readFileSync(join(APP, "_layout.tsx"), "utf8");

/** `<Stack.Screen name="x" options={…} />` → the name and its options text. */
function declaredScreens(): Map<string, string> {
  const found = new Map<string, string>();
  const pattern = /<Stack\.Screen\s+name="([^"]+)"([\s\S]*?)\/>/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(layout)) !== null) {
    found.set(match[1], match[2]);
  }
  return found;
}

describe("every route is reachable and escapable", () => {
  const screens = declaredScreens();

  it("declares every route file in the root stack", () => {
    // An undeclared route still renders, but with the stack's default header
    // options — which is how a screen ends up without the configured back.
    const undeclared = routeFiles(APP)
      // Tab destinations are declared by the tab shell, which the root stack
      // mounts as the single `(tabs)` screen.
      .filter((route) => !route.startsWith("(tabs)/"))
      .filter((route) => !screens.has(route));
    expect(undeclared).toEqual([]);
  });

  it("pushes every screen onto the root stack, never a nested one", () => {
    // A nested stack's first screen has nothing behind it in its own stack,
    // so iOS draws an empty slot where the back chevron belongs — what the
    // supplier app's job screens shipped with. The tab shell is the one
    // nested navigator, and it is a root.
    const layouts = (function find(dir: string, prefix: string): string[] {
      return readdirSync(dir).flatMap((entry) => {
        const path = join(dir, entry);
        if (entry === "__tests__") return [];
        if (statSync(path).isDirectory()) return find(path, `${prefix}${entry}/`);
        return entry === "_layout.tsx" ? [`${prefix}${entry}`] : [];
      });
    })(APP, "");
    expect(layouts.sort()).toEqual(["(tabs)/_layout.tsx", "_layout.tsx"]);
  });

  it("gives every pushed screen a configured back control", () => {
    const missing = [...screens.entries()]
      .filter(([name]) => !ROOTS.has(name))
      .filter(
        ([, options]) =>
          !options.includes("multiOriginPushedScreenOptions") &&
          !options.includes("confirmSheetScreenOptions") &&
          !options.includes("fullBleedScreenOptions") &&
          !options.includes("applyStepScreenOptions") &&
          !options.includes("callScreenOptions"),
      )
      .map(([name]) => name);

    expect(missing).toEqual([]);
  });

  it("makes a headerless full-bleed screen carry its own way out", () => {
    // The platform draws no back control on these, so the only escape is the
    // one the screen draws itself. A screen that took the option and forgot
    // the control would strand a rider on a map.
    const fullBleed = [...screens.entries()]
      .filter(([, options]) => options.includes("fullBleedScreenOptions"))
      .map(([name]) => name);
    expect(fullBleed.length).toBeGreaterThan(0);

    for (const route of fullBleed) {
      const source = readFileSync(join(APP, `${route}.tsx`), "utf8");
      expect(source).toMatch(/accessibilityLabel="Close[^"]*"/);
      expect(source).toMatch(/router\.back\(\)/);
    }
  });

  it("makes every headerless sign-up step draw its own Back", () => {
    const steps = [...screens.entries()]
      .filter(([, options]) => options.includes("applyStepScreenOptions"))
      .map(([name]) => name);
    expect(steps).toEqual(["apply/about", "apply/vehicle", "apply/documents", "apply/payout", "wallet/payout", "apply/review"]);
    for (const route of steps) {
      let source = readFileSync(join(APP, `${route}.tsx`), "utf8");
      // A route that only renders a shared screen is checked through it.
      const shared = /import \{ (\w+Screen) \} from "@\/components\/(\w+)";/.exec(source);
      if (shared && !source.includes("<StepFrame")) {
        source = readFileSync(join(APP, "..", "components", `${shared[2]}.tsx`), "utf8");
      }
      expect(source).toMatch(/<StepFrame[\s\S]*onBack=\{/);
    }
    const frame = readFileSync(join(APP, "..", "components", "apply", "StepFrame.tsx"), "utf8");
    expect(frame).toMatch(/onPress=\{onBack\}[\s\S]*accessibilityLabel="Back"/);
  });

  it("makes the call screen carry its own way out", () => {
    // Full-screen with the swipe disabled, so the drawn control is the way
    // back to the trip (the call keeps going behind it).
    const calls = [...screens.entries()]
      .filter(([, options]) => options.includes("callScreenOptions"))
      .map(([name]) => name);
    expect(calls).toEqual(["call"]);
    const source = readFileSync(join(APP, "call.tsx"), "utf8");
    expect(source).toMatch(/accessibilityLabel=\{[^}]*"Close[^"]*"/);
    expect(source).toMatch(/router\.back\(\)/);
  });

  it("lets a rider leave the agreement gate by signing out", () => {
    const source = readFileSync(join(APP, "legal/review.tsx"), "utf8");
    expect(source).toMatch(/label="Sign out"/);
  });

  it("titles the tab shell so iOS can never label a back control '(tabs)'", () => {
    expect(screens.get("(tabs)")).toMatch(/title:\s*"GRIDGO"/);
  });
});

describe("headerless confirmation sheets carry their own way out", () => {
  const sheets = [...declaredScreens().entries()]
    .filter(([, options]) => options.includes("confirmSheetScreenOptions"))
    .map(([name]) => name);

  it("finds the sheets", () => {
    expect(sheets.length).toBeGreaterThan(0);
  });

  it("every sheet carries a labelled cancel", () => {
    for (const name of sheets) {
      const source = readFileSync(join(APP, `${name}.tsx`), "utf8");
      expect(source).toMatch(/cancelLabel=/);
    }
  });

  it("trip/start offers a cancel while loading, on error, and when ready", () => {
    const source = readFileSync(join(APP, "trip/start.tsx"), "utf8");
    expect(source).toMatch(/ConfirmSheetSkeleton[\s\S]*?cancelLabel=/);
    expect(source).toContain("Back to the trip");
    expect(source).toMatch(/cancelLabel="Not yet"/);
  });
});
