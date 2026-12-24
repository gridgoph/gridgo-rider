# GRIDGO Rider

Help riders accept eligible offers and complete verified pickups and deliveries.

Infer the deliverable and observable acceptance criteria from the request. For implementation, choose reversible defaults and continue through verification without waiting for routine approval. Diagnose failures, correct them within scope and rerun checks. If a decision or missing access blocks one part, continue independent work. Preserve existing edits and respect review-only requests. Report the result, evidence and remaining gaps.

The newest request decides how a feature works. This file, the guides, comments and tests describe today's behaviour and are not a reason to keep it. Update them with the feature.

[Shared working defaults and example prompts](https://github.com/gridgoph/gridgo-api/blob/dev/WORKFLOWS.md)

## Project boundaries

- Navigation uses Expo Router, state uses hooks and Zustand, and domain logic lives in `lib/`. Clerk owns identity. Route authenticated requests through `lib/api.ts` with the correct GRIDGO membership. Keep credentials, private URLs and sensitive evidence out of logs and persisted UI state.
- Follow the relevant gridgo-api contract and actual role projection. Keep money in integer PHP centavos. Preserve compatibility with older orders and disabled features.
- Shared UI uses NativeWind components and semantic tokens in `global.css` and `constants/theme.ts`. Light and dark workflows match, with accessible status labels. Shared image assets live in `constants/images.ts`.
- Use the server’s Starter or approved status, reservation and expiry. Reconcile with `store/activeTrip.ts` before replacing a trip. Limit location collection and transmission to the authorized trip window. Keep rider coordinates out of local persistence and show stale fixes honestly.
- Pickup checks live in `lib/pickupChecklist.ts` and follow the order’s handover flow. Today, pickup confirmation requires explicit counts and checks, escalates failures, and verifies required packed evidence and signature before confirming pickup. Keep queued proof scoped to the account and trip. Cash custody and rider earnings follow separate API rules.

## Acceptance criteria

- For trip changes verify the next step after interruption, stale offer, proof failure or retry. Check legacy versus rider-packed pickup when relevant. Confirm that expired or completed trips stop sharing position.
- Exercise the changed path and a relevant failure or recovery. For UI changes inspect the affected states on a suitable target. Distinguish native behavior from Expo web.
- Use Node 24 for the startup tests. Run focused Jest tests during iteration. For app changes check `npx tsc --noEmit`, `npm run lint` and `npm test -- --maxWorkers=2` as appropriate to scope. Await React Native Testing Library 14 renders and events. Isolate interacting cases if subsequent renders go blank.

[Engineering reference](ENGINEERING.md) covers implementation details, test pitfalls, [design tokens](ENGINEERING.md#design-tokens) and [style exceptions](ENGINEERING.md#style-exception-list). See [README](README.md) for local setup. Check the [Expo SDK 57 documentation](https://docs.expo.dev/versions/v57.0.0/) for version-sensitive work.
