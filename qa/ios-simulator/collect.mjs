// Copies the named pictures out of an exported Xcode result, and nothing else.
// Usage: node collect.mjs <exported attachments> <output folder> <light|dark>
import { Buffer } from "node:buffer";
import { copyFileSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";

const [from, to, theme] = process.argv.slice(2);
// "phone" is Apple's Settings, showing which mode the simulator was in.
const REQUIRED = ["phone", "waiting", "sign-up"].map((screen) => `${screen}-${theme}`);
const ALLOWED = [...REQUIRED, `failure-${theme}`];
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const found = new Set();
for (const test of JSON.parse(readFileSync(join(from, "manifest.json"), "utf8"))) {
  for (const { exportedFileName, suggestedHumanReadableName } of test.attachments ?? []) {
    // Xcode appends an index and an identifier: "waiting-light_0_<id>.png".
    const name = ALLOWED.find((allowed) => new RegExp(`^${allowed}(_|\\.)`).test(suggestedHumanReadableName ?? ""));
    if (!name) continue;
    const source = join(from, basename(exportedFileName));
    if (!readFileSync(source).subarray(0, 8).equals(PNG)) continue;
    copyFileSync(source, join(to, `${name}.png`));
    found.add(name);
  }
}
const missing = REQUIRED.filter((name) => !found.has(name));
console.log(`Pictures: ${[...found].join(", ") || "none"}`);
if (missing.length) {
  console.log(`Missing: ${missing.join(", ")}`);
  process.exit(1);
}
