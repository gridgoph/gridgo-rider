#!/usr/bin/env bash
# Builds and checks the iPhone app on a GitHub-hosted Mac. See README.md.
# Usage: run.sh build | test
set -euo pipefail

root="$(cd "$(dirname "$0")/../.." && pwd)"
here="$root/qa/ios-simulator"

fail() { echo "::error::$*" >&2; exit 1; }

[ "${GITHUB_ACTIONS:-}" = "true" ] || fail "this runs on a GitHub-hosted Mac only"
[ "${GITHUB_REF:-}" = "refs/heads/${QA_BRANCH:?}" ] || fail "this runs on $QA_BRANCH only"
: "${RUNNER_TEMP:?}" "${QA_APP_NAME:?}" "${QA_BUNDLE_ID:?}"
: "${QA_WAITING_TEXT:?}" "${QA_SIGN_UP_LINK:?}" "${QA_SIGN_UP_TEXT:?}" "${QA_SIGN_UP_BUTTON:?}" "${QA_SIGN_UP_PROBLEM:?}"

derived="$RUNNER_TEMP/qa-app"
out="$RUNNER_TEMP/qa-out"
api="https://api.qa.invalid"

plist() { plutil -extract "$2" raw -o - "$1"; }

# The one app the build made, wherever its product name put it.
built_app() {
  local apps=("$derived"/Build/Products/Release-iphonesimulator/*.app)
  [ "${#apps[@]}" -eq 1 ] && [ -d "${apps[0]}" ] || fail "expected exactly one built app"
  printf '%s\n' "${apps[0]}"
}

# The right app, and one that cannot reach a real service.
check_app() {
  local app="$1"
  [ "$(plist "$app/Info.plist" CFBundleIdentifier)" = "$QA_BUNDLE_ID" ] || fail "wrong bundle identifier"
  [ "$(plist "$app/Info.plist" CFBundleDisplayName)" = "$QA_APP_NAME" ] || fail "wrong app name"
  [ -s "$app/main.jsbundle" ] || fail "the app carries no JavaScript bundle"
  grep -aqF "$api" "$app/main.jsbundle" || fail "the bundle does not use the made-up API address"
}

build() {
  cd "$root"
  [ ! -e ios ] || fail "ios/ already exists; this needs a clean checkout"
  # A test build must never ask an update server for newer code.
  [ ! -d node_modules/expo-updates ] || fail "this app gained over-the-air updates; turn them off here first"
  # Made up, not a credential: the format wraps a host name, and this host is
  # on the reserved .invalid domain. Release builds refuse any other prefix.
  export EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY
  EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY="pk_live_$(printf '%s' 'clerk.qa.invalid$' | base64)"
  export EXPO_PUBLIC_API_URL="$api"
  export EXPO_NO_DOTENV=1 EXPO_NO_TELEMETRY=1 COCOAPODS_DISABLE_STATS=true

  npx expo prebuild --platform ios --no-install
  (cd ios && pod install)

  local workspaces=(ios/*.xcworkspace) code=0 log="$RUNNER_TEMP/xcodebuild-app.log"
  [ "${#workspaces[@]}" -eq 1 ] || fail "expected exactly one Xcode workspace"
  # "-" is the simulator's local signature. No certificate or team is involved.
  xcodebuild build -workspace "${workspaces[0]}" -scheme "$(basename "${workspaces[0]}" .xcworkspace)" \
    -configuration Release -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' \
    -derivedDataPath "$derived" ARCHS=arm64 ONLY_ACTIVE_ARCH=YES CODE_SIGN_IDENTITY=- \
    COMPILER_INDEX_STORE_ENABLE=NO > "$log" 2>&1 || code=$?
  grep -E 'error:|BUILD (SUCCEEDED|FAILED)' "$log" | tail -40 || true
  [ "$code" -eq 0 ] || fail "the app did not build"
  check_app "$(built_app)"
}

# Newest installed iOS 26 and the first of these phones it supports.
pick_simulator() {
  xcrun simctl list --json runtimes | node -e '
    const { runtimes } = JSON.parse(require("fs").readFileSync(0, "utf8"));
    const order = (v) => v.split(".").reduce((n, part) => n * 100 + Number(part), 0) * (v.split(".").length < 3 ? 100 : 1);
    const runtime = runtimes
      .filter((r) => r.isAvailable && /SimRuntime\.iOS-26-/.test(r.identifier))
      .sort((a, b) => order(b.version) - order(a.version))[0];
    const phone = ["iPhone 17", "iPhone 17 Pro", "iPhone 16"]
      .map((name) => runtime?.supportedDeviceTypes.find((d) => d.name === name)).find(Boolean);
    if (!phone) { console.error("No iOS 26 simulator is installed"); process.exit(1); }
    console.log([phone.identifier, runtime.identifier, `${phone.name}, iOS ${runtime.version}`].join("\t"));
  '
}

udid=""
remove_simulator() {
  [ -n "$udid" ] || return 0
  xcrun simctl shutdown "$udid" > /dev/null 2>&1 || true
  xcrun simctl delete "$udid" > /dev/null 2>&1 || true
}

run_tests() {
  cd "$here"
  local app picked type runtime label code=0 result="$RUNNER_TEMP/qa.xcresult"
  app="$(built_app)"
  rm -rf "$out" "$result" "$RUNNER_TEMP/qa-attachments"
  mkdir -p "$out"

  picked="$(pick_simulator)"
  IFS=$'\t' read -r type runtime label <<< "$picked"
  trap remove_simulator EXIT
  udid="$(xcrun simctl create "GRIDGO QA" "$type" "$runtime")"
  xcrun simctl bootstatus "$udid" -b
  # Only installed here. The Xcode tests set light or dark, open the app, tap
  # and take the pictures.
  xcrun simctl install "$udid" "$app"
  # Checked again as installed: this is the copy the tests open.
  check_app "$(xcrun simctl get_app_container "$udid" "$QA_BUNDLE_ID" app)"

  # xcodebuild hands TEST_RUNNER_<NAME> to the tests as <NAME>.
  export TEST_RUNNER_QA_BUNDLE_ID="$QA_BUNDLE_ID" TEST_RUNNER_QA_APP_NAME="$QA_APP_NAME" \
    TEST_RUNNER_QA_WAITING_TEXT="$QA_WAITING_TEXT" TEST_RUNNER_QA_SIGN_UP_LINK="$QA_SIGN_UP_LINK" \
    TEST_RUNNER_QA_SIGN_UP_TEXT="$QA_SIGN_UP_TEXT" TEST_RUNNER_QA_SIGN_UP_BUTTON="$QA_SIGN_UP_BUTTON" \
    TEST_RUNNER_QA_SIGN_UP_PROBLEM="$QA_SIGN_UP_PROBLEM"
  xcodebuild test -project SimulatorQA.xcodeproj -scheme SimulatorQA \
    -destination "platform=iOS Simulator,id=$udid" -derivedDataPath "$RUNNER_TEMP/qa-tests" \
    -resultBundlePath "$result" -parallel-testing-enabled NO \
    -test-timeouts-enabled YES -maximum-test-execution-time-allowance 600 \
    CODE_SIGN_IDENTITY=- > "$RUNNER_TEMP/xcodebuild-test.log" 2>&1 || code=$?
  grep -E "error:|Test Case .*(passed|failed)|TEST (SUCCEEDED|FAILED)" "$RUNNER_TEMP/xcodebuild-test.log" | tail -40 || true

  if [ -d "$result" ]; then
    xcrun xcresulttool export attachments --path "$result" --output-path "$RUNNER_TEMP/qa-attachments" > /dev/null || true
    node "$here/collect.mjs" "$RUNNER_TEMP/qa-attachments" "$out" || code=1
  fi
  {
    echo "### iPhone simulator check: $([ "$code" -eq 0 ] && echo passed || echo FAILED)"
    echo
    echo "- App: $QA_APP_NAME (\`$QA_BUNDLE_ID\`), release build of \`${GITHUB_SHA:-unknown}\`"
    echo "- Simulator: $label, $(xcodebuild -version | head -1)"
    echo "- Covers: launch, the signed-out wait and the first sign-up step, light and dark"
    echo "- Not covered: welcome and sign-in, anything after sign-in, and everything that needs a real iPhone"
  } > "$out/summary.md"
  [ -z "${GITHUB_STEP_SUMMARY:-}" ] || cat "$out/summary.md" >> "$GITHUB_STEP_SUMMARY"
  [ "$code" -eq 0 ] || fail "the simulator check failed"
}

case "${1:-}" in
  build) build ;;
  test) run_tests ;;
  *) fail "usage: run.sh build | test" ;;
esac
