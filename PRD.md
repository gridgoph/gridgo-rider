# GRIDGO Rider — PRD (MVP)

**Rider mobile** for GRIDGO logistics between suppliers and clients.

## Sources

- `gridgo-api` `docs/OPERATIONAL_MODEL_V2_API.md` owns API routes, states, transitions, and role projections; `docs/STORAGE_API.md` owns file storage.
- `gridgo-tinker` owns the fleet blueprint.
- [Authentication](ENGINEERING.md#authentication) owns this app’s identity and membership guidance.

## Job to be done

Apply as a rider, accept dispatch offers as a Starter rider once the required evidence is in, within the Starter limits, and without those limits after Operations approval, complete the six-point pickup check and spoken sign-off, deliver to the client or designated office, submit evidence, and share live trip location.

## MVP features

| Feature | Status target |
|---|---|
| Rider application, sign-in, Starter trips, and a clear approval status | required |
| Offers list with map, distance, ETA | required |
| Accept job | required |
| Active trip map-first: pickup → delivery proof | required |
| Delivery photo; signature fallback when the camera fails | required |
| Foreground trip location sharing across tabs while carrying the package | required |
| Failed delivery recovery path | required |
| Alerts with server-saved read marks and inbox clearing; account | required |
| Jobs, approvals, and alerts refresh while the app is open | required |
| Order IDs on offers, trip headers, and past-job details for dispatch matching | required |

Payout details (`app/wallet/payout.tsx`) are needed with or without cash on delivery. Cash on delivery ships off until a Super Admin enables `cash.enabled`. While it is off, new cash checkouts and new top-ups are refused; existing cash orders can still finish. Amounts always come from the server.

## Design system

Shares tokens, logo, and typography with client and supplier.

## Out of scope

Client ordering, supplier production UI, and Ops map dispatch console.
