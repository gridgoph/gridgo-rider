import { redelivery } from "@/test/redelivery";
import { arrivalCopy, shouldAnnounceArrival } from "@/lib/arrival";
import { tripStepAction } from "@/lib/tripSteps";
import { GRIDGO_OFFICE } from "@/lib/gridgoOffice";
import type { Order } from "@/lib/api";
import * as api from "@/lib/api";
import { useActiveTrip } from "@/store/activeTrip";
import {
  isGridgoOfficePoint,
  nextStop,
  snapRouteOrigin,
  tripDestination,
  sharingAfterHandoff,
  sharingBeforeAccept,
  tripLocationAudience,
  tripShop,
} from "@/lib/tripNav";

const shop = { lat: 7.064, lng: 125.6085, label: "Lovis Printshop" };
const client = { lat: 7.047, lng: 125.586, label: "Matina Crossing" };

function order(partial: Partial<Order> = {}): Order {
  return {
    id: "ord_1",
    clientId: "user_client",
    supplierId: "user_supplier",
    riderId: "user_rider",
    state: "rider_assigned",
    productId: "prod_flyer",
    title: "Flyers",
    quantity: 100,
    size: "A5",
    material: "matte",
    deadline: null,
    address: client.label,
    zone: "davao_south",
    deliveryFeeMinor: 2500,
    subtotalMinor: 77000,
    totalMinor: 79500,
    downpaymentMinor: 59625,
    balanceMinor: 19875,
    paymentMethod: "qr_manual",
    paymentStatus: "authorized",
    promisedDate: null,
    artworkName: null,
    createdAt: "2026-08-01T00:00:00.000Z",
    updatedAt: "2026-08-01T00:00:00.000Z",
    timeline: [],
    pickup: shop,
    dropoff: client,
    fulfillmentMode: "delivery",
    ...partial,
  };
}

describe("tripShop / tripDestination", () => {
  it("sends the rider to the print shop first", () => {
    const stop = tripShop(order());
    expect(stop.kind).toBe("shop");
    expect(stop.point).toEqual({ lat: shop.lat, lng: shop.lng });
    expect(stop.navTitle).toBe("TO THE SHOP");
  });

  it("pins the client's door on a delivery job", () => {
    const stop = tripDestination(order());
    expect(stop.kind).toBe("client");
    expect(stop.point).toEqual({ lat: client.lat, lng: client.lng });
    expect(stop.navTitle).toBe("TO THE CLIENT");
  });

  it("pins GRIDGO Office when the client collects there", () => {
    const stop = tripDestination(order({ fulfillmentMode: "pickup", dropoff: null }));
    expect(stop.kind).toBe("office");
    expect(stop.point).toEqual({ lat: GRIDGO_OFFICE.lat, lng: GRIDGO_OFFICE.lng });
    expect(stop.label).toBe(GRIDGO_OFFICE.label);
    expect(stop.navTitle).toBe("TO GRIDGO OFFICE");
  });

  it("keeps the office-pin fallback for a legacy order with no mode", () => {
    const stop = tripDestination(
      order({
        fulfillmentMode: undefined,
        dropoff: { ...GRIDGO_OFFICE },
      }),
    );
    expect(stop.kind).toBe("office");
    expect(isGridgoOfficePoint(stop.point)).toBe(true);
  });
});

describe("nextStop", () => {
  it("is the shop while checks are still owed", () => {
    expect(nextStop(order({ state: "rider_assigned" }), "pickup_checks")?.kind).toBe("shop");
  });

  it("switches to the client once the package is with the rider", () => {
    expect(nextStop(order({ state: "picked_up" }), "start_delivery")?.kind).toBe("client");
    expect(nextStop(order({ state: "out_for_delivery" }), "delivery_proof")?.kind).toBe(
      "client",
    );
  });

  it("switches to GRIDGO Office after pickup on a collect job", () => {
    const collect = order({ fulfillmentMode: "pickup", dropoff: null, state: "picked_up" });
    expect(nextStop(collect, "start_delivery")?.kind).toBe("office");
  });
});

describe("snapRouteOrigin", () => {
  const here = { lat: 7.07, lng: 125.61 };

  it("does not invent an origin when GPS is missing", () => {
    expect(snapRouteOrigin(null, null)).toBeNull();
  });

  it("takes the first fix", () => {
    expect(snapRouteOrigin(here, null)).toEqual(here);
  });

  it("holds the origin still for a small GPS drift", () => {
    const drifted = { lat: here.lat + 0.0002, lng: here.lng };
    expect(snapRouteOrigin(drifted, here)).toEqual(here);
  });

  it("updates once the rider has actually moved", () => {
    const moved = { lat: here.lat + 0.002, lng: here.lng };
    expect(snapRouteOrigin(moved, here)).toEqual(moved);
  });
});

