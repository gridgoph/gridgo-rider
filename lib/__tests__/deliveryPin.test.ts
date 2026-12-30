import type { DeliveryPin, Order } from "@/lib/api";
import { deliveryPinView, pinConfirmedAtLabel } from "@/lib/deliveryPin";
import { GRIDGO_OFFICE } from "@/lib/gridgoOffice";

const NOW = new Date("2026-10-15T08:00:00.000Z"); // 4:00 PM in Davao
const door = { lat: 7.0907, lng: 125.6146, label: "Lanang, blue gate" };

function pin(partial: Partial<DeliveryPin> = {}): DeliveryPin {
  return {
    version: 2,
    status: "confirmed",
    requestedAt: "2026-10-15T05:00:00.000Z",
    confirmedAt: "2026-10-15T06:14:00.000Z",
    point: door,
    notes: "Blue gate beside the pharmacy",
    receiverName: "Alex",
    changeUsed: false,
    ...partial,
  };
}

type PinOrder = Pick<Order, "cash" | "deliveryMilestones" | "deliveryPin" | "dropoffConfirmation" | "fulfillmentMode" | "dropoff">;
const order = (partial: Partial<PinOrder> = {}): PinOrder => ({
  fulfillmentMode: "delivery",
  dropoff: door,
  ...partial,
});

describe("the client's drop-off pin, as the rider reads it", () => {
  it("states a confirmation with its time, the receiver and the note", () => {
    expect(deliveryPinView(order({ deliveryPin: pin() }), NOW)).toEqual({
      status: "confirmed",
      title: "Client confirmed this pin",
      detail: "Confirmed 2:14 PM today",
      confirmedAt: "2:14 PM today",
      receiverName: "Alex",
      notes: "Blue gate beside the pharmacy",
      moved: false,
    });
  });

  it("leaves an unanswered prompt quiet and tells the rider the pin stands", () => {
    const view = deliveryPinView(
      order({ deliveryPin: pin({ status: "pending", canConfirm: true, confirmedAt: null, notes: "", receiverName: "" }) }),
      NOW,
    );
    expect(view).toMatchObject({
      status: "pending",
      title: "Client has not confirmed this pin yet",
      confirmedAt: null,
      receiverName: null,
      notes: null,
    });
    expect(view?.detail).toBe("They can still confirm while you ride. Deliver to the pin as shown.");
  });

  const pending = pin({ status: "pending", confirmedAt: null, canConfirm: true });
  const cash: Order["cash"] = { method: "cash", status: "due", version: 1, noShowWaitSeconds: 300 };
  const arrived: Order["deliveryMilestones"] = [
    { code: "arrived", label: "Arrived", status: "completed", at: NOW.toISOString() },
  ];

  it.each([
    ["cash collection at the door", { deliveryPin: pending, cash, deliveryMilestones: arrived }],
    ["cash before arrival despite canConfirm", { deliveryPin: pending, cash }],
    ["a prepaid order after arrival", { deliveryPin: pending, deliveryMilestones: arrived }],
    ["a closed confirmation window", { deliveryPin: { ...pending, canConfirm: false } }],
    ["an older response without canConfirm", { deliveryPin: pin({ status: "pending", confirmedAt: null }) }],
  ] as const)("keeps the pin without promising confirmation for %s", (_, fields) => {
    expect(deliveryPinView(order(fields), NOW)).toMatchObject({
      status: "pending",
      title: "Client has not confirmed this pin",
      detail: "Deliver to the pin as shown.",
    });
  });

  it("says when the client moved the pin before dispatch", () => {
    expect(deliveryPinView(order({ deliveryPin: pin({ changeUsed: true }) }), NOW)?.moved).toBe(true);
  });

  it("treats blank notes and receiver as none", () => {
    const view = deliveryPinView(order({ deliveryPin: pin({ notes: "   ", receiverName: " " }) }), NOW);
    expect(view?.notes).toBeNull();
    expect(view?.receiverName).toBeNull();
  });

  it("is honest about an order from before pin confirmation", () => {
    expect(deliveryPinView(order(), NOW)).toMatchObject({
      status: "none",
      title: "No pin confirmation on this order",
      detail: "An older order. Deliver to the address as shown.",
      receiverName: null,
      notes: null,
    });
  });

  it("keeps a confirmed answer from the earlier out-for-delivery flow", () => {
    const view = deliveryPinView(
      order({
        dropoffConfirmation: {
          status: "confirmed",
          requestedAt: "2026-10-14T05:00:00.000Z",
          answeredAt: "2026-10-14T05:09:00.000Z",
          point: door,
        },
      }),
      NOW,
    );
    expect(view).toMatchObject({ status: "confirmed", detail: "Confirmed Wed, Oct 14, 1:09 PM" });
  });

  it("has nothing to say about a job ending at GRIDGO Office", () => {
    expect(deliveryPinView(order({ fulfillmentMode: "pickup" }), NOW)).toBeNull();
    expect(
      deliveryPinView(order({ fulfillmentMode: null, dropoff: GRIDGO_OFFICE }), NOW),
    ).toBeNull();
  });

  it("shows receiver details for a confirmed door close to the office", () => {
    const point = { ...GRIDGO_OFFICE, lat: GRIDGO_OFFICE.lat + 0.0002, label: "North gate" };
    const job = order({ dropoff: point, deliveryPin: pin({ point, receiverName: "Front desk" }) });
    expect(deliveryPinView(job, NOW)).toMatchObject({
      status: "confirmed", receiverName: "Front desk", notes: "Blue gate beside the pharmacy",
    });
  });

  it("never prints an unreadable time", () => {
    expect(pinConfirmedAtLabel("not a date", NOW)).toBeNull();
    expect(deliveryPinView(order({ deliveryPin: pin({ confirmedAt: "nope" }) }), NOW)?.detail).toBeNull();
  });
});
