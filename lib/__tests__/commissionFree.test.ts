import type { WalletDelivery } from "@/lib/api";
import {
  afterFreeWeekNote,
  calendarDateLabel,
  freeDeliveriesByOrder,
  freeUntilLabel,
  freeWeekCard,
  manilaDateLabel,
} from "@/lib/commissionFree";
import type { CommissionFree } from "@/lib/riderOnboarding";

const active: CommissionFree = {
  enabled: true,
  state: "active",
  commissionFreeStartDate: "2026-11-27",
  commissionFreeEndDate: "2026-12-04T15:59:59.999Z",
  totalDays: 7,
  day: 1,
  riderCommissionBps: 10_000,
};

const before: CommissionFree = {
  enabled: true,
  state: "before_first_delivery",
  commissionFreeStartDate: null,
  commissionFreeEndDate: null,
  totalDays: 7,
  day: 0,
};

function delivery(patch: Partial<WalletDelivery> & Pick<WalletDelivery, "orderId">): WalletDelivery {
  return {
    completedAt: "2026-11-27T08:20:00.000Z",
    deliveryFeeMinor: 14_900,
    riderCommissionBps: 10_000,
    riderPayoutMinor: 14_900,
    gridgoDeliveryShareMinor: 0,
    commissionFree: true,
    serviceFeeCustodyMinor: 0,
    shopDeductionCustodyMinor: 0,
    ...patch,
  };
}

describe("commission-free dates", () => {
  it("reads the end as 11:59 PM on the Manila date, not the UTC one", () => {
    expect(freeUntilLabel("2026-12-04T15:59:59.999Z")).toBe("Dec 4, 11:59 PM");
    expect(manilaDateLabel("2026-12-04T15:59:59.999Z")).toBe("Dec 4");
    expect(calendarDateLabel("2026-11-27")).toBe("Nov 27");
    expect(freeUntilLabel("not a date")).toBe("");
  });
});

describe("freeWeekCard", () => {
  it("shows nothing while a Super Admin has the period off, whatever the dates say", () => {
    expect(freeWeekCard({ ...active, enabled: false })).toBeNull();
    expect(freeWeekCard({ ...before, enabled: false })).toBeNull();
    expect(freeWeekCard(null)).toBeNull();
  });

  it("active: the day the server counted, the end, one lit segment per day reached", () => {
    expect(freeWeekCard(active)).toEqual({
      state: "active",
      dayLabel: "Day 1 of 7",
      title: "You keep 100% until Dec 4, 11:59 PM",
      segments: [true, false, false, false, false, false, false],
      footer: "Started Nov 27, your first delivery.",
    });
    expect(freeWeekCard({ ...active, day: 7 })?.segments.every(Boolean)).toBe(true);
    expect(freeWeekCard({ ...active, day: 9 })?.dayLabel).toBe("Day 7 of 7");
  });

  it("before the first delivery: the promise and when it starts, nothing lit", () => {
    expect(freeWeekCard(before)).toEqual({
      state: "before_first_delivery",
      dayLabel: "7 days",
      title: "Keep 100% for your first 7 days",
      segments: [false, false, false, false, false, false, false],
      footer: "Your 7 days start on your first delivery.",
    });
  });

  it("ended: says when it ended and that the normal share is back", () => {
    const card = freeWeekCard({ ...active, state: "ended", day: 7, riderCommissionBps: 8_000 });
    expect(card?.dayLabel).toBe("Ended");
    expect(card?.title).toBe("Your commission-free week ended Dec 4, 11:59 PM");
    expect(card?.footer).toBe("The normal rider share applies to new deliveries.");
  });
});

describe("afterFreeWeekNote", () => {
  it("names the end date and the configured normal share while the week runs", () => {
    expect(afterFreeWeekNote(active, 8_000)).toBe(
      "After Dec 4, the normal 80% rider share applies. We'll remind you a day before.",
    );
  });

  it("drops the number rather than guess it", () => {
    expect(afterFreeWeekNote(active, null)).toBe(
      "After Dec 4, the normal rider share applies. We'll remind you a day before.",
    );
  });

  it("is silent before the first delivery, after the end, and while switched off", () => {
    expect(afterFreeWeekNote(before, 8_000)).toBeNull();
    expect(afterFreeWeekNote({ ...active, state: "ended" }, 8_000)).toBeNull();
    expect(afterFreeWeekNote({ ...active, enabled: false }, 8_000)).toBeNull();
  });
});

describe("freeDeliveriesByOrder", () => {
  it("keeps only rows the server marked free, and never a redelivery leg", () => {
    const rows = freeDeliveriesByOrder([
      delivery({ orderId: "o1" }),
      delivery({ orderId: "o2", commissionFree: false, riderCommissionBps: 8_000, gridgoDeliveryShareMinor: 2_980 }),
      delivery({ orderId: "o3", redeliveryId: "r1" }),
    ]);
    expect([...rows.keys()]).toEqual(["o1"]);
    expect(freeDeliveriesByOrder(undefined).size).toBe(0);
  });
});

describe("an offer during the commission-free week (6 Dec end-to-end test, shot 183)", () => {
  const { offerPayLines } = jest.requireActual<typeof import("@/lib/commissionFree")>("@/lib/commissionFree");
  const offer = { deliveryFeeMinor: 8_900, riderPayoutMinor: 7_120, riderCommissionBps: 8_000 };
  const NOW = Date.parse("2026-12-03T04:00:00.000Z");
  const active = {
    enabled: true,
    state: "active" as const,
    commissionFreeStartDate: "2026-11-27",
    commissionFreeEndDate: "2026-12-04T15:59:59.999Z",
    totalDays: 7,
    day: 7,
    riderCommissionBps: 10_000,
  };

  it("never says the normal share as if it were final while the week runs", () => {
    const lines = offerPayLines(offer, active, NOW);
    expect(lines.label).toBe("You earn at least");
    expect(lines.earnedMinor).toBe(7_120);
    expect(lines.detail).toBe(
      "Commission-free until Dec 4, 11:59 PM: up to the whole ₱89.00 fee. GRIDGO confirms it at delivery.",
    );
    expect(lines.detail).not.toMatch(/80%/);
  });

  it("counts the first delivery, which starts the week", () => {
    const lines = offerPayLines(offer, { ...active, state: "before_first_delivery", commissionFreeStartDate: null, commissionFreeEndDate: null, day: 0 }, NOW);
    expect(lines.label).toBe("You earn at least");
    expect(lines.detail).toBe(
      "Your first delivery is commission-free: up to the whole ₱89.00 fee. GRIDGO confirms it at delivery.",
    );
  });

  it("states the normal share when the week is off, over, or not known", () => {
    for (const perk of [null, { ...active, enabled: false }, { ...active, state: "ended" as const }]) {
      expect(offerPayLines(offer, perk, NOW)).toEqual({
        label: "You earn",
        earnedMinor: 7_120,
        detail: "80% of the ₱89.00 delivery fee",
      });
    }
    // Past the end the server no longer uplifts, whatever the cached state says.
    expect(offerPayLines(offer, active, Date.parse("2026-12-04T16:00:00.000Z")).label).toBe("You earn");
  });

  it("adds nothing when the rider already keeps the whole fee", () => {
    expect(offerPayLines({ deliveryFeeMinor: 8_900 }, active, NOW)).toEqual({
      label: "You earn",
      earnedMinor: 8_900,
      detail: null,
    });
  });
});
