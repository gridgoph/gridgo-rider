import { act, renderHook } from "@testing-library/react-native";
import type { View } from "react-native";
import type { KeyboardAwareScrollViewRef } from "react-native-keyboard-controller";

import { spacing } from "@/constants/theme";
import {
  NEXT_STEP_FOLLOW_MAX_MS,
  NEXT_STEP_FOLLOW_MS,
  NEXT_STEP_SETTLE_MS,
  nextStepOffset,
  useNextStepScroll,
} from "@/hooks/useNextStepScroll";

/**
 * The delivery proof after the door photo (production test, 10 December
 * 2026): the page landed at the top and "I reminded the client" was far below
 * the fold. The step that follows is brought into view instead, and kept
 * there while the cards above it come back — until the rider moves the page.
 */

type Step = "evidence" | "reminder";
type Props = { trigger: string | null; step: Step | null; settling?: boolean };

const PHOTO = "file:///cache/delivery.jpg";

async function setup(initial: Props) {
  const scrollTo = jest.fn();
  // Where each step sits in the page body right now, as `measureLayout` reports it.
  const at = new Map<Step, number>();
  const content = {} as View;
  const hook = await renderHook((props: Props) => useNextStepScroll<Step>(props), { initialProps: initial });
  (hook.result.current.scrollRef as { current: unknown }).current = { scrollTo } as unknown as KeyboardAwareScrollViewRef;
  (hook.result.current.contentRef as { current: unknown }).current = content;
  for (const key of ["evidence", "reminder"] as const) {
    const node = {
      measureLayout: (relativeTo: View, onSuccess: (x: number, y: number) => void) => {
        expect(relativeTo).toBe(content);
        const y = at.get(key);
        if (y !== undefined) onSuccess(0, y);
      },
    } as unknown as View;
    hook.result.current.stepProps(key).ref(node);
  }
  /** A step lands at `y`: its own layout event, as on a phone. */
  const place = (key: Step, y: number) =>
    act(async () => {
      at.set(key, y);
      hook.result.current.stepProps(key).onLayout();
    });
  /**
   * A card above pushes the step to `y` without changing its size: on the web
   * only the page body's layout event fires.
   */
  const push = (key: Step, y: number) =>
    act(async () => {
      at.set(key, y);
      hook.result.current.onContentLayout();
    });
  const later = (ms: number) => jest.setSystemTime(Date.now() + ms);
  return { ...hook, scrollTo, place, push, later };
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
  const { place, scrollTo } = await setup({ trigger: null, step: "reminder" });
  await place("reminder", 1200);
  expect(scrollTo).not.toHaveBeenCalled();
});

it("brings the next step into view when the photo comes back, and again as the receipt returns above it", async () => {
  const { rerender, place, scrollTo } = await setup({ trigger: null, step: "reminder" });

  // Back from the camera: the receipt is hidden, so the reminder sits high.
  await rerender({ trigger: PHOTO, step: "reminder" });
  await place("reminder", 640);
  expect(scrollTo).toHaveBeenLastCalledWith({ y: nextStepOffset(640), animated: true });

  // The job is read again and the receipt comes back above it.
  await place("reminder", 2100);
  expect(scrollTo).toHaveBeenLastCalledWith({ y: nextStepOffset(2100), animated: true });
});

it("follows a step pushed down without changing size, which on the web fires only the page's layout", async () => {
  const { rerender, place, push, scrollTo } = await setup({ trigger: null, step: "reminder" });
  await rerender({ trigger: PHOTO, step: "reminder" });
  await place("reminder", 640);

  await push("reminder", 2100);
  expect(scrollTo).toHaveBeenLastCalledWith({ y: nextStepOffset(2100), animated: true });
});

it("follows the step the screen names, not one it measured on the way", async () => {
  const { rerender, place, scrollTo } = await setup({ trigger: null, step: "evidence" });
  await place("evidence", 900);
  await place("reminder", 1500);
  await rerender({ trigger: PHOTO, step: "evidence" });
  expect(scrollTo).toHaveBeenLastCalledWith({ y: nextStepOffset(900), animated: true });

  await place("reminder", 1600);
  expect(scrollTo).toHaveBeenLastCalledWith({ y: nextStepOffset(900), animated: true });
  expect(scrollTo).not.toHaveBeenCalledWith({ y: nextStepOffset(1600), animated: true });
});

