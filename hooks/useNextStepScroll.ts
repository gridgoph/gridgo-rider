import { useCallback, useEffect, useRef } from "react";
import type { LayoutChangeEvent } from "react-native";
import type { KeyboardAwareScrollViewRef } from "react-native-keyboard-controller";

import { spacing } from "@/constants/theme";

/** How long after the trigger the page keeps following the step as cards settle above it. */
export const NEXT_STEP_FOLLOW_MS = 3_000;

/** Where the page scrolls to put a step's top in view, with a little room above it. */
export function nextStepOffset(stepY: number): number {
  return Math.max(0, stepY - spacing.lg);
}

/**
 * Bring a form's next step into view each time `trigger` changes to a new
 * non-null value.
 *
 * Built for the delivery proof after the door photo (production test of
 * 10 December 2026): the system camera takes the app away, the receipt above
 * the photo hides until the job is read again, the page gets shorter and the
 * scroll lands at the top. When the receipt came back the rider was left
 * hunting for "I reminded the client", far below the fold.
 *
 * Each step that can be "next" is measured by `onLayout` on a direct child of
 * the form's content, so its `y` is its place in the scroll. `step` names the
 * one to show, read when the page moves. Every new measurement within
 * `NEXT_STEP_FOLLOW_MS` of the trigger scrolls again, because the cards above
 * it are still arriving; the rider's own drag ends that at once, so the page
 * never moves under a finger.
 */
export function useNextStepScroll<Step extends string>({
  trigger,
  step,
  reducedMotion = false,
}: {
  trigger: string | null;
  step: Step | null;
  reducedMotion?: boolean;
}) {
  const scrollRef = useRef<KeyboardAwareScrollViewRef>(null);
  const positions = useRef(new Map<Step, number>());
  const stepRef = useRef(step);
  const followUntil = useRef(0);
  useEffect(() => {
    stepRef.current = step;
  });

  const scroll = useCallback(() => {
    if (Date.now() > followUntil.current) return;
    const y = stepRef.current ? positions.current.get(stepRef.current) : undefined;
    if (y === undefined) return;
    scrollRef.current?.scrollTo({ y: nextStepOffset(y), animated: !reducedMotion });
  }, [reducedMotion]);

  useEffect(() => {
    if (!trigger) return;
    followUntil.current = Date.now() + NEXT_STEP_FOLLOW_MS;
    scroll();
  }, [trigger, scroll]);

  const layoutOf = useCallback(
    (key: Step) => (event: LayoutChangeEvent) => {
      positions.current.set(key, event.nativeEvent.layout.y);
      if (key === stepRef.current) scroll();
    },
    [scroll],
  );

  /** The rider has taken the page: stop following. */
  const release = useCallback(() => {
    followUntil.current = 0;
  }, []);

  return { scrollRef, layoutOf, release };
}
