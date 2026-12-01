import { create } from "zustand";

/**
 * A job-offer alert the rider tapped, while its offer is being opened.
 *
 * In memory only: an offer is someone else's live state with a 30-second
 * clock, and an alert tapped in a previous launch is no ask at all now.
 *
 * - `opening` — the tap is captured and the authorized offer read is under
 *   way. The map says "Opening your job offer…" instead of "Waiting for an
 *   offer", and the brand intro steps aside.
 * - `failed` — that read did not reach GRIDGO. Said plainly; the alert retries
 *   on the next live refresh, which puts this back to `opening`.
 * - `gone` — the read reached GRIDGO and the offer is no longer this rider's
 *   (timed out, or went to the next rider). The map says so kindly, once.
 *
 * The offer id here comes from the alert, which is not proof of anything: the
 * map shows a card only for an offer in the rider's own authorized read.
 */
export type OfferOpeningStatus = "opening" | "failed" | "gone";

type State = {
  orderId: string | null;
  status: OfferOpeningStatus | null;
  begin: (orderId: string) => void;
  settle: (status: Exclude<OfferOpeningStatus, "opening">) => void;
  clear: () => void;
};

export const useOfferOpening = create<State>((set) => ({
  orderId: null,
  status: null,
  begin: (orderId) => set({ orderId, status: "opening" }),
  settle: (status) => set((state) => (state.orderId ? { status } : state)),
  clear: () => set({ orderId: null, status: null }),
}));

/** Whether an alert-opened offer is still being opened or retried. */
export function isOpeningOffer(status: OfferOpeningStatus | null): boolean {
  return status === "opening" || status === "failed";
}
