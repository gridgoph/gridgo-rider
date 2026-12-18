import { render, screen } from "@testing-library/react-native";

import { PassedChecksSummary, passedCheckColumns } from "../PassedChecksSummary";
import { pickupChecksFor } from "@/lib/pickupChecklist";

/*
 * Astra full-order QA: on the packed-photo step "Specification matches" and
 * "Box and wrap ready" ended in an ellipsis even at 1x, in a half-width
 * column. The card is what the shop signs under, so every label is drawn in
 * full and wraps instead.
 */
it.each(["rider_packs", null] as const)("draws every passed check in full, wrapping (%s)", async (flow) => {
  await render(<PassedChecksSummary flow={flow} checkedAt="2:14 PM" />);
  for (const check of pickupChecksFor(flow)) {
    const label = screen.getByText(check.label);
    expect(label.props.numberOfLines).toBeUndefined();
    expect(label.props.ellipsizeMode).toBeUndefined();
  }
  if (flow === "rider_packs") {
    expect(screen.getByText("Specification matches")).toBeTruthy();
    expect(screen.getByText("Box and wrap ready")).toBeTruthy();
  }
});

it("stacks the six in one column when large text leaves no room for two", () => {
  expect(passedCheckColumns(360, 1)).toBe(2);
  expect(passedCheckColumns(320, 1)).toBe(2);
  // 1.35x on 320 split "Specification" mid-word in a half-width column.
  expect(passedCheckColumns(320, 1.35)).toBe(1);
  expect(passedCheckColumns(360, 1.35)).toBe(1);
  expect(passedCheckColumns(360, 2)).toBe(1);
  expect(passedCheckColumns(412, 1.15)).toBe(2);
  expect(passedCheckColumns(360, 0)).toBe(2);
});
