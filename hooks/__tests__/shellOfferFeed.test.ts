import { coveredOfferHoldMs, offerYieldingSheetOpen, UNTIMED_OFFER_HOLD_MS } from "@/hooks/useShellOfferFeed";

// The hook's module reaches the sheets store, which imports the router; these are pure helpers.
jest.mock("expo-router", () => ({ router: { push: jest.fn(), back: jest.fn() } }));

/**
 * How long an offer found under a sheet keeps the sheets shut (gridgo-rider#248).
 * Read on the server's clock, like the countdown, and never longer than the offer lives.
 */
describe("coveredOfferHoldMs", () => {
  const now = Date.parse("2026-12-06T02:46:00.000Z");

  it("holds until the offer expires by the server's clock", () => {
    expect(coveredOfferHoldMs("2026-12-06T02:46:30.000Z", 0, now)).toBe(30_000);
    // The phone is 5 s slow: the server is already 5 s further along.
    expect(coveredOfferHoldMs("2026-12-06T02:46:30.000Z", 5_000, now)).toBe(25_000);
  });

  it("never goes below zero for an offer already gone", () => {
    expect(coveredOfferHoldMs("2026-12-06T02:45:00.000Z", 0, now)).toBe(0);
  });

  it("stands a fixed hold in for an untimed offer from an older API", () => {
    expect(coveredOfferHoldMs(null, 0, now)).toBe(UNTIMED_OFFER_HOLD_MS);
    expect(coveredOfferHoldMs("not a date", 0, now)).toBe(UNTIMED_OFFER_HOLD_MS);
  });
});

describe("offerYieldingSheetOpen", () => {
  it("watches while the update notice, the notifications explainer or a confirmation is up", () => {
    expect(offerYieldingSheetOpen({ updateSheet: true, pushPrompt: false, confirm: false })).toBe(true);
    expect(offerYieldingSheetOpen({ updateSheet: false, pushPrompt: true, confirm: false })).toBe(true);
    // Sign out or Clear notifications, still unanswered.
    expect(offerYieldingSheetOpen({ updateSheet: false, pushPrompt: false, confirm: true })).toBe(true);
    expect(offerYieldingSheetOpen({ updateSheet: false, pushPrompt: false, confirm: false })).toBe(false);
  });

  it("watches while a trip confirmation (Set off, Already packed) is up", () => {
    expect(offerYieldingSheetOpen({ updateSheet: false, pushPrompt: false, confirm: false, tripSheet: true })).toBe(true);
  });
});
