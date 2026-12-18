import { readFileSync, readdirSync, statSync } from "fs";
import { join } from "path";

import { PACKAGE_PAPER_RULE, checkDefinition, pickupCheckGroups } from "@/lib/pickupChecklist";

/*
 * One rule in both apps (6 Dec, what paper goes in the package): no shop
 * invoice or shop receipt ever goes in the parcel, and the shop keeps it for
 * GRIDGO. No GRIDGO app or dashboard prints an order slip or label to travel
 * with the parcel, so nothing printed goes in, and the rider's documentation
 * check says exactly what the shop's handover sheet says.
 *
 * `title` and `rule` are pinned verbatim in gridgo-supplier's
 * `__tests__/packagePaperParity.test.ts` against `PACKAGE_INVOICE_REMINDER`;
 * `keep` is the same instruction said to the shop there ("Keep your invoice
 * or receipt for GRIDGO"). Change both repositories together.
 */
const SHARED = {
  title: "No invoice or receipt in the package",
  rule: "Nothing printed goes in the package.",
  keep: "The shop keeps its invoice or receipt for GRIDGO.",
};

it("words the package rule exactly as the shop's handover sheet does", () => {
  expect(PACKAGE_PAPER_RULE).toEqual(SHARED);
});

it.each(["rider_packs", null] as const)("makes the documentation check that rule (%s)", (flow) => {
  const check = checkDefinition("documentation", flow);
  expect(check.label).toBe(SHARED.title);
  expect(check.verify).toBe(`${SHARED.rule} ${SHARED.keep}`);
  expect(check.failure).toBe("there is a shop invoice or receipt in the package");
});

it.each(["rider_packs", null] as const)("never asks for paper the apps do not print (%s)", (flow) => {
  const words = [
    ...["documentation", "specification_match"].map((code) => {
      const check = checkDefinition(code as "documentation", flow);
      return `${check.label} ${check.verify} ${check.failure}`;
    }),
    ...pickupCheckGroups(flow).map((group) => `${group.title} ${group.detail}`),
  ].join("\n");
  expect(words).not.toMatch(/order slip|delivery receipt|paperwork|invoice or order slip/i);
});

/** Rider copy in source, tests aside. */
function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (name === "__tests__" || name === "node_modules") return [];
    if (statSync(path).isDirectory()) return sources(path);
    return /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

// Comments included: "paperwork" anywhere in rider source is how stale copy
// (the onboarding slide's list of the six checks) slipped past a narrower scan.
it("tells no rider about paperwork, or to put or photograph an order slip or label with the parcel", () => {
  const root = join(__dirname, "..");
  const offenders = ["app", "components", "lib", "data"]
    .flatMap((dir) => sources(join(root, dir)))
    .filter((path) => /order slip|slip or label|paperwork/i.test(readFileSync(path, "utf8")));
  expect(offenders).toEqual([]);
});
