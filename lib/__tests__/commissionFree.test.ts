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

describe("an offer's pay line and the commission-free week (review of gridgo-rider#254)", () => {
  const { commissionFreeViewAt, offerPayLines } = jest.requireActual<typeof import("@/lib/commissionFree")>("@/lib/commissionFree");
  const offer = { deliveryFeeMinor: 8_900, riderPayoutMinor: 7_120, riderCommissionBps: 8_000 };
  const READ_AT = Date.parse("2026-12-04T15:59:54.000Z"); // 11:59:54 PM Manila, the week's last day
  const active = {
    enabled: true,
    state: "active" as const,
    commissionFreeStartDate: "2026-11-27",
    commissionFreeEndDate: "2026-12-04T15:59:59.999Z",
    totalDays: 7,
    day: 7,
    riderCommissionBps: 10_000,
  };
  const read = (perk: CommissionFree | null, ok = true) => ({ ok, perk, atMs: READ_AT });
  const NORMAL = { label: "You earn", earnedMinor: 7_120, detail: "80% of the ₱89.00 delivery fee" };
  const FLOOR = { label: "You earn at least", earnedMinor: 7_120, detail: "Of the ₱89.00 delivery fee" };

  it("promises nothing while the week may apply: the floor, the fee, no percentage and no date", () => {
    expect(offerPayLines(offer, commissionFreeViewAt(read(active), READ_AT))).toEqual(FLOOR);
    const before = { ...active, state: "before_first_delivery" as const, commissionFreeStartDate: null, commissionFreeEndDate: null, day: 0 };
    expect(offerPayLines(offer, commissionFreeViewAt(read(before), READ_AT))).toEqual(FLOOR);
  });

  it("says only the floor while the status is unknown, failed or stale", () => {
    expect(offerPayLines(offer, commissionFreeViewAt(null, READ_AT))).toEqual(FLOOR);
    expect(offerPayLines(offer, commissionFreeViewAt(read(null, false), READ_AT))).toEqual(FLOOR);
    // A switch-off read over a minute ago says nothing about now.
    expect(offerPayLines(offer, commissionFreeViewAt(read({ ...active, enabled: false }), READ_AT + 61_000))).toEqual(FLOOR);
  });

  it("states the normal share once a fresh read rules the uplift out", () => {
    expect(offerPayLines(offer, commissionFreeViewAt(read({ ...active, enabled: false }), READ_AT))).toEqual(NORMAL);
    expect(offerPayLines(offer, commissionFreeViewAt(read({ ...active, state: "ended" as const }), READ_AT))).toEqual(NORMAL);
    // An API without the week at all.
    expect(offerPayLines(offer, commissionFreeViewAt(read(null), READ_AT))).toEqual(NORMAL);
  });

  it("judges the week's end by the clock now, not the time of the read (midnight roll-over)", () => {
    expect(offerPayLines(offer, commissionFreeViewAt(read(active), READ_AT + 5_000))).toEqual(FLOOR);
    expect(offerPayLines(offer, commissionFreeViewAt(read(active), READ_AT + 10_000))).toEqual(NORMAL);
  });

  it("gives a review order the normal line whatever the rider's status says (ineligible rider)", () => {
    expect(offerPayLines({ ...offer, reviewData: true }, commissionFreeViewAt(read(active), READ_AT))).toEqual(NORMAL);
    const before = { ...active, state: "before_first_delivery" as const, commissionFreeEndDate: null };
    expect(offerPayLines({ ...offer, reviewData: true }, commissionFreeViewAt(read(before), READ_AT))).toEqual(NORMAL);
  });

  it("never shows more than the server's payout, and adds nothing when the rider keeps the whole fee", () => {
    for (const status of [null, read(active)]) {
      expect(offerPayLines(offer, commissionFreeViewAt(status, READ_AT)).earnedMinor).toBe(7_120);
    }
    expect(offerPayLines({ deliveryFeeMinor: 8_900 }, commissionFreeViewAt(read(active), READ_AT))).toEqual({
      label: "You earn",
      earnedMinor: 8_900,
      detail: null,
    });
  });
});