// The API projects the accepted destination into dropoff. Navigation must read
// that projection, never the immutable address or a requested review point.
describe("client drop-off confirmation", () => {
  const requestedAt = "2026-10-07T10:00:00Z";
  const moved = { lat: 7.06, lng: 125.59, label: "Confirmed meeting point" };

  it.each([client, moved])("navigates to the confirmed projection: %j", (point) => {
    const stop = nextStop(order({
      state: "out_for_delivery", dropoff: point,
      dropoffConfirmation: { status: "confirmed", requestedAt, answeredAt: requestedAt, point },
    }), "delivery_proof");
    expect(stop?.point).toEqual({ lat: point.lat, lng: point.lng });
    expect(stop?.label).toBe(point.label);
    expect(stop?.overline).toBe("NEXT STOP · CONFIRMED DROP-OFF");
  });

  it.each(["pending", "needs_review"] as const)("keeps the original destination for %s", (status) => {
    const stop = tripDestination(order({ dropoffConfirmation: { status, requestedAt, answeredAt: requestedAt } }));
    expect(stop.point).toEqual({ lat: client.lat, lng: client.lng });
    expect(stop.overline).toBe("NEXT STOP · CLIENT");
  });

  it("keeps office collection at the office", () => {
    expect(tripDestination(order({ fulfillmentMode: "pickup", dropoff: moved,
      dropoffConfirmation: { status: "confirmed", requestedAt, answeredAt: requestedAt, point: moved },
    })).point).toEqual({ lat: GRIDGO_OFFICE.lat, lng: GRIDGO_OFFICE.lng });
  });
});


it("replaces an open trip destination when live reconciliation reads a confirmed move", async () => {
  const before = order({ state: "out_for_delivery" });
  const point = { lat: 7.06, lng: 125.59, label: "Confirmed meeting point" };
  const after = order({ state: "out_for_delivery", dropoff: point,
    dropoffConfirmation: { status: "confirmed", point, requestedAt: "2026-10-07T10:00:00Z", answeredAt: "2026-10-07T10:01:00Z" },
  });
  const list = jest.spyOn(api, "listOrders").mockResolvedValueOnce([before]).mockResolvedValueOnce([after]);
  try {
    await useActiveTrip.getState().refresh("user_rider");
    expect(tripDestination(useActiveTrip.getState().order!).label).toBe(client.label);
    await useActiveTrip.getState().refresh("user_rider", "refresh");
    expect(tripDestination(useActiveTrip.getState().order!).point).toEqual({ lat: point.lat, lng: point.lng });
    expect(tripDestination(useActiveTrip.getState().order!).label).toBe(point.label);
  } finally {
    list.mockRestore();
    useActiveTrip.getState().clear();
  }
});

// docs/DELIVERY_PIN_API.md: the rider sees only the final pin; it is the stop.
describe("client delivery pin", () => {
  const pinPoint = { lat: 7.0907, lng: 125.6146, label: "Lanang, blue gate" };
  const pin = {
    version: 3, status: "confirmed" as const, requestedAt: "2026-10-15T05:00:00Z",
    confirmedAt: "2026-10-15T06:00:00Z", point: pinPoint, notes: "", receiverName: "Alex", changeUsed: true,
  };

  it("keeps explicit door delivery even at the office coordinates without a pin record", () => {
    const job = order({ fulfillmentMode: "delivery", dropoff: { ...GRIDGO_OFFICE, label: "Front desk" } });
    expect(tripDestination(job)).toMatchObject({ kind: "client", label: "Front desk" });
  });

  it.each(["delivery", undefined] as const)("keeps a confirmed client 22 m from the office, mode %s", (fulfillmentMode) => {
    const point = { lat: GRIDGO_OFFICE.lat + 0.0002, lng: GRIDGO_OFFICE.lng, label: "North gate" };
    const job = order({
      state: "out_for_delivery", fulfillmentMode, dropoff: point, deliveryPin: { ...pin, point },
    });
    expect(isGridgoOfficePoint(point)).toBe(true);
    const stop = nextStop(job, "delivery_proof")!;
    expect(stop).toMatchObject({
      kind: "client", point: { lat: point.lat, lng: point.lng }, label: "North gate",
      navTitle: "TO THE CLIENT", overline: "NEXT STOP · CONFIRMED DROP-OFF",
    });
    expect(shouldAnnounceArrival({
      stop, orderId: job.id, rider: point, accuracyMetres: 6, freshness: "live",
    })).toMatchObject({ inside: true, kind: "client", key: "ord_1:client", distanceMetres: 0 });
    expect(arrivalCopy(stop)).toMatchObject({
      question: "You've arrived at the client", consequence: "North gate. Hand the package to the client.",
    });
    expect(tripStepAction(job, "delivery_proof", "hand_over")).toMatchObject({ label: "Hand over and sign" });
  });

  it("uses the paid leg over the original shop and pin, including for a home printer", () => {
    const job = order({ ...redelivery, printerType: "home", deliveryPin: pin, dropoff: pinPoint });
    expect(tripShop(job)).toMatchObject({ kind: "office", cardKind: "pickup", label: "GRIDGO Office" });
    expect(tripDestination(job)).toMatchObject({
      kind: "client", cardKind: "dropoff", label: "Dropoff", point: { lat: 7.07, lng: 125.61 },
    });
  });

  it("navigates to the final pin and names the receiver", () => {
    const stop = nextStop(order({ state: "out_for_delivery", deliveryPin: pin }), "delivery_proof");
    expect(stop?.point).toEqual({ lat: pinPoint.lat, lng: pinPoint.lng });
    expect(stop?.label).toBe(pinPoint.label);
    expect(stop?.overline).toBe("NEXT STOP · CONFIRMED DROP-OFF");
    expect(stop?.heading).toBe("Hand the package to Alex");
  });

  it("still rides to an unconfirmed pin, without calling it confirmed", () => {
    const stop = tripDestination(order({
      dropoff: pinPoint, deliveryPin: { ...pin, status: "pending", confirmedAt: null, receiverName: "" },
    }));
    expect(stop.point).toEqual({ lat: pinPoint.lat, lng: pinPoint.lng });
    expect(stop.overline).toBe("NEXT STOP · CLIENT");
    expect(stop.heading).toBe("Hand the package to the client");
  });
});

