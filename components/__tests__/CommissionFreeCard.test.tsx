import { render, screen } from "@testing-library/react-native";

import { CommissionFreeCard } from "@/components/CommissionFreeCard";
import { freeWeekCard } from "@/lib/commissionFree";

describe("CommissionFreeCard", () => {
  it("draws the badge, the day, the promise, seven segments and where it started", async () => {
    const card = freeWeekCard({
      enabled: true,
      state: "active",
      commissionFreeStartDate: "2026-11-27",
      commissionFreeEndDate: "2026-12-04T15:59:59.999Z",
      totalDays: 7,
      day: 2,
    });
    if (!card) throw new Error("expected a card");
    await render(<CommissionFreeCard card={card} />);
    expect(screen.getByText("COMMISSION-FREE")).toBeTruthy();
    expect(screen.getByText("Day 2 of 7")).toBeTruthy();
    expect(screen.getByText("You keep 100% until Dec 4, 11:59 PM")).toBeTruthy();
    expect(screen.getByText("Started Nov 27, your first delivery.")).toBeTruthy();
    expect(screen.getAllByTestId("commission-free-day-reached")).toHaveLength(2);
    expect(screen.getAllByTestId("commission-free-day")).toHaveLength(5);
  });
});
