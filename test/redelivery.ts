import { GRIDGO_OFFICE } from "@/lib/gridgoOffice";

// Rider projection after the two online payments in cash-flows-postgres.test.js.
// The original cash amounts and shop remain on the order, even after delivery.
export const redelivery = {
  pickup: { lat: 7.06, lng: 125.6, label: "Pickup" },
  dropoff: { lat: 7.07, lng: 125.61, label: "Dropoff" },
  deliveryFeeMinor: 1000,
  riderCommissionBps: 8000,
  riderPayoutMinor: 800,
  cash: { method: "cash", version: 12, status: "no_show_repaid", noShowWaitSeconds: 600 },
  cashAmounts: { shopMinor: 10000, collectMinor: 12000, gridgoMinor: 1200, riderMinor: 800 },
  activeTrip: {
    kind: "redelivery",
    id: "redelivery_1",
    pickup: { ...GRIDGO_OFFICE, label: "GRIDGO Office" },
    dropoff: { lat: 7.07, lng: 125.61, label: "Dropoff" },
    deliveryFeeMinor: 8900,
    riderCommissionBps: 8000,
    riderPayoutMinor: 7120,
  },
} as const;
