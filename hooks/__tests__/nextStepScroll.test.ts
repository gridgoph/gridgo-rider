import { act, renderHook } from "@testing-library/react-native";
import type { LayoutChangeEvent } from "react-native";
import type { KeyboardAwareScrollViewRef } from "react-native-keyboard-controller";

import { spacing } from "@/constants/theme";
import { NEXT_STEP_FOLLOW_MS, nextStepOffset, useNextStepScroll } from "@/hooks/useNextStepScroll";

/**
 * The delivery proof after the door photo (production test, 10 December
 * 2026): the page landed at the top and "I reminded the client" was far below
 * the fold. The step that follows is brought into view instead, and kept
 * there while the cards above it come back — until the rider moves the page.
 */

type Step = "evidence" | "reminder";

function layout(y: number): LayoutChangeEvent {
  return { nativeEvent: { layout: { x: 0, y, width: 358, height: 300 } } } as LayoutChangeEvent;
}

async function setup(initial: { trigger: string | null; step: Step | null }) {
  const scrollTo = jest.fn();
  const hook = await renderHook((props: { trigger: string | null; step: Step | null }) => useNextStepScroll<Step>(props), {
    initialProps: initial,
  });
  (hook.result.current.scrollRef as { current: unknown }).current = { scrollTo } as unknown as KeyboardAwareScrollViewRef;
  return { ...hook, scrollTo };
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(Date.parse("2026-12-10T14:23:00.000Z"));
});

afterEach(() => {
  jest.useRealTimers();
});

it("puts the step's top in view with a little room, never above the page", () => {
  expect(nextStepOffset(900)).toBe(900 - spacing.lg);
  expect(nextStepOffset(4)).toBe(0);
});

it("does not move the page before anything has been captured", async () => {
  const { result, scrollTo } = await setup({ trigger: null, step: "reminder" });
  await act(async () => result.current.layoutOf("reminder")(layout(1200)));
  expect(scrollTo).not.toHaveBeenCalled();
});

it("brings the next step into view when the photo comes back, and again as the receipt returns above it", async () => {
  const { result, rerender, scrollTo } = await setup({ trigger: null, step: "reminder" });

  // Back from the camera: the receipt is hidden, so the reminder sits high.
  await rerender({ trigger: "file:///cache/delivery.jpg", step: "reminder" });
  await act(async () => result.current.layoutOf("reminder")(layout(640)));
  expect(scrollTo).toHaveBeenLastCalledWith({ y: nextStepOffset(640), animated: true });

  // The job is read again and the receipt comes back above it.
  await act(async () => result.current.layoutOf("reminder")(layout(2100)));
  expect(scrollTo).toHaveBeenLastCalledWith({ y: nextStepOffset(2100), animated: true });
});

it("follows the step the screen names, not one it measured on the way", async () => {
  const { result, rerender, scrollTo } = await setup({ trigger: null, step: "evidence" });
  await act(async () => {
    result.current.layoutOf("evidence")(layout(900));
    result.current.layoutOf("reminder")(layout(1500));
  });
  await rerender({ trigger: "file:///cache/delivery.jpg", step: "evidence" });
  expect(scrollTo).toHaveBeenLastCalledWith({ y: nextStepOffset(900), animated: true });

  // Measuring another step does not move the page.
  scrollTo.mockClear();
  await act(async () => result.current.layoutOf("reminder")(layout(1600)));
  expect(scrollTo).not.toHaveBeenCalled();
});

it("stops following the moment the rider drags the page", async () => {
  const { result, rerender, scrollTo } = await setup({ trigger: null, step: "reminder" });
  await rerender({ trigger: "file:///cache/delivery.jpg", step: "reminder" });
  await act(async () => result.current.layoutOf("reminder")(layout(640)));
  expect(scrollTo).toHaveBeenCalledTimes(1);

  await act(async () => result.current.release());
  await act(async () => result.current.layoutOf("reminder")(layout(2100)));
  expect(scrollTo).toHaveBeenCalledTimes(1);
});

it("stops following once the cards have had time to settle", async () => {
  const { result, rerender, scrollTo } = await setup({ trigger: null, step: "reminder" });
  await rerender({ trigger: "file:///cache/delivery.jpg", step: "reminder" });
  await act(async () => result.current.layoutOf("reminder")(layout(640)));
  expect(scrollTo).toHaveBeenCalledTimes(1);

  jest.setSystemTime(Date.now() + NEXT_STEP_FOLLOW_MS + 1);
  await act(async () => result.current.layoutOf("reminder")(layout(700)));
  expect(scrollTo).toHaveBeenCalledTimes(1);
});

it("follows again for a retaken photo", async () => {
  const { result, rerender, scrollTo } = await setup({ trigger: null, step: "reminder" });
  await rerender({ trigger: "file:///cache/delivery.jpg", step: "reminder" });
  await act(async () => result.current.layoutOf("reminder")(layout(640)));
  await act(async () => result.current.release());

  await rerender({ trigger: null, step: "evidence" });
  await rerender({ trigger: "file:///cache/delivery-2.jpg", step: "reminder" });
  await act(async () => result.current.layoutOf("reminder")(layout(680)));
  expect(scrollTo).toHaveBeenLastCalledWith({ y: nextStepOffset(680), animated: true });
});
