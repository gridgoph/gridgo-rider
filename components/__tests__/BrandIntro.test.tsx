import { fireEvent, render, screen } from "@testing-library/react-native";
import { StyleSheet } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { BrandIntro } from "@/components/BrandIntro";
import { colors } from "@/constants/theme";
import { DesignPreview } from "@/hooks/useDesignPreview";

/**
 * The opening is motion, and motion is not what a test can read. What it can
 * hold is the contract around it: the app is named once, the launch line is
 * there to be read, and a tap gets past it — because an overlay that cannot be
 * dismissed is the one way this could keep someone out of the app.
 */

function renderIntro(onDone: () => void = jest.fn(), preview = false) {
  return render(
    <SafeAreaProvider
      initialMetrics={{
        frame: { x: 0, y: 0, width: 390, height: 844 },
        insets: { top: 47, left: 0, right: 0, bottom: 34 },
      }}
    >
      <DesignPreview.Provider value={preview}><BrandIntro onDone={onDone} /></DesignPreview.Provider>
    </SafeAreaProvider>,
  );
}

describe("BrandIntro", () => {
  it("says who this is once, rather than spelling out the mark", async () => {
    await renderIntro();
    expect(screen.getByLabelText("GRIDGO Rider")).toBeTruthy();
  });

  it("carries the line the product opens on", async () => {
    await renderIntro();
    expect(screen.getByText("MAPPING THE FUTURE OF PRINTING")).toBeTruthy();
  });

  it("names which of the three apps just opened", async () => {
    await renderIntro();
    expect(screen.getByText("RIDER")).toBeTruthy();
  });

  it.each([false, true])("opens in two dark tones on yellow for every rider (preview: %s)", async (preview) => {
    const view = await renderIntro(jest.fn(), preview);
    const hidden = { includeHiddenElements: true };
    expect(screen.getByText(/^GRID/, hidden).props.className).toContain("text-action-yellow-on");
    for (const text of ["GO", "RIDER", "MAPPING THE FUTURE OF PRINTING"]) {
      expect(screen.getByText(text, hidden).props.className).toContain("text-action-yellow-on-muted");
    }
    const fills = view.container
      .queryAll((node) => node.type === "View")
      .map((node) => StyleSheet.flatten(node.props.style)?.backgroundColor);
    expect(fills).toContain(colors.light.brandLogo);
  });

  // Presses last: a second render in this file after one comes back empty
  // (see AGENTS.md on @testing-library/react-native 14 under React 19).
  it("hands the app over on a tap instead of holding the screen", async () => {
    const onDone = jest.fn();
    await renderIntro(onDone);

    fireEvent.press(screen.getByLabelText("GRIDGO Rider"));

    expect(onDone).toHaveBeenCalledTimes(1);
  });
});
