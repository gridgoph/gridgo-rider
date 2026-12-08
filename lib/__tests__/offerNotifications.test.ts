import { offerAlertsToDismiss, shadeOfferOrderId } from "@/lib/offerNotifications";

const foreign = (query: string) => `expo-notifications://foreign_notifications?${query}`;

describe("which job an alert in the shade offers", () => {
  it("reads the server's per-order tag from an Android row FCM drew", () => {
    expect(shadeOfferOrderId({ identifier: foreign("tag=dispatch-offer-ord_1&id=0"), data: {}, payload: undefined })).toBe("ord_1");
    expect(shadeOfferOrderId({ identifier: foreign("id=0&tag=dispatch-offer-ord_1"), data: {}, payload: undefined })).toBe("ord_1");
  });

  it("reads an iOS row by its payload, or by its collapse id", () => {
    expect(shadeOfferOrderId({ identifier: "x", data: null, payload: { type: "dispatch_available", orderId: "ord_2" } })).toBe("ord_2");
    expect(shadeOfferOrderId({ identifier: "dispatch-offer-ord_3", data: null, payload: undefined })).toBe("ord_3");
  });

  it("leaves alone anything that is not provably an offer", () => {
    // FCM's own tag on a server without the per-order tag.
    expect(shadeOfferOrderId({ identifier: foreign("tag=FCM-Notification%3A132951955&id=0"), data: {}, payload: undefined })).toBeNull();
    expect(shadeOfferOrderId({ identifier: foreign("tag=dispatch-offer-&id=0"), data: {}, payload: undefined })).toBeNull();
    expect(shadeOfferOrderId({ identifier: foreign("tag=%E0%A4%A&id=0"), data: {}, payload: undefined })).toBeNull();
    expect(shadeOfferOrderId({ identifier: "chat", data: { type: "order_message", orderId: "ord_1" }, payload: undefined })).toBeNull();
  });
});

describe("which alerts the map clears", () => {
  const row = (orderId: string) => ({ identifier: `dispatch-offer-${orderId}`, data: null, payload: undefined });

  it("clears the shown card's and the ended offers', keeping a live one not on screen", () => {
    expect(offerAlertsToDismiss([row("shown"), row("live"), row("ended")], ["shown", "live"], "shown")).toEqual([
      "dispatch-offer-shown",
      "dispatch-offer-ended",
    ]);
  });
});
