import { spawnSync } from "child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

import { aboutProblems } from "@/lib/applySteps";
import { resolveAuthRedirect, riderAuthHold } from "@/lib/authGate";
import { EMPTY_APPLY_DRAFT } from "@/store/riderApply";

/**
 * The temporary iPhone simulator check. It can only run on a Mac, so what
 * keeps it harmless is asserted here as text, and its two plain scripts are
 * run. Parsed as text for the reason given in releaseWorkflow.test.ts.
 */

const BRANCH = "qa/ios-simulator-rider";

const root = join(__dirname, "..");
const folder = join(root, "qa", "ios-simulator");
const read = (...path: string[]) => readFileSync(join(root, ...path), "utf8");
const workflow = read(".github", "workflows", "qa-ios-simulator.yml");
const code = workflow.split("\n").filter((line) => !/^\s*#/.test(line)).join("\n");
const script = read("qa", "ios-simulator", "run.sh");
const setting = (name: string) => new RegExp(`^ {6}${name}: (.+)$`, "m").exec(code)![1];

describe("qa-ios-simulator.yml", () => {
  it("runs only for a push to its own branch", () => {
    const on = code.slice(code.indexOf("\non:"), code.indexOf("\npermissions:")).trim();
    expect(on).toBe(`on:\n  push:\n    branches: [${BRANCH}]`);
    expect(code).toContain(`if: github.event_name == 'push' && github.ref == 'refs/heads/${BRANCH}'`);
    expect(setting("QA_BRANCH")).toBe(BRANCH);
  });

  it("reads the code and nothing else", () => {
    expect(code.match(/permissions:/g)).toHaveLength(1);
    expect(code).toContain("permissions:\n  contents: read\n");
    expect(code).toContain("persist-credentials: false");
    expect(code).not.toMatch(/secrets\.|vars\.|github\.token|GITHUB_TOKEN/);
    expect(code).toMatch(/^ {4}timeout-minutes: 80$/m);
  });

  it("keeps only pictures and the summary, for a few days", () => {
    expect(code.match(/upload-artifact/g)).toHaveLength(1);
    const kept = code.slice(code.indexOf("path: |"), code.indexOf("retention-days"));
    expect(kept.match(/runner\.temp.*/g)).toEqual([
      "runner.temp }}/qa-out/*.png",
      "runner.temp }}/qa-out/summary.md",
    ]);
    expect(code).toContain("retention-days: 3");
  });

  it("looks for this app, and for words its screens still show", () => {
    const app = JSON.parse(read("app.json")).expo;
    expect(setting("QA_APP_NAME")).toBe(app.name);
    expect(setting("QA_BUNDLE_ID")).toBe(app.ios.bundleIdentifier);
    expect(setting("QA_SIGN_UP_LINK")).toBe(`${app.scheme}://apply/about`);
    expect(read("components", "BrandIntro.tsx")).toContain(`accessibilityLabel="${setting("QA_APP_NAME")}"`);
    expect(read("components", "SessionWait.tsx")).toContain(`in: "${setting("QA_WAITING_TEXT")}"`);
    const step = read("app", "apply", "about.tsx");
    expect(step).toContain(`title="${setting("QA_SIGN_UP_TEXT")}"`);
    expect(step).toContain(`"${setting("QA_SIGN_UP_BUTTON")}"`);
    expect(aboutProblems(EMPTY_APPLY_DRAFT, "", "new").name).toBe(setting("QA_SIGN_UP_PROBLEM"));
  });

  it("follows what a signed-out launch does while the sign-in service never answers", () => {
    const hold = riderAuthHold({
      hasUser: false, sessionWait: null, loading: false, clerkLoaded: false, clerkSignedIn: false, googleReturn: false,
    });
    expect(hold).toBe("in");
    // The link is left where it lands instead of being sent to Welcome.
    expect(resolveAuthRedirect(false, ["apply", "about"], false, false, hold)).toBeNull();
  });
});

describe("the simulator scripts", () => {
  it("carry no real key or address", () => {
    const files = readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile());
    const text = files.map((entry) => readFileSync(join(entry.parentPath, entry.name), "utf8")).join("\n") + workflow;
    expect(text).not.toMatch(/[ps]k_(test|live)_[A-Za-z0-9]/);
    expect(text.match(/https?:\/\/[^\s"'`)]+/g)).toEqual(["https://api.qa.invalid"]);
    expect(script).toContain("'clerk.qa.invalid$' | base64");
  });

  it("set only light or dark, and leave launching and tapping to the Xcode tests", () => {
    const used = [...script.matchAll(/^[^#\n]*?simctl (\w+)/gm)].map((match) => match[1]);
    expect([...new Set(used)].sort()).toEqual(["bootstatus", "create", "delete", "get_app_container", "install", "list", "shutdown", "ui"]);
    // A theme set from inside the test was never confirmed, so a light phone looked like a light app.
    expect(read("qa", "ios-simulator", "SimulatorQATests.swift")).not.toContain("XCUIDevice.shared.appearance");
  });

  it.each([
    ["off a GitHub Mac", { GITHUB_ACTIONS: "" }, "GitHub-hosted Mac only"],
    ["on dev", { GITHUB_ACTIONS: "true", GITHUB_REF: "refs/heads/dev", QA_BRANCH: BRANCH }, `${BRANCH} only`],
  ])("refuse to run %s", (_name, env, message) => {
    const run = spawnSync("bash", [join(folder, "run.sh"), "build"], {
      encoding: "utf8",
      env: { PATH: process.env.PATH, ...env } as unknown as NodeJS.ProcessEnv,
    });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain(message);
  });

  describe("collect.mjs", () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]);
    const all = ["phone-light", "waiting-light", "sign-up-light"];
    let work: string;
    beforeEach(() => { work = mkdtempSync(join(tmpdir(), "qa-ios-")); });
    afterEach(() => rmSync(work, { recursive: true, force: true }));

    function collect(names: string[], extra: [string, Buffer][] = []) {
      const from = join(work, "from");
      const to = join(work, "to");
      mkdirSync(from);
      mkdirSync(to);
      const files: [string, Buffer][] = [...names.map((name): [string, Buffer] => [`${name}_0_ABC.png`, png]), ...extra];
      const attachments = files.map(([name, body], index) => {
        writeFileSync(join(from, `${index}.bin`), body);
        return { exportedFileName: `${index}.bin`, suggestedHumanReadableName: name };
      });
      writeFileSync(join(from, "manifest.json"), JSON.stringify([{ attachments }]));
      const run = spawnSync(process.execPath, [join(folder, "collect.mjs"), from, to, "light"], { encoding: "utf8" });
      return { status: run.status, kept: readdirSync(to).sort() };
    }

    it("keeps one mode's pictures and drops everything else Xcode attached", () => {
      const result = collect(all, [["Debug description_0_ABC.txt", Buffer.from("host name")], ["failure-light_0_ABC.png", Buffer.from("text")], ["failure-dark_0_ABC.png", png]]);
      expect(result).toEqual({ status: 0, kept: all.map((name) => `${name}.png`).sort() });
    });

    it.each(all)("fails when %s is missing", (missing) => {
      expect(collect(all.filter((name) => name !== missing)).status).toBe(1);
    });
  });
});

/**
 * run.sh's own test step, with Apple's tools replaced by stand-ins that
 * remember the simulator's theme. The app stand-in is pinned by its Info.plist.
 */
describe("light and dark on the simulator", () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]);
  let work: string;
  beforeEach(() => { work = mkdtempSync(join(tmpdir(), "qa-ios-run-")); });
  afterEach(() => rmSync(work, { recursive: true, force: true }));

  const TOOLS = {
    plutil: `case "$2" in
      CFBundleIdentifier) echo "$QA_BUNDLE_ID" ;; CFBundleDisplayName) echo "$QA_APP_NAME" ;;
      UIUserInterfaceStyle) echo "$FAKE_STYLE" ;; *) echo false ;; esac`,
    xcrun: `[ "$1" = simctl ] || {
      out="$7"; mkdir -p "$out"; theme="\${5##*/qa-}"; theme="\${theme%.xcresult}"; rows=""
      for name in $FAKE_PICTURES; do
        cp "$FAKE/png" "$out/$name"; rows="$rows,{\\"exportedFileName\\":\\"$name\\",\\"suggestedHumanReadableName\\":\\"$name-\${theme}_0_A.png\\"}"
      done
      echo "[{\\"attachments\\":[\${rows#,}]}]" > "$out/manifest.json"; exit 0; }
      shift
      case "$1" in
        list) echo '{"runtimes":[{"isAvailable":true,"identifier":"com.apple.CoreSimulator.SimRuntime.iOS-26-2","version":"26.2","supportedDeviceTypes":[{"name":"iPhone 17","identifier":"p"}]}]}' ;;
        create) echo UDID ;;
        get_app_container) echo "$FAKE_APP" ;;
        ui) if [ -n "\${4:-}" ]; then echo "set $4" >> "$FAKE/log"; [ "$4" = "$FAKE_STUCK" ] || echo "$4" > "$FAKE/theme"; else cat "$FAKE/theme"; fi ;;
      esac`,
    xcodebuild: `case "$1" in
      test-without-building)
        for arg in "$@"; do case "$arg" in -only-testing:*) test="\${arg##*/}" ;; *.xcresult) mkdir -p "$arg" ;; esac; done
        echo "$test in $(cat "$FAKE/theme")" >> "$FAKE/log"
        [ "$test" != "$FAKE_DRIFT" ] || echo light > "$FAKE/theme"
        [ "$test" != "$FAKE_FAIL" ] || exit 65 ;;
      *) echo "Xcode 26.6" ;; esac`,
  };

  function check(fake: Partial<Record<"FAKE_STYLE" | "FAKE_STUCK" | "FAKE_DRIFT" | "FAKE_FAIL", string>> = {}) {
    const bin = join(work, "bin");
    mkdirSync(bin);
    for (const [name, body] of Object.entries(TOOLS)) {
      writeFileSync(join(bin, name), `#!/usr/bin/env bash\n${body}\n`);
      chmodSync(join(bin, name), 0o755);
    }
    const app = join(work, "qa-app", "Build", "Products", "Release-iphonesimulator", "App.app");
    mkdirSync(app, { recursive: true });
    writeFileSync(join(app, "main.jsbundle"), "https://api.qa.invalid");
    writeFileSync(join(app, "Expo.plist"), "");
    writeFileSync(join(work, "png"), png);
    writeFileSync(join(work, "theme"), "light\n");
    writeFileSync(join(work, "log"), "");
    const settings = Object.fromEntries([...code.matchAll(/^ {6}(QA_\w+): (.+)$/gm)].map((match) => [match[1], match[2]]));
    const run = spawnSync("bash", [join(folder, "run.sh"), "test"], {
      encoding: "utf8",
      env: {
        ...settings, PATH: `${bin}:${process.env.PATH}`, RUNNER_TEMP: work, QA_THEME_WAIT: "0",
        GITHUB_ACTIONS: "true", GITHUB_REF: `refs/heads/${BRANCH}`,
        FAKE: work, FAKE_APP: app, FAKE_STYLE: "Automatic", FAKE_STUCK: "", FAKE_DRIFT: "", FAKE_FAIL: "",
        FAKE_PICTURES: "phone waiting sign-up", ...fake,
      } as unknown as NodeJS.ProcessEnv,
    });
    const summary = join(work, "qa-out", "summary.md");
    return {
      status: run.status, said: run.stderr, did: readFileSync(join(work, "log"), "utf8").trim().split("\n"),
      summary: existsSync(summary) ? readFileSync(summary, "utf8") : "",
    };
  }

  it("opens the app once in each, with the simulator already in that mode", () => {
    const run = check();
    expect(run.said).toBe("");
    expect(run.status).toBe(0);
    expect(run.did).toEqual(["set light", "testLight in light", "set dark", "testDark in dark"]);
    expect(run.summary).toContain("Light: passed. Dark: passed.");
  });

  it("blames the simulator, and never opens the app, when dark does not take", () => {
    const run = check({ FAKE_STUCK: "dark" });
    expect(run.status).toBe(1);
    expect(run.said).toContain("the simulator would not switch to dark (it says light)");
    expect(run.did).not.toContainEqual(expect.stringMatching(/^testDark/));
    expect(run.summary).toContain("Light: passed. Dark: FAILED.");
  });

  it("does not count a dark test the simulator left halfway", () => {
    const run = check({ FAKE_DRIFT: "testDark" });
    expect(run.status).toBe(1);
    expect(run.said).toContain("the simulator left dark during its test");
  });

  it("still checks dark when light fails, and fails the run", () => {
    const run = check({ FAKE_FAIL: "testLight" });
    expect(run.status).toBe(1);
    expect(run.did).toContain("testDark in dark");
    expect(run.summary).toContain("Light: FAILED. Dark: passed.");
  });

  it.each(["Light", "Dark", ""])("refuses a built app pinned to %j", (style) => {
    const run = check({ FAKE_STYLE: style });
    expect(run.status).toBe(1);
    expect(run.said).toContain("does not follow the phone's light or dark setting");
    expect(run.did).toEqual([""]);
  });

  it("asks iOS to follow the phone in the app's own settings", () => {
    const { expo } = JSON.parse(read("app.json"));
    expect(expo.userInterfaceStyle).toBe("automatic");
    expect(expo.ios.userInterfaceStyle).toBeUndefined();
    expect(expo.ios.infoPlist ?? {}).not.toHaveProperty("UIUserInterfaceStyle");
  });

  it("keeps the brightness limits, and looks at the phone before the app", () => {
    const swift = read("qa", "ios-simulator", "SimulatorQATests.swift");
    expect(swift).toContain("dark ? brightness < 0.25 : brightness > 0.75");
    expect(swift).toContain('matches(brightness, dark: dark), "wrong theme: background brightness');
    expect(swift.indexOf("try checkPhone(dark: dark")).toBeLessThan(swift.indexOf("app.launch()"));
    expect(swift).toContain("testLight() throws { try openApp(dark: false");
    expect(swift).toContain("testDark() throws { try openApp(dark: true");
  });
});
