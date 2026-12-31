import { render, screen } from "@testing-library/react-native";

import { JobTitle } from "@/components/JobTitle";

const CHIP = { label: "Check before you carry", tone: "info", icon: "clock" } as const;

async function renderAt(width: number, fontScale: number, chip: typeof CHIP | null = CHIP) {
  const dimensions = jest.spyOn(jest.requireActual("react-native"), "useWindowDimensions")
    .mockReturnValue({ width, height: 800, scale: 2, fontScale });
  try {
    await render(<JobTitle title="Stickers" chip={chip} />);
  } finally {
    dimensions.mockRestore();
  }
  return screen.getByText("Stickers");
}

describe("JobTitle", () => {
  it.each([360, 390])("gives the title its own line above the status at %i dp with doubled text", async (width) => {
    const title = await renderAt(width, 2);

    expect(title.parent?.props.className).not.toContain("flex-row");
    expect(title.props.className).toContain("text-h3");
    expect(title.props.numberOfLines).toBeUndefined();
    expect(title.props.maxFontSizeMultiplier).toBeUndefined();
    expect(screen.getByText("Check before you carry")).toBeTruthy();
  });

  it.each([360, 390, 1440])("keeps the status beside the title at %i dp with normal text", async (width) => {
    const title = await renderAt(width, 1);

    expect(title.parent?.props.className).toContain("flex-row");
    expect(title.props.className).toContain("flex-1");
    expect(screen.getByText("Check before you carry")).toBeTruthy();
  });

  it("shows the title alone when the job has no status to show", async () => {
    await renderAt(390, 2, null);

    expect(screen.queryByText("Check before you carry")).toBeNull();
  });
});
