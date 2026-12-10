import { useCallback, useEffect, useRef } from "react";
import type { View } from "react-native";
import type { KeyboardAwareScrollViewRef } from "react-native-keyboard-controller";

import { spacing } from "@/constants/theme";

/** How long after the trigger the page keeps following the step as cards settle above it. */
export const NEXT_STEP_FOLLOW_MS = 3_000;

/** Once nothing above is still on its way, how long its arrival may take to reach the layout. */
export const NEXT_STEP_SETTLE_MS = 1_000;

/**
 * The longest the page follows after the trigger, however long the cards
 * above take: a request that never answers must not keep moving the page.
 */
export const NEXT_STEP_FOLLOW_MAX_MS = 20_000;

/** Where the page scrolls to put a step's top in view, with a little room above it. */
export function nextStepOffset(stepY: number): number {
  return Math.max(0, stepY - spacing.lg);
}

/**
 * Bring a form's next step into view each time `trigger` changes to a new
 * non-null value, and keep it there while the cards above it settle.
 *
 * Built for the delivery proof after the door photo (production test of
 * 10 December 2026): the system camera takes the app away, the receipt above
 * the photo hides until the job is read again, the page gets shorter and the
 * scroll lands at the top. When the receipt came back the rider was left
 * hunting for "I reminded the client", far below the fold.
 *
 * The page follows for `NEXT_STEP_FOLLOW_MS` after the trigger, and beyond
 * that for as long as `settling` says a card above is still on its way (the
 * receipt, read again after the camera — on a slow phone or mobile data that
 * takes longer than any fixed window), plus `NEXT_STEP_SETTLE_MS` for it to
 * land. `NEXT_STEP_FOLLOW_MAX_MS` bounds it all. The rider's own drag ends it
 * at once, so the page never moves under a finger.
 *
 * Each step that can be "next" is a direct child of the form's content
 * (`stepProps`), and `contentRef` is that content. While following, every
 * layout change — the step's own, or the content's as a card above arrives —
 * measures the step against the content and scrolls again. Measuring rather
 * than trusting the step's `onLayout` matters on the web, where `onLayout`
 * fires only when a view changes size, not when it is pushed down.
 */
export function useNextStepScroll<Step extends string>({
  trigger,
  step,
  settling = false,
  reducedMotion = false,
}: {
  trigger: string | null;
  step: Step | null;
  /** A card above the step is still on its way, so the step has not found its place yet. */
  settling?: boolean;
  reducedMotion?: boolean;
}) {
  const scrollRef = useRef<KeyboardAwareScrollViewRef>(null);
  const contentRef = useRef<View>(null);
  const nodes = useRef(new Map<Step, View>());
  const stepRef = useRef(step);
  const settlingRef = useRef(settling);
  // When following ends without a card on its way, and when it ends regardless.
  const followUntil = useRef(0);
  const followCap = useRef(0);
  useEffect(() => {
    stepRef.current = step;
  });

  const following = useCallback(() => {
    const now = Date.now();
    if (now > followCap.current) return false;
    return settlingRef.current || now <= followUntil.current;
  }, []);

  const scroll = useCallback(() => {
    if (!following()) return;
    const key = stepRef.current;
    const node = key ? nodes.current.get(key) : undefined;
    const content = contentRef.current;
    if (!node || !content) return;
    node.measureLayout(
      content,
      (_x, y) => {
        // The answer is asynchronous: the rider may have taken the page meanwhile.
        if (!following() || stepRef.current !== key) return;
        scrollRef.current?.scrollTo({ y: nextStepOffset(y), animated: !reducedMotion });
      },
      () => undefined,
    );
  }, [following, reducedMotion]);

  useEffect(() => {
    if (!trigger) return;
    const now = Date.now();
    followUntil.current = now + NEXT_STEP_FOLLOW_MS;
    followCap.current = now + NEXT_STEP_FOLLOW_MAX_MS;
    scroll();
  }, [trigger, scroll]);

  // A card that stops being on its way still has to reach the layout.
  useEffect(() => {
    const was = settlingRef.current;
    settlingRef.current = settling;
    if (was && !settling && followCap.current > 0) {
      followUntil.current = Math.max(followUntil.current, Date.now() + NEXT_STEP_SETTLE_MS);
    }
  }, [settling]);

  // One stable ref callback per step, so a render does not detach and reattach it.
  const refs = useRef(new Map<Step, (node: View | null) => void>());
  const stepProps = useCallback(
    (key: Step) => {
      let ref = refs.current.get(key);
      if (!ref) {
        ref = (node: View | null) => {
          if (node) nodes.current.set(key, node);
          else nodes.current.delete(key);
        };
        refs.current.set(key, ref);
      }
      return { ref, onLayout: scroll };
    },
    [scroll],
  );

  /** The rider has taken the page: stop following. */
  const release = useCallback(() => {
    followUntil.current = 0;
    followCap.current = 0;
  }, []);

  return { scrollRef, contentRef, onContentLayout: scroll, stepProps, release };
}
