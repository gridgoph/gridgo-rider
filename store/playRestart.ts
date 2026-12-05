import { create } from "zustand";

/**
 * The Play build's "Update ready — restart to finish" question, as app state
 * rather than a native alert (review of gridgo-rider#250).
 *
 * A native `Alert` cannot step aside: a job offer arriving under it waits
 * until the rider dismisses a dialog they did not ask for. Held here, the
 * question is drawn by `components/PlayRestartNotice.tsx`, which hides while
 * a job offer needs the screen and comes back after it. Same shape as
 * `Alert.alert`, so `hooks/usePlayUpdateCheck.ts` reads as it did.
 */
export type PlayRestartButton = { text: string; style?: "cancel" | "default"; onPress?: () => void };

type Prompt = { title: string; message: string; buttons: PlayRestartButton[] };

export const usePlayRestart = create<{ prompt: Prompt | null }>(() => ({ prompt: null }));

export function presentPlayRestart(title: string, message: string, buttons: PlayRestartButton[]): void {
  usePlayRestart.setState({ prompt: { title, message, buttons } });
}

/** The rider pressed one of the buttons: the question closes, then the button acts. */
export function answerPlayRestart(index: number): void {
  const prompt = usePlayRestart.getState().prompt;
  if (!prompt) return;
  usePlayRestart.setState({ prompt: null });
  prompt.buttons[index]?.onPress?.();
}

/** Test seam. */
export function resetPlayRestartForTests(): void {
  usePlayRestart.setState({ prompt: null });
}
