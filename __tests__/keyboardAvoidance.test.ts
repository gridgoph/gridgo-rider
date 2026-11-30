import { readdirSync, readFileSync, statSync } from "fs";
import { join } from "path";

/**
 * Every screen with a field keeps that field visible while it is typed.
 *
 * Enumerated rather than sampled, for the same reason `backAffordance` is: "the
 * keyboard covers the input" is a report that a spot check answers wrongly. The
 * captain saw it on two screens; it was on four, and a fifth added later would
 * have arrived broken in exactly the same way.
 *
 * What is asserted is the shape, not the behaviour — a soft keyboard is native
 * and Jest has none, so this cannot prove a field clears it. It proves the
 * screen is wired to the one mechanism that has been checked on a device, and
 * fails a screen that quietly goes back to the one that did not work.
 *
 * Why `KeyboardAvoidingView` is banned outright rather than tuned: with no
 * `behavior` it renders a plain `View`, and every call site here passed
 * `undefined` on Android. Even given one, it resizes a container and never
 * scrolls, and it cannot see a scroll view's content inset. `FormScroll` (which
 * documents the whole diagnosis) is the replacement.
 */

const ROOTS = ["app", "components"];
const SOURCE = /\.tsx$/;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return SOURCE.test(entry) ? [path] : [];
  });
}

const files = ROOTS.flatMap((root) => sourceFiles(join(__dirname, "..", root)));

/** Files that render a text field of their own. */
const withFields = files.filter((file) => /<TextInput\b/.test(readFileSync(file, "utf8")));

describe("a field a rider is typing into stays visible", () => {
  it("finds the screens that have fields", () => {
    // If this ever drops to zero the rest of the file passes vacuously.
    expect(withFields.length).toBeGreaterThan(0);
  });

  it("scrolls every screen that has a field with the keyboard-aware scroll", () => {
    // Field primitives do not own a viewport; their screen owns the scroll.
    // Every route that composes one is still enumerated independently here.
    const primitives = [
      "FormScroll.tsx",
      "PasswordField.tsx",
      "CodeField.tsx",
      "TextField.tsx",
      "PickupCountField.tsx",
      "HandoverCodeCard.tsx",
      // Its only caller owns the keyboard surface, checked below and in
      // SupportChatConversation-search.test.tsx against the rendered input.
      "ConversationDetails.tsx",
    ].map((name) => join("components", name));
    // Full-bleed map: the search sits at the top of the canvas. FormScroll
    // would own the map itself, which is the wrong viewport.
    // Chat: the message list is the viewport and the composer is pinned under
    // it. FormScroll only scrolls to a field inside it, so with the composer
    // outside, the keyboard came up over the newest messages (gridgo-client#128);
    // the column shrinks with the keyboard instead (see below).
    const overlays = [
      join("app", "(tabs)", "map.tsx"),
      join("components", "SupportChatConversation.tsx"),
      // The client conversation on a delivery: the same list-over-composer shape.
      join("components", "DeliveryChatConversation.tsx"),
    ];

    const offenders = withFields
      .filter((file) => !primitives.some((primitive) => file.endsWith(primitive)))
      .filter((file) => !overlays.some((overlay) => file.endsWith(overlay)))
      // A sign-up step's fields sit inside StepFrame, which scrolls them in FormScroll.
      .filter((file) => !/from "@\/components\/(FormScroll|apply\/StepFrame)"/.test(readFileSync(file, "utf8")));

    expect(offenders).toEqual([]);
  });

  it("keeps delivery code entry above the keyboard and action bar", () => {
    const source = readFileSync(join(__dirname, "..", "app", "trip", "delivery.tsx"), "utf8");
    expect(source).toMatch(/<FormScroll[^>]*stickyActionHeight=\{actionBarHeight\}/);
    expect(source).toMatch(/<StickyActionBar\s+onHeight=\{setActionBarHeight\}/);
    // The full-screen code prompt scrolls its field clear of the same bar.
    expect(source).toMatch(/<HandoverCodePrompt[^>]*stickyActionHeight=\{actionBarHeight\}/);
    const prompt = readFileSync(join(__dirname, "..", "components", "HandoverCodePrompt.tsx"), "utf8");
    expect(prompt).toMatch(/<FormScroll[^>]*stickyActionHeight=\{stickyActionHeight\}/);
  });

  it("keeps conversation details inside the chat's keyboard-aware caller", () => {
    const callers = files.filter((file) => /<ConversationDetails\b/.test(readFileSync(file, "utf8")));
    expect(callers).toEqual([join(__dirname, "..", "components", "SupportChatConversation.tsx")]);
    const source = readFileSync(callers[0], "utf8");
    expect(source).toMatch(/<KeyboardAvoidingView\b/);
    expect(source).toMatch(/from "react-native-keyboard-controller"/);
  });

  it("never reaches back for React Native's KeyboardAvoidingView", () => {
    // Rendered or imported, not merely named: `FormScroll` and the root layout
    // both explain in prose why this component was dropped, and that writing
    // is the point rather than a violation of it.
    const rendered = /<KeyboardAvoidingView\b/;
    const imported = /import\s*\{[^}]*\bKeyboardAvoidingView\b[^}]*\}\s*from\s*"react-native"/s;
    // `react-native-keyboard-controller` ships a component of the same name
    // that reads the keyboard frame from its own controller, so it does move
    // on edge-to-edge Android. A render backed by that import is not a reach
    // back to React Native's.
    const fromController =
      /import\s*\{[^}]*\bKeyboardAvoidingView\b[^}]*\}\s*from\s*"react-native-keyboard-controller"/s;

    const offenders = files.filter((file) => {
      const source = readFileSync(file, "utf8");
      if (imported.test(source)) return true;
      return rendered.test(source) && !fromController.test(source);
    });

    expect(offenders).toEqual([]);
  });

  it("mounts the keyboard provider once, at the root", () => {
    // Every one of these components reads the keyboard frame out of its
    // context. Without the provider they render and do nothing — no error, no
    // warning, which is the failure mode this whole file exists to catch.
    const layout = readFileSync(join(__dirname, "..", "app", "_layout.tsx"), "utf8");

    expect(layout).toMatch(/from "react-native-keyboard-controller"/);
    expect(layout).toMatch(/<KeyboardProvider>/);
  });

  it("lets a tap outside the field put the keyboard away", () => {
    // `handled` dismisses on a tap the page did not use, while still letting
    // the submit button take the first tap rather than spending it on a
    // dismiss. `never` would break the second half.
    const scroll = readFileSync(join(__dirname, "..", "components", "FormScroll.tsx"), "utf8");

    expect(scroll).toMatch(/keyboardShouldPersistTaps="handled"/);
  });

  it("keeps the pinned action reachable without dismissing the keyboard", () => {
    // The pickup escalation needs a sentence *and* the button that files it.
    const bar = readFileSync(join(__dirname, "..", "components", "StickyActionBar.tsx"), "utf8");

    expect(bar).toMatch(/<KeyboardStickyView/);
    // The bar's own height is fed back to the scroll, so a focused field clears
    // the bar as well as the keyboard.
    expect(bar).toMatch(/onHeight/);
  });
});
