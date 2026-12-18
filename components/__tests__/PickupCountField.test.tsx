import { render, screen } from "@testing-library/react-native";

import { PickupCountField } from "../PickupCountField";
import type { PickupCountItem } from "@/lib/api";

const item = { lineItemId: "line_1", itemName: "Tarpaulin 3x6 ft, matte, with eyelets on every corner", expectedQuantity: 200 } as PickupCountItem;

/*
 * Astra full-order QA: a wrong count's verdict hung below a vertically centred
 * field, so with Gboard open (the controller scrolls only the focused field,
 * plus the caret gap, above the keys) it stayed hidden until the keyboard was
 * dismissed. The verdict and the field now share one wrapping row, verdict
 * first: side by side when there is room, and the field wraps under the
 * verdict when there is not. Never verdict below field.
 */
function ancestors(node: { parent: unknown } | null) {
  const chain: unknown[] = [];
  let up = node?.parent as { parent: unknown } | null;
  while (up) {
    chain.push(up);
    up = up.parent as { parent: unknown } | null;
  }
  return chain;
}

it("puts a wrong count's verdict beside or above the field, never below it", async () => {
  await render(<PickupCountField item={item} counted={180} onChange={() => {}} />);
  const field = screen.getByLabelText(/Pieces counted of Tarpaulin/);
  const verdict = screen.getByText(/20 short/i);

  // The nearest row holding both is a wrapping row, so the field (not the
  // verdict) is what moves to a new line.
  const fieldChain = ancestors(field);
  const shared = ancestors(verdict).find((node) => fieldChain.includes(node)) as {
    props: { className?: string };
    children: unknown[];
  };
  const rowClass = String(shared.props.className);
  expect(rowClass).toContain("flex-row");
  expect(rowClass).toContain("flex-wrap");
  expect(rowClass).toContain("items-center");

  // Verdict first in that row: on a wrap it lands above the field.
  const branchOf = (chain: unknown[], self: unknown) =>
    shared.children.findIndex((child) => child === self || chain.includes(child));
  expect(branchOf(ancestors(verdict), verdict)).toBeLessThan(branchOf(fieldChain, field));
});
