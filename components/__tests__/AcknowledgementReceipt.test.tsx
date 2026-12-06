import { render, screen } from "@testing-library/react-native";

import { AcknowledgementReceipt } from "@/components/AcknowledgementReceipt";
import type { AcknowledgementReceipt as Receipt } from "@/lib/acknowledgementReceipt";

/*
  6 Dec end-to-end test (shot 197): the receipt's order number printed as the
  raw `ord_c8e2d9b50bec` while the client's app shows C8E2-D9B5-0BEC. The API
  sends the database key as `orderNumber`; the person signing reads the
  reference the client has.
*/

const receipt: Receipt = {
  version: 1,
  orderId: "ord_c8e2d9b50bec",
  orderNumber: "ord_c8e2d9b50bec",
  arNumber: "AR-0000000002",
  issuedAt: "2026-12-06T04:58:00.000Z",
  issuedTo: "Client",
  currency: "PHP",
  lines: [{ id: "line_1", description: "Booklets", quantity: 20, unitPriceMinor: 2500, subtotalMinor: 50000 }],
  deliveryFeeMinor: 8900,
  organizationDiscountMinor: 0,
  voucherDiscountMinor: 0,
  roundingAdjustmentMinor: 0,
  grandTotalMinor: 58900,
  payments: [
    {
      code: "initial",
      type: "digital",
      method: "qr_manual",
      reference: "REF",
      amountMinor: 58900,
      amountReceivedMinor: null,
      changeMinor: null,
    },
  ],
  note: "Temporary receipt.",
};

it("prints the order reference the client sees, not the database key", async () => {
  await render(<AcknowledgementReceipt receipt={receipt} />);
  expect(screen.getByText("C8E2-D9B5-0BEC")).toBeTruthy();
  expect(screen.queryByText("ord_c8e2d9b50bec")).toBeNull();
});

it("prints a number that is not an order key as the server sent it", async () => {
  await render(<AcknowledgementReceipt receipt={{ ...receipt, orderNumber: "GG-2026-0042" }} />);
  expect(screen.getByText("GG-2026-0042")).toBeTruthy();
});
