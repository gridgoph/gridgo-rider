import { redelivery } from "@/test/redelivery";
import type { Order, WalletDelivery } from "@/lib/api";
import {
  deliveredAt,
  earningsDayLabel,
  isDeliveredState,
  isSameLocalDay,
  summariseEarnings,
} from "@/lib/riderEarnings";

const NOW = new Date("2026-08-10T14:00:00+08:00").getTime();

function order(patch: Partial<Order>): Order {
  return {
    id: "ord",
    clientId: "user_client",
    supplierId: "user_supplier",
    riderId: "user_rider",
    state: "completed",
    productId: "prod",
    title: "Flyers x500",
    quantity: 5,
    size: "A5",
    material: "matte",
    deadline: null,
    address: "Matina Crossing, Davao City",
    zone: "davao_south",
    subtotalMinor: 50_000,
    totalMinor: 60_000,
    downpaymentMinor: 45_000,
    balanceMinor: 15_000,
    deliveryFeeMinor: 10_000,
    paymentMethod: "qr_manual",
    paymentStatus: "paid",
    promisedDate: null,
    artworkName: null,
    createdAt: "2026-08-10T01:00:00+08:00",
    updatedAt: "2026-08-10T10:00:00+08:00",
    timeline: [],
    ...patch,
  };
}

describe("what a shift is worth", () => {
  it("counts only this rider's delivered jobs", () => {
    const summary = summariseEarnings(
      [
        order({ id: "mine", deliveryFeeMinor: 10_000 }),
        order({ id: "theirs", riderId: "user_other", deliveryFeeMinor: 99_000 }),
        order({ id: "in-flight", state: "out_for_delivery", deliveryFeeMinor: 88_000 }),
      ],
      "user_rider",
      NOW,
    );

    expect(summary.entries.map((e) => e.orderId)).toEqual(["mine"]);
    expect(summary.todayMinor).toBe(10_000);
    expect(summary.todayCount).toBe(1);
    expect(summary.allTimeMinor).toBe(10_000);
  });

  it("treats an accepted job as no income at all", () => {
    expect(isDeliveredState("rider_assigned")).toBe(false);
    expect(isDeliveredState("picked_up")).toBe(false);
    expect(isDeliveredState("delivered")).toBe(true);
    expect(isDeliveredState("issue_window_open")).toBe(true);
    expect(isDeliveredState("payout_released")).toBe(true);
  });

  it("separates today from the rest of the account", () => {
    const summary = summariseEarnings(
      [
        order({ id: "today", updatedAt: "2026-08-10T09:00:00+08:00", deliveryFeeMinor: 12_000 }),
        order({
          id: "yesterday",
          updatedAt: "2026-08-09T09:00:00+08:00",
          deliveryFeeMinor: 15_000,
        }),
      ],
      "user_rider",
      NOW,
    );

    expect(summary.todayMinor).toBe(12_000);
    expect(summary.allTimeMinor).toBe(27_000);
    // Newest first.
    expect(summary.entries.map((e) => e.orderId)).toEqual(["today", "yesterday"]);
  });

  it("counts the delivery fee and nothing else", () => {
    // Cash on delivery is gone, so there is no second number here any more —
    // the client's total is visible to this role but is not the rider's money
    // and never was. Only the fee reaches the summary.
    const summary = summariseEarnings(
      [order({ id: "job", totalMinor: 45_000, deliveryFeeMinor: 2_500 })],
      "user_rider",
      NOW,
    );

    expect(summary.todayMinor).toBe(2_500);
    expect(summary.allTimeMinor).toBe(2_500);
    expect(summary.entries[0].feeMinor).toBe(2_500);
  });

  it("sums the rider's share, not the gross fee, once the API splits it", () => {
    const summary = summariseEarnings(
      [
        order({
          id: "today",
          updatedAt: "2026-08-10T09:00:00+08:00",
          deliveryFeeMinor: 2_500,
          riderCommissionBps: 8_500,
          riderPayoutMinor: 2_125,
          platformDeliveryShareMinor: 375,
        }),
        order({
          id: "yesterday",
          updatedAt: "2026-08-09T09:00:00+08:00",
          deliveryFeeMinor: 10,
          riderCommissionBps: 8_500,
          riderPayoutMinor: 9,
          platformDeliveryShareMinor: 1,
        }),
      ],
      "user_rider",
      NOW,
    );

    expect(summary.todayMinor).toBe(2_125);
    expect(summary.allTimeMinor).toBe(2_134);
    expect(summary.split).toBe(true);
    expect(summary.entries[0]).toMatchObject({
      feeMinor: 2_125,
      deliveryFeeMinor: 2_500,
      detail: "85% of the ₱25.00 delivery fee",
    });
  });

  it("mixes split and pre-split orders, counting each pre-split fee whole", () => {
    // Orders committed before the split carry 10000 bps, or no split at all
    // on an older API. Both are the rider's in full.
    const summary = summariseEarnings(
      [
        order({ id: "split", deliveryFeeMinor: 2_500, riderCommissionBps: 8_500, riderPayoutMinor: 2_125 }),
        order({ id: "legacy", deliveryFeeMinor: 2_500, riderCommissionBps: 10_000, riderPayoutMinor: 2_500 }),
        order({ id: "old-api", deliveryFeeMinor: 5_000 }),
      ],
      "user_rider",
      NOW,
    );

    expect(summary.todayMinor).toBe(9_625);
    expect(summary.allTimeMinor).toBe(9_625);
    const byId = Object.fromEntries(summary.entries.map((e) => [e.orderId, e]));
    expect(byId.legacy.detail).toBeNull();
    expect(byId["old-api"]).toMatchObject({ feeMinor: 5_000, deliveryFeeMinor: 5_000, detail: null });
  });

  it("falls back to the gross fee when the API sends no split", () => {
    const summary = summariseEarnings(
      [order({ id: "job", deliveryFeeMinor: 2_500 })],
      "user_rider",
      NOW,
    );

    expect(summary.allTimeMinor).toBe(2_500);
    expect(summary.split).toBe(false);
    expect(summary.entries[0]).toMatchObject({ feeMinor: 2_500, detail: null });
  });

  it("is empty, not broken, when the rider has no id yet", () => {
    const summary = summariseEarnings([order({})], null, NOW);
    expect(summary.entries).toEqual([]);
    expect(summary.todayMinor).toBe(0);
    expect(summary.allTimeMinor).toBe(0);
  });

  it("dates a delivery from the timeline, not from a later edit", () => {
    const withTimeline = order({
      state: "completed",
      updatedAt: "2026-08-10T18:00:00+08:00",
      timeline: [
        { at: "2026-08-08T10:00:00+08:00", state: "delivered", by: "user_rider", note: "" },
        { at: "2026-08-10T18:00:00+08:00", state: "completed", by: "user_ops", note: "" },
      ],
    });

    expect(deliveredAt(withTimeline)).toBe("2026-08-08T10:00:00+08:00");
    // So it does not land in today's total two days later.
    expect(summariseEarnings([withTimeline], "user_rider", NOW).todayMinor).toBe(0);
  });
});

