import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";

/**
 * The sign-in screen is the first thing a hosted pilot build shows. An account
 * address rendered there — or merely present in the bundle behind a runtime
 * flag — publishes a way in to anyone who opens the app.
 *
 * The production-export assertion greps a real bundle; these run on every
 * `npm test` so a reintroduction is caught at review time and the export
 * assertion is the backstop rather than the first line of defence.
 */

const ROOT = resolve(__dirname, "../..");
/** No `g` flag — this is reused with `.test()`, which is stateful when global. */
const ACCOUNT_ADDRESS =
  /[A-Za-z0-9._%+-]+@(?:gridgo\.(?:ph|local)|usep\.edu\.ph)\b/;
/** The pilot password from gridgo-api `DEMO_PASSWORD`. */
const PILOT_PASSWORD = "Ilovegridgo-0990";

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    if (
      entry === "node_modules" ||
      entry === ".git" ||
      entry === "dist" ||
      entry === ".expo" ||
      entry === "coverage" ||
      entry === "docs"
    ) {
      return [];
    }
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      // Tests may name accounts; they are never shipped.
      return entry === "__tests__" ? [] : sourceFiles(full);
    }
    return /\.(ts|tsx)$/.test(full) ? [full] : [];
  });
}

describe("dev login credential guard", () => {
  it("keeps account addresses out of app source", () => {
    const offenders = sourceFiles(ROOT)
      .filter((file) => ACCOUNT_ADDRESS.test(readFileSync(file, "utf8")))
      .map((file) => relative(ROOT, file));

    expect(offenders).toEqual([]);
  });

  it("keeps the pilot password out of app source", () => {
    const offenders = sourceFiles(ROOT)
      .filter((file) => readFileSync(file, "utf8").includes(PILOT_PASSWORD))
      .map((file) => relative(ROOT, file));

    expect(offenders).toEqual([]);
  });
});
