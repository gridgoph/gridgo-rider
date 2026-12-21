import { render, screen } from "@testing-library/react-native";

import { PickupCountField } from "../PickupCountField";
import type { PickupCountItem } from "@/lib/api";

const item = { lineItemId: "line_1", itemName: "Tarpaulin 3x6 ft, matte, with eyelets on every corner", expectedQuantity: 200 } as PickupCountItem;

type Node = { parent: Node | null; children: unknown[]; props: Record<string, unknown> };

/** Each ancestor's className and this node's index under it, root last. */
function placement(node: Node) {
  const out: string[] = [];
  let child: Node = node;
  let up = node.parent;
  while (up) {
    out.push(`${String(up.props.className ?? "")}#${up.children.indexOf(child)}`);
    child = up;
    up = up.parent;
  }
  return out;
}

const field = () => screen.getByLabelText(/Pieces counted of Tarpaulin/) as unknown as Node;

/*
 * Astra full-order QA: a wrong count's verdict hung below a vertically centred
 * field, so with Gboard open (the controller scrolls only the focused field,
 * plus the caret gap, above the keys) it stayed hidden until the keyboard was
 * dismissed. Review of the first fix: the field must not move when the first
 * digit makes the verdict appear, either. The verdict has a reserved line
 * above the field, held by an invisible stand-in until there is a verdict.
 */
it("draws a wrong count's verdict on the line above the field", async () => {
  await render(<PickupCountField item={item} counted={180} onChange={() => {}} />);
  const slot = screen.getByTestId("count-verdict-slot") as unknown as Node;
  expect(screen.getByText(/20 short/i)).toBeTruthy();
  expect(screen.queryByTestId("count-verdict-placeholder")).toBeNull();

  // Same column, slot first.
  const column = slot.parent!;
  const fieldBranch = column.children.findIndex((child) => {
    for (let n: Node | null = field(); n; n = n.parent) if (n === child) return true;
    return false;
  });
  expect(column.children.indexOf(slot)).toBeLessThan(fieldBranch);
  expect(String(column.props.className)).not.toContain("flex-row");
});

it("keeps the field where it was when the first digit brings the verdict", async () => {
  const view = await render(<PickupCountField item={item} counted={null} onChange={() => {}} />);
  const before = placement(field());
  // The verdict's line is already held, hidden from sight and from a screen reader.
  const stand = screen.getByTestId("count-verdict-placeholder", { includeHiddenElements: true });
  expect(stand.props.style).toEqual({ opacity: 0 });
  expect(stand.props.importantForAccessibility).toBe("no-hide-descendants");

  await view.rerender(<PickupCountField item={item} counted={180} onChange={() => {}} />);
  expect(screen.getByText(/20 short/i)).toBeTruthy();
  expect(placement(field())).toEqual(before);
});

it("gives the count the row's whole width, so four digits and the placeholder fit", async () => {
  await render(<PickupCountField item={item} counted={2700} onChange={() => {}} />);
  const classes = String(field().props.className).split(/\s+/);
  expect(classes).toContain("w-full");
  // No fixed box: a fixed width clipped "2700" and "Count" at 2x text.
  expect(classes).not.toContain("w-28");
  expect(classes).not.toContain("h-14");
});
