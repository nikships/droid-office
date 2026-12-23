# Trying the Rust Mac companion

Use a separate checkout of [draft PR 709](https://github.com/nikships/droid-office/pull/709) based on PR 707 at `01af60e4e4e74978cea0b872063104a6e23ddde0`. The PR description records the tested revision and the checks for that revision. Keep the existing app and its data in place.

## Build on Apple silicon

Use macOS 14 or later, Xcode Command Line Tools, current stable Rust with Cargo, Git, and the self-contained **arm64 Node 22** distribution from nodejs.org with npm. The packager checks the Node binary's architecture and linked libraries. The build downloads dependencies. Use Python 3.12 and a virtual environment for comparison tests.

```sh
git clone --single-branch --branch feat/rust-mac-companion https://github.com/nikships/droid-office.git droid-office-rust
cd droid-office-rust
git rev-parse HEAD
node -p 'process.arch'
rustc -V
npm ci
src/desktop/target/release/office-package --check
```

The prepare script builds the dashboard, shared server, Rust host, helpers and native library. The check produces an ad hoc signed app in `release/mac-arm64`. It needs no publishing credentials. Run `npm run build` and the packaging check again after editing source. Restart the office after a native rebuild.

## Try without touching the existing office

Run this in Bash from the checkout. The first check opens an isolated WebKit view with its own Rust listener and exits. The interactive window then attaches to a separate scratch office. No existing worker is migrated. The scratch office uses the packaged server with an empty home and remote services disabled. Its log and project remain in the printed temporary directory. Close the test app with Option+Cmd+Q. The shell stops the separate scratch server when the test app exits.

```bash
(
  set -eu
  dir="$(mktemp -d /tmp/office-try.XXXXXXXX)"
  printf 'Scratch directory %s\n' "$dir"
  ditto 'release/mac-arm64/Droid Office.app' "$dir/Droid Office.app"
  app="$dir/Droid Office.app/Contents"
  bin="$app/MacOS/Droid Office"
  mkdir -p "$dir/home" "$dir/project" "$dir/profile"
  export HOME="$dir/home" CFFIXED_USER_HOME="$dir/home"
  export DROID_OFFICE_GUEST_SHARING=off DROID_OFFICE_TAILNET_HTTPS=off
  export DROID_OFFICE_REMOTE_MCP=off DROID_OFFICE_TELEMETRY=off
  export DROID_OFFICE_TAILSCALE_BIN=/usr/bin/false
  "$bin" --startup-check --check-office --user-data-dir="$dir/owned"
  port="$(node .github/scripts/free-port.mjs)"
  test "$port" -gt 0 && test "$port" -ne 4600 || exit 1
  printf '{"port":%s,"notify":false,"menuBarExplained":true}\n' "$port" > "$dir/profile/settings.json"
  "$app/Helpers/node" "$app/Resources/app/bin/droid-office.js" "$dir/project" --host 127.0.0.1 --port "$port" > "$dir/office.log" 2>&1 &
  office=$!
  trap 'kill -INT "$office" 2>/dev/null || true' EXIT
  for i in {1..60}; do
    kill -0 "$office" || { cat "$dir/office.log"; exit 1; }
    if curl -fsS "http://127.0.0.1:$port/dashboard" -o /dev/null 2>/dev/null; then break; fi
    sleep 1
  done
  kill -0 "$office"
  curl -fsS "http://127.0.0.1:$port/dashboard" -o /dev/null
  "$bin" --user-data-dir="$dir/profile" -ApplePersistence NO
)
```

Close onboarding to try **Shell** and **Whiteboard** without Factory credentials. This is a temporary profile, not a security sandbox. Shell commands still run as the signed-in Mac user. Keep the app out of Applications until the upgrade has been tested. A normal launch without the profile uses the existing office. The protocol 7 to 9 upgrade ends old PTYs. Finish active workers first. WKWebView starts with its own browser storage, so Chromium drafts, local preferences and cookies do not carry over.

## Remaining work in priority order

1. Check startup and lifecycle on a real Mac. Test close, reopen, Dock and menu bar, sleep and wake, notifications, Quick Send images, Quick Call audio and quit behavior with an owned office and an attached office. Exercise recovery on a copy of saved data. Verify local and cloud Factory sessions, discovery, skills and labels with an authorized test account.
2. Make the Rust engine own the office event loop. `src/server/server-runtime/office.ts` currently wires live objects, schedules effects and calls the Rust library. Move command completion, floor watches, worker callbacks, setup and shutdown to Rust while retaining the existing action receipts, ordering and guest checks. Keep the SDK entry points in `src/server/factory/sdk` narrowly scoped.
3. Finish dynamic HTTP responses, settings and MCP callbacks. Move remaining device and guest effects, request bodies, tool schemas and provider I/O out of the Node adapters. Exercise the shared web, Android and iOS protocol after each cutover. Remove the general Node process from the Mac package only once the packaged host serves those paths. Preserve the Whiteboard network isolation test when evaluating alternatives to the Playwright driver. See the [runtime inventory](mac-runtime.md).
4. After parity checks pass, run the [paired benchmark](../tests/mac-comparison/README.md). The workflow first validates both apps without timing. For measurement, remove `--validate` on the feature branch and archive the comparison directory on the same runner. Keep the two exact revisions, hardware metadata, trials and raw samples together. Report the three short pairs separately from the sustained pair, include helpers and any ambiguous WebKit attribution, and distinguish observer latency from visible latency.
5. Before any release, separately test Developer ID signing, notarization, Gatekeeper, update rejection, cancellation, restart and rollback on controlled fixtures. This PR does not authorize a release.

See [validation commands](mac-runtime.md#checks) for the full local suite. The [PR checks](https://github.com/nikships/droid-office/pull/709/checks) cover packaging and macOS startup in addition to shared tests.