it("names the location audience without changing the sharing window for office trips", () => {
  const hub = { fulfillmentMode: "pickup" as const };
  expect(tripLocationAudience({ ...hub, state: "rider_assigned" })).toBe("shop");
  for (const state of ["picked_up", "out_for_delivery"]) {
    expect(tripLocationAudience({ ...hub, state })).toBe("gridgo");
    expect(tripLocationAudience({ ...redelivery, state })).toBe("client");
    expect(tripLocationAudience({ fulfillmentMode: "delivery", dropoff: GRIDGO_OFFICE, state })).toBe("client");
  }
  expect(tripLocationAudience({ ...hub, state: "awaiting_collection" })).toBeNull();
});

it("says who sees the rider on each leg, before accepting and before the handoff", () => {
  const door = { fulfillmentMode: "delivery" as const };
  const hub = { fulfillmentMode: "pickup" as const };
  const toClient = "The shop can see your position until pickup, then the client until delivery. GRIDGO can see it throughout.";
  expect(sharingBeforeAccept(door)).toBe(toClient);
  expect(sharingBeforeAccept(redelivery)).toBe(toClient);
  // A client beside the office is still a door delivery.
  expect(sharingBeforeAccept({ ...door, dropoff: GRIDGO_OFFICE })).toBe(toClient);
  expect(sharingBeforeAccept(hub)).toBe("The shop and GRIDGO can see your position until pickup, then only GRIDGO until drop-off.");
  expect(sharingBeforeAccept({ ...door, printerType: "home" })).toMatch(/^The printer can see/);
  expect(sharingBeforeAccept({ ...hub, printerType: "home" })).toBe("The printer and GRIDGO can see your position until pickup, then only GRIDGO until drop-off.");
  expect(sharingAfterHandoff(door)).toMatch(/the client and GRIDGO can see your position until delivery/);
  expect(sharingAfterHandoff(redelivery)).toMatch(/the client and GRIDGO can see/);
  expect(sharingAfterHandoff(hub)).toMatch(/only GRIDGO can see/);
  expect(sharingAfterHandoff(hub)).not.toMatch(/client/);
});

it("names the whole group on a group door delivery, and never on an office drop-off", () => {
  const group = { groupOrder: { id: "grp_1", memberCount: 5, hostName: "Host" } };
  const door = { ...group, fulfillmentMode: "delivery" as const };
  const hub = { ...group, fulfillmentMode: "pickup" as const };
  expect(sharingBeforeAccept(door)).toBe("The shop can see your position until pickup, then the whole group until delivery. GRIDGO can see it throughout.");
  expect(sharingAfterHandoff(door)).toBe("Once this is signed, the whole group and GRIDGO can see your position until delivery.");
  expect(sharingBeforeAccept({ ...redelivery, ...group })).toMatch(/then the whole group until delivery/);
  for (const line of [sharingBeforeAccept(door), sharingAfterHandoff(door)]) expect(line).not.toMatch(/client|host/);
  expect(sharingBeforeAccept(hub)).toBe(sharingBeforeAccept({ fulfillmentMode: "pickup" }));
  expect(sharingAfterHandoff(hub)).toBe(sharingAfterHandoff({ fulfillmentMode: "pickup" }));
  // A field the app cannot read is an ordinary job, as everywhere else.
  expect(sharingAfterHandoff({ ...door, groupOrder: null })).toMatch(/the client/);
});