it("stops following the moment the rider drags the page", async () => {
  const { result, rerender, place, scrollTo } = await setup({ trigger: null, step: "reminder", settling: true });
  await rerender({ trigger: PHOTO, step: "reminder", settling: true });
  await place("reminder", 640);
  expect(scrollTo).toHaveBeenCalledTimes(1);

  await act(async () => result.current.release());
  await place("reminder", 2100);
  // The receipt landing later does not bring the following back either.
  await rerender({ trigger: PHOTO, step: "reminder", settling: false });
  await place("reminder", 2200);
  expect(scrollTo).toHaveBeenCalledTimes(1);
});

it("stops following once the cards have had time to settle", async () => {
  const { rerender, place, later, scrollTo } = await setup({ trigger: null, step: "reminder" });
  await rerender({ trigger: PHOTO, step: "reminder" });
  await place("reminder", 640);
  expect(scrollTo).toHaveBeenCalledTimes(1);

  later(NEXT_STEP_FOLLOW_MS + 1);
  await place("reminder", 700);
  expect(scrollTo).toHaveBeenCalledTimes(1);
});

it("keeps following a receipt that takes longer than the fixed window, then stops once it has landed", async () => {
  // A slow phone on mobile data: the receipt is back 6 s after the photo.
  const { rerender, place, push, later, scrollTo } = await setup({ trigger: null, step: "reminder", settling: true });
  await rerender({ trigger: PHOTO, step: "reminder", settling: true });
  await place("reminder", 640);

  later(6_000);
  await rerender({ trigger: PHOTO, step: "reminder", settling: false });
  await push("reminder", 2100);
  expect(scrollTo).toHaveBeenLastCalledWith({ y: nextStepOffset(2100), animated: true });

  // Settled: a later change is the rider's page, not the follow's.
  later(NEXT_STEP_SETTLE_MS + 1);
  await push("reminder", 2400);
  expect(scrollTo).toHaveBeenCalledTimes(2);
});

it("stops following once the receipt has failed, after the card naming it has landed", async () => {
  const { rerender, place, push, later, scrollTo } = await setup({ trigger: null, step: "reminder", settling: true });
  await rerender({ trigger: PHOTO, step: "reminder", settling: true });
  await place("reminder", 640);

  // The read failed: the card says so (a short notice, not the receipt).
  later(8_000);
  await rerender({ trigger: PHOTO, step: "reminder", settling: false });
  await push("reminder", 820);
  expect(scrollTo).toHaveBeenLastCalledWith({ y: nextStepOffset(820), animated: true });

  later(NEXT_STEP_SETTLE_MS + 1);
  await push("reminder", 1900);
  expect(scrollTo).toHaveBeenCalledTimes(2);
});

it("never follows past the upper bound, even while the receipt is still on its way", async () => {
  const { rerender, place, push, later, scrollTo } = await setup({ trigger: null, step: "reminder", settling: true });
  await rerender({ trigger: PHOTO, step: "reminder", settling: true });
  await place("reminder", 640);

  later(NEXT_STEP_FOLLOW_MAX_MS - 1_000);
  await push("reminder", 700);
  expect(scrollTo).toHaveBeenCalledTimes(2);

  later(2_000);
  await push("reminder", 2100);
  await rerender({ trigger: PHOTO, step: "reminder", settling: false });
  await push("reminder", 2200);
  expect(scrollTo).toHaveBeenCalledTimes(2);
});

it("follows again for a retaken photo", async () => {
  const { result, rerender, place, scrollTo } = await setup({ trigger: null, step: "reminder" });
  await rerender({ trigger: PHOTO, step: "reminder" });
  await place("reminder", 640);
  await act(async () => result.current.release());

  await rerender({ trigger: null, step: "evidence" });
  await rerender({ trigger: "file:///cache/delivery-2.jpg", step: "reminder" });
  await place("reminder", 680);
  expect(scrollTo).toHaveBeenLastCalledWith({ y: nextStepOffset(680), animated: true });
});
