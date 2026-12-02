import type { RiderPayout, RiderPayoutSummary } from "@/lib/api";
import {
  deliveryPayoutChip,
  failedNoticeBody,
  nextPayoutLine,
  payoutAccountLine,
  payoutChip,
  payoutNote,
  payoutWhenLine,
  showsFailedNotice,
} from "@/lib/riderPayouts";

const NOW = new Date(2026, 11, 2, 10, 0).getTime();
const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute).toISOString();

function summary(patch: Partial<RiderPayoutSummary> = {}): RiderPayoutSummary {
  return {
    toBePaid: { amountMinor: 0, deliveryCount: 0 },
    onHold: { amountMinor: 0, deliveryCount: 0 },
    paid: { amountMinor: 0, deliveryCount: 0 },
    failed: { amountMinor: 0, deliveryCount: 0 },
    date: "2026-12-02",
    cutoffAt: at(2, 16),
    payoutTime: "16:00",
    timeZone: "Asia/Manila",
    nextCutoffAt: at(2, 16),
    simulated: false,
    ...patch,
  };
}

function payout(patch: Partial<RiderPayout>): RiderPayout {
  return {
    id: "rpo_1",
    status: "pending",
    date: "2026-12-01",
    cutoffAt: at(1, 16),
    createdAt: at(1, 16),
    simulated: false,
    deliveryCount: 1,
    amountMinor: 17_800,
    orders: [{ orderId: "ord_1", completedAt: at(1, 11), amountMinor: 17_800, commissionFree: false, onHold: false }],
    paidAt: null,
    reference: null,
    receiptFileId: null,
    failedAt: null,
    failureCode: null,
    failureMessage: null,
    ...patch,
  };
}

describe("riderPayouts", () => {
  it("names the next payout by day and time", () => {
    expect(nextPayoutLine(summary(), NOW)).toMatch(/^Next payout today after 4:00\s?PM$/i);
    expect(nextPayoutLine(summary({ nextCutoffAt: at(3, 16) }), NOW)).toMatch(/^Next payout tomorrow after 4:00/i);
    expect(nextPayoutLine(summary({ nextCutoffAt: at(6, 16) }), NOW)).toMatch(/^Next payout on (6 Dec|Dec 6) after 4:00/i);
  });

  it("a failed payout leads only while it carries money", () => {
    expect(showsFailedNotice(summary())).toBe(false);
    const failed = summary({ failed: { amountMinor: 11_920, deliveryCount: 2 } });
    expect(showsFailedNotice(failed)).toBe(true);
    expect(failedNoticeBody(failed)).toMatch(/^₱119.20 for 2 deliveries moves to the next payout/);
  });

  it("every ledger state is a label, never colour alone", () => {
    expect(deliveryPayoutChip("to_be_paid")).toMatchObject({ label: "To be paid" });
    expect(deliveryPayoutChip("on_hold")).toMatchObject({ label: "On hold", tone: "warning" });
    expect(deliveryPayoutChip("paid")).toMatchObject({ label: "Paid", tone: "success" });
    expect(deliveryPayoutChip("failed")).toMatchObject({ label: "Next payout" });
    expect(deliveryPayoutChip(undefined)).toBeNull();
  });

  it("history rows: paid with date, time and reference; failed with the fix; pending with who acts", () => {
    const paid = payout({ status: "paid", paidAt: at(1, 17, 12), reference: "TRANSFER-123" });
    expect(payoutChip(paid).label).toBe("Paid");
    expect(payoutWhenLine(paid, NOW)).toMatch(/^Yesterday, 5:12\s?PM · Ref TRANSFER-123$/i);
    expect(payoutNote(paid)).toBeNull();

    const failed = payout({ status: "failed", failedAt: at(1, 16), failureMessage: "We couldn't pay you today. Check your payout QR." });
    expect(payoutChip(failed).label).toBe("Not paid");
    expect(payoutNote(failed)).toBe("We couldn't pay you today. Check your payout QR. The amount moves to the next payout.");

    const held = payout({ orders: [{ ...payout({}).orders[0]!, onHold: true }] });
    expect(payoutChip(held).label).toBe("Being sent");
    expect(payoutNote(held)).toMatch(/report about one of these deliveries is open/);
  });

  it("payout details line: whose QR, or that there is none", () => {
    expect(payoutAccountLine(null)).toBe("Add the QR GRIDGO pays you to");
    const base = { accountName: "Juan D.", version: 1, updatedAt: "2026-12-01T08:00:00.000Z", qr: { fileId: "f" } };
    expect(payoutAccountLine({ ...base, holder: "mine" })).toBe("Juan D.");
    expect(payoutAccountLine({ ...base, holder: "family" })).toBe("Juan D. · Family");
    expect(payoutAccountLine({ ...base, holder: "mine", qr: null })).toBe("Add the QR GRIDGO pays you to");
  });
});
