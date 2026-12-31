# iPhone simulator check (temporary)

Builds the release app on a GitHub-hosted Mac (`macos-26`, Xcode 26.6), opens it signed out on a new simulator, and photographs the signed-out wait and the first sign-up step in light and dark. For internal QA on a throwaway branch. Do not merge it.

## What it proves

- The app builds, installs and stays open, with the right name and bundle identifier.
- It gets past the splash and the opening animation without a system prompt.
- The sign-up step opens from its link, has its name, mobile, email and password fields, and checks an empty form on the phone.
- Light and dark follow the phone.

The run is one pass with a time limit. It uses no repository secret, signing account, GRIDGO server or rider data. The sign-in key and API address are made up when it builds and point at `.invalid`, so every request fails. Nothing is typed or sent.

The `qa-ios-simulator` artifact holds only the pictures and `summary.md`, for 3 days. If the check fails, `failure-light.png` or `failure-dark.png` shows the screen it stopped on.

## What it does not prove

- **The welcome and sign-in screens.** While the sign-in service cannot be reached, a signed-out launch stays on "Signing you in". Seeing Welcome needs a sign-in service that answers.
- **Anything after sign-in**, including the map, offers, trips, proof photos and the wallet. Their Jest tests cover the logic, not the iPhone screens.
- **A real iPhone is needed for:** push notifications and offer alerts, camera, real and background location, calls and microphone, Google or Apple sign-in, opening a maps app, returning to the app after iOS closes it, speed, battery, and installing from TestFlight.
- Pictures show the simulator’s own clock, so two runs are not identical pixel for pixel.

## Run it

A push to the GitHub branch `qa/ios-simulator-rider` starts the run, and nothing else does. Push only when a run is wanted. To check other work, bring that work into this branch first.
