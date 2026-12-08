import { offerAlertsToDismiss, postedAtMs, shadeOfferOrderId } from "@/lib/offerNotifications";

const foreign = (query: string) => `expo-notifications://foreign_notifications?${query}`;

describe("which job an alert in the shade offers", () => {
  it("reads the server's per-order tag from an Android row FCM drew", () => {
    expect(shadeOfferOrderId({ identifier: foreign("tag=dispatch-offer-ord_1&id=0"), data: {}, payload: undefined, postedAt: null })).toBe("ord_1");
    expect(shadeOfferOrderId({ identifier: foreign("id=0&tag=dispatch-offer-ord_1"), data: {}, payload: undefined, postedAt: null })).toBe("ord_1");
  });

  it("reads an iOS row by its payload, or by its collapse id", () => {
    expect(shadeOfferOrderId({ identifier: "x", data: null, payload: { type: "dispatch_available", orderId: "ord_2" }, postedAt: null })).toBe("ord_2");
    expect(shadeOfferOrderId({ identifier: "dispatch-offer-ord_3", data: null, payload: undefined, postedAt: null })).toBe("ord_3");
  });

  it("leaves alone anything that is not provably an offer", () => {
    // FCM's own tag on a server without the per-order tag.
    expect(shadeOfferOrderId({ identifier: foreign("tag=FCM-Notification%3A132951955&id=0"), data: {}, payload: undefined, postedAt: null })).toBeNull();
    expect(shadeOfferOrderId({ identifier: foreign("tag=dispatch-offer-&id=0"), data: {}, payload: undefined, postedAt: null })).toBeNull();
    expect(shadeOfferOrderId({ identifier: foreign("tag=%E0%A4%A&id=0"), data: {}, payload: undefined, postedAt: null })).toBeNull();
    expect(shadeOfferOrderId({ identifier: "chat", data: { type: "order_message", orderId: "ord_1" }, payload: undefined, postedAt: null })).toBeNull();
  });
});

describe("which alerts the map clears", () => {
  const row = (orderId: string, postedAt: number | null = 1_000) => ({ identifier: `dispatch-offer-${orderId}`, data: null, payload: undefined, postedAt });

  it("clears the shown card's and the ended offers', keeping a live one not on screen", () => {
    expect(offerAlertsToDismiss([row("shown"), row("live"), row("ended")], ["shown", "live"], "shown", 2_000)).toEqual([
      "dispatch-offer-shown",
      "dispatch-offer-ended",
    ]);
  });

  it("keeps a row the read cannot have seen, or whose post time is unknown", () => {
    expect(offerAlertsToDismiss([row("ended", 3_000), row("shown", 3_000), row("other", null)], [], "shown", 2_000)).toEqual([]);
  });
});

describe("when the phone posted an alert", () => {
  it("is milliseconds on Android and seconds on iOS, as expo-notifications 57 reports them", () => {
    expect(postedAtMs(1_796_700_000_000, "android")).toBe(1_796_700_000_000);
    expect(postedAtMs(1_796_700_000, "ios")).toBe(1_796_700_000_000);
    expect(postedAtMs(undefined, "ios")).toBeNull();
    expect(postedAtMs(Number.NaN, "android")).toBeNull();
  });
});
