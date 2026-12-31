import { useWindowDimensions } from "react-native";

import { RiderPayRows } from "@/components/RiderPayRows";
import { useCommissionFree } from "@/hooks/useCommissionFree";
import type { Order } from "@/lib/api";
import { offerPayLines } from "@/lib/commissionFree";
import { riderPay } from "@/lib/riderPay";

/**
 * The money lines of a job still being carried, in the words its offer used.
 *
 * The commission-free uplift is decided when the delivery completes, so until
 * then the stored payout is a floor: "You earn at least", with no percentage,
 * unless a fresh status read rules the uplift out (`offerPayLines`). The read
 * is the one offers share, and only while this screen is in front.
 */
export function LiveTripPayRows({ order, focused }: { order: Order; focused: boolean }) {
  const { width, fontScale } = useWindowDimensions();
  const { read, stale, ended } = useCommissionFree(focused && riderPay(order).split && !order.reviewData);
  const { label } = offerPayLines(order, { read, stale, ended });
  return (
    <RiderPayRows
      order={order}
      label={label}
      showShare={label === "You earn"}
      stacked={width / fontScale < 300}
      last
    />
  );
}
