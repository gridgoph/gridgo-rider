import { create } from "zustand";

import type { Order } from "@/lib/api";
import { offerIdOf } from "@/lib/dispatchOffer";

/**
 * A live job offer, as far as the rest of the app needs to know about one.
 *
 * An offer is the one thing in this app with somebody else's clock on it: it
 * times out on the server and goes to the next rider. So it is always visible
 * and answerable — no update, explainer or other notice opens over it, and one
 * already open steps aside when an offer arrives (gridgo-rider#248). The rule
 * is about visibility only: nothing here touches the offer's timing.
 *
 * - `shownId` — the offer the map is drawing right now. Sheets hold while it
 *   is set; the map clears it when the offer leaves.
 * - `shellShownId` — the offer the app-shell overlay is drawing instead, on
 *   any other tab or screen (`components/ShellOffer.tsx`).
 * - `mapFocused` — whether the map is the screen in front. The shell reads
 *   and draws offers only while it is not, so there is never a second card.
 * - `answered` — offers this rider has accepted or declined, by reservation.
 *   Every surface leaves them off, so an answered offer can never come back
 *   from a snapshot or a read that was already on its way.
 * - `covered` — an offer `hooks/useShellOfferFeed.ts` found while a sheet
 *   covered the map. The sheet sees it and steps aside; the map then shows the
 *   offer, or, when it has run out meanwhile, says so plainly instead of
 *   saying nothing. `readSentAt` is when the read that found it left, so the
 *   map decides only on a read at least that new. Once its clock has run out
 *   it is `lapsed`: it holds no sheet any more, but the map still owes the
 *   rider the sentence about it the next time it is in front.
 *
 * In memory only: an offer is someone else's live state with its own countdown.
 */
export type CoveredOffer = {
  orderId: string;
  expiresAt: string | null;
  readSentAt: number;
  /** Phone-clock milliseconds, from when it was found, until it stops holding sheets. */
  holdMs: number;
  lapsed?: boolean;
};

/**
 * What the rider is told about an offer that left without an answer. Only
 * what is known: the deadline says it timed out; who has the job next is not
 * known here — the rotation may have moved on, or run out — so it is not said.
 */
export const OFFER_LEFT_COPY = {
  timedOut: "That offer timed out.",
  gone: "That offer is no longer available.",
} as const;

/** The same, for an offer that arrived under a sheet and is not on screen now. */
export const COVERED_OFFER_COPY = {
  timedOut: "A job offer came in while another screen was open, and it timed out before you saw it.",
  gone: "A job offer came in while another screen was open, and it is no longer available.",
} as const;

type State = {
  /**
   * The app has just launched or come back to the front for a rider waiting
   * for work, and no offer read has answered since. Sheets wait for that
   * answer — briefly, `OFFER_CHECK_LIMIT_MS` at most — so none can open in
   * the moment before an already-live offer is known.
   */
  checking: boolean;
  answered: ReadonlySet<string>;
  shownId: string | null;
  shellShownId: string | null;
  mapFocused: boolean;
  covered: CoveredOffer | null;
};

const INITIAL: State = { checking: false, answered: new Set(), shownId: null, shellShownId: null, mapFocused: false, covered: null };

export const useLiveOffer = create<State>(() => INITIAL);

/** The longest sheets wait on the first offer read after launch or resume. */
export const OFFER_CHECK_LIMIT_MS = 8_000;

/*
  Which launch or return to the front the hold belongs to. Only a read that
  left after it, for the same rider, can end it: an answer to a read that was
  already in flight before the phone came back describes a moment the rider
  was not looking (review of gridgo-rider#250).
*/
let checkEpoch = 0;
let checkUserId: string | null = null;

export type OfferCheckMark = { epoch: number; userId: string | null };

export function beginOfferCheck(userId: string | null): void {
  checkEpoch += 1;
  checkUserId = userId;
  if (!useLiveOffer.getState().checking) useLiveOffer.setState({ checking: true });
}

/** Taken when a read leaves; hand it back with the answer. */
export function offerCheckMark(userId: string | null): OfferCheckMark {
  return { epoch: checkEpoch, userId };
}

/** A read has answered: it ends the hold only if it left after the hold began, for the same rider. */
export function offerCheckAnswered(mark: OfferCheckMark): void {
  if (mark.epoch !== checkEpoch || mark.userId !== checkUserId) return;
  endOfferCheck();
}

/** The hold's time limit, or nobody waiting for work any more. */
export function endOfferCheck(): void {
  if (useLiveOffer.getState().checking) useLiveOffer.setState({ checking: false });
}

/** An offer's identity for answering it: its reservation, which a re-offer of the same order does not share. */
export function offerKey(order: Order): string {
  return offerIdOf(order) ?? order.id;
}

export function noteOfferAnswered(order: Order): void {
  const key = offerKey(order);
  const { answered } = useLiveOffer.getState();
  if (!answered.has(key)) useLiveOffer.setState({ answered: new Set(answered).add(key) });
}

export function offerAnswered(answered: ReadonlySet<string>, order: Order): boolean {
  return answered.has(offerKey(order));
}

/** The offers no surface may draw again. */
export function withoutAnswered(offers: readonly Order[], answered: ReadonlySet<string>): Order[] {
  return answered.size ? offers.filter((order) => !answered.has(offerKey(order))) : [...offers];
}

export function setMapFocused(focused: boolean): void {
  if (useLiveOffer.getState().mapFocused !== focused) useLiveOffer.setState({ mapFocused: focused });
}

export function setShellShownOffer(orderId: string | null): void {
  if (useLiveOffer.getState().shellShownId !== orderId) useLiveOffer.setState({ shellShownId: orderId });
}

export function setShownOffer(orderId: string | null): void {
  if (useLiveOffer.getState().shownId !== orderId) useLiveOffer.setState({ shownId: orderId });
}

export function offerArrivedWhileCovered(offer: CoveredOffer): void {
  if (useLiveOffer.getState().covered?.orderId === offer.orderId) return;
  useLiveOffer.setState({ covered: offer });
}

/** The covered offer's clock has run out; it no longer holds a sheet. */
export function lapseCoveredOffer(orderId: string): void {
  const covered = useLiveOffer.getState().covered;
  if (covered?.orderId === orderId && !covered.lapsed) useLiveOffer.setState({ covered: { ...covered, lapsed: true } });
}

/** Forget the covered offer — only the one named, when a name is given. */
export function clearCoveredOffer(orderId?: string): void {
  const covered = useLiveOffer.getState().covered;
  if (covered && (orderId === undefined || covered.orderId === orderId)) useLiveOffer.setState({ covered: null });
}

/** An offer found under a sheet whose clock may still be running: the sheet steps aside. */
export function offerArriving(state: State): boolean {
  return state.covered != null && !state.covered.lapsed;
}

/** Whether a sheet must stay shut: an offer is up, on its way to the screen, or not yet known after a launch or resume. */
export function offerNeedsTheScreen(state: State): boolean {
  return state.checking || state.shownId != null || state.shellShownId != null || offerArriving(state);
}

/** Test seam. */
export function resetLiveOfferForTests(): void {
  useLiveOffer.setState(INITIAL);
  checkEpoch = 0;
  checkUserId = null;
}
