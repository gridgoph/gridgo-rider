import { spawnSync } from "child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "fs";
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

  it("leave the simulator's settings, launching and tapping to the Xcode tests", () => {
    const used = [...script.matchAll(/^[^#\n]*?simctl (\w+)/gm)].map((match) => match[1]);
    expect([...new Set(used)].sort()).toEqual(["bootstatus", "create", "delete", "get_app_container", "install", "list", "shutdown"]);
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
    const all = ["waiting-light", "sign-up-light", "waiting-dark", "sign-up-dark"];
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
      const run = spawnSync(process.execPath, [join(folder, "collect.mjs"), from, to], { encoding: "utf8" });
      return { status: run.status, kept: readdirSync(to).sort() };
    }

    it("keeps the four pictures and drops everything else Xcode attached", () => {
      const result = collect(all, [["Debug description_0_ABC.txt", Buffer.from("host name")], ["failure-dark_0_ABC.png", Buffer.from("text")]]);
      expect(result).toEqual({ status: 0, kept: all.map((name) => `${name}.png`).sort() });
    });

    it("fails when a picture is missing", () => {
      expect(collect(all.slice(1)).status).toBe(1);
    });
  });
});
