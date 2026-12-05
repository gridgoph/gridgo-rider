import { useNavigation, useRoute } from "expo-router";
import { useCallback, useEffect, useRef } from "react";

/**
 * Close this sheet — this route, once — and nothing else.
 *
 * `router.back()` pops whatever is on top when it runs. A sheet that steps
 * aside for a job offer (gridgo-rider#248) is closing while other things move:
 * an offer alert's tap can push the map above it, and the sheet's own
 * awaited work (the OS permission dialog, the update link) can finish after
 * it has already gone. A blind back then pops the offer's destination or the
 * rider's screen. So the exit names its own route: a targeted pop removes
 * this sheet wherever it is in the stack, does nothing once it is gone, and
 * runs at most once per presentation.
 */
export function useSheetExit(): { dismiss: () => void; isLeaving: () => boolean } {
  const navigation = useNavigation();
  const route = useRoute();
  const left = useRef(false);
  // Held, so `dismiss` is one stable function for the life of the sheet: an
  // effect that lists it never re-runs (and never re-runs its cleanup) on a render.
  const target = useRef({ navigation, key: route.key });
  useEffect(() => {
    target.current = { navigation, key: route.key };
  });

  // Dragged down, swiped back, or replaced: this presentation is over.
  useEffect(
    () => () => {
      left.current = true;
    },
    [],
  );

  const dismiss = useCallback(() => {
    if (left.current) return;
    left.current = true;
    const { navigation: nav, key } = target.current;
    const state = nav.getState();
    if (!state || !state.routes.some((entry) => entry.key === key)) return;
    // `StackActions.pop()` with a source: the stack removes exactly that route
    // (react-navigation's StackRouter, POP with `source` and `target`).
    nav.dispatch({ type: "POP", payload: { count: 1 }, source: key, target: state.key });
  }, []);

  const isLeaving = useCallback(() => left.current, []);

  return { dismiss, isLeaving };
}