describe("saved delivery earnings", () => {
  const at = "2026-08-08T10:00:00+08:00";
  const saved: WalletDelivery = {
    orderId: "ord", completedAt: at, deliveryFeeMinor: 2500, riderPayoutMinor: 2125,
    riderCommissionBps: 8500, gridgoDeliveryShareMinor: 375, commissionFree: false,
    serviceFeeCustodyMinor: 0, shopDeductionCustodyMinor: 0,
  };
  const hub = order({ state: "awaiting_collection", fulfillmentMode: "pickup" });

  it("counts a hub drop once on its saved day even after collection", () => {
    for (const state of ["awaiting_collection", "issue_window_open", "completed"]) {
      const result = summariseEarnings([{ ...hub, state }], "user_rider", NOW, [saved, saved]);
      expect(result).toMatchObject({ todayMinor: 0, allTimeMinor: 2125 });
      expect(result.entries[0].dropoff).toMatch(/^GRIDGO Office/);
      expect(result.entries).toEqual([expect.objectContaining({ at, feeMinor: 2125, deliveryFeeMinor: 2500 })]);
    }
    expect(summariseEarnings([hub], "other", NOW, [saved]).entries).toEqual([]);
    expect(summariseEarnings([hub], "user_rider", NOW, [{ ...saved, riderPayoutMinor: 0 }]).allTimeMinor).toBe(0);
  });

  it("uses the proof or hub timeline before a later issue window outside the wallet page", () => {
    const collected = order({ timeline: [
      { at, state: "awaiting_collection", by: "user_rider", note: "" },
      { at: hub.updatedAt, state: "issue_window_open", by: "client", note: "" },
    ] });
    expect(summariseEarnings([hub], "user_rider", NOW).todayMinor).toBe(10000);
    expect(deliveredAt(collected)).toBe(at);
    expect(deliveredAt({ ...hub, deliveryEvidence: {
      recordedAt: at, riderId: "user_rider", fileId: "proof", evidenceType: "photo",
    } })).toBe(at);
  });

  it("keeps a cash return out of deliveries and counts only a completed second leg", () => {
    const returned = { ...hub, cash: redelivery.cash };
    const unpaid = { ...returned, cash: { ...returned.cash, status: "online_repayment_required" as const } };
    expect(summariseEarnings([unpaid], "user_rider", NOW).entries).toEqual([]);
    expect(summariseEarnings([returned], "user_rider", NOW).entries).toEqual([]);
    const second = order(redelivery);
    const row = { ...saved, redeliveryId: redelivery.activeTrip.id };
    expect(summariseEarnings([second], "user_rider", NOW, [row]).allTimeMinor).toBe(2125);
    expect(summariseEarnings([second], "user_rider", NOW).allTimeMinor).toBe(7120);
    const collected = order({ cash: { ...redelivery.cash, status: "collected" } });
    expect(summariseEarnings([collected], "user_rider", NOW, [saved]).allTimeMinor).toBe(2125);
  });
});

describe("dates a rider can read", () => {
  it("says Today and Yesterday before it says a date", () => {
    expect(earningsDayLabel("2026-08-10T09:00:00+08:00", NOW)).toBe("Today");
    expect(earningsDayLabel("2026-08-09T09:00:00+08:00", NOW)).toBe("Yesterday");
    expect(earningsDayLabel("2026-08-01T09:00:00+08:00", NOW)).toMatch(/Aug/);
  });

  it("survives a timestamp the server never wrote", () => {
    expect(earningsDayLabel("", NOW)).toBe("");
    expect(isSameLocalDay("not a date", NOW)).toBe(false);
  });
});
