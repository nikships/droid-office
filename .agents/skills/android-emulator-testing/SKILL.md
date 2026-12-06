---
name: android-emulator-testing
description: Boot an Android emulator, pair the debug companion app with an isolated Droid Office clone over adb reverse, drive Compose screens and themes by resource-id tag, capture screenshots, and tear down cleanly. Use when verifying Android UI, artwork themes, pairing, or mobile-host flows.
---

# Android emulator testing against an isolated office

Pairs `ai.factory.droidoffice.debug` on an Android emulator with an isolated [`office-clone`](../office-clone/SKILL.md) over `adb reverse`, then drives Compose screens by `resource-id` tag (`android/core/src/commonMain/kotlin/ai/factory/droidoffice/core/Tags.kt`).

Never targets `:4600`, physical owner phones, or the release package `ai.factory.droidoffice`.

## 1. Prepare

```bash
.agents/skills/android-emulator-testing/scripts/session.sh prepare [--avd NAME] [--fresh] [--build-server] [--window]
```

Resolves `adb` and `emulator` (from `$ANDROID_HOME`, `android/local.properties`, or `~/Library/Android/sdk`), selects a running `emulator-*` or an AVD (`Pixel_9_Pro_XL`, then `asks35`, then first listed AVD), builds `dist/` if absent, runs `clone-office.sh`, and writes a state file (`STATE=/tmp/android-emu-XXXXXX.env`).

Done when `prepare` exits `0` and prints `STATE`, `PORT`, `CLONE_DIR`, `START_CMD`, and (if no emulator is running yet) `EMULATOR_CMD`.

## 2. Launch daemons (`fireAndForget`)

Start the clone server and, if `EMULATOR_CMD` was printed, the emulator as separate **`fireAndForget: true`** shell calls so Droid does not reap them when the shell exits:

```bash
# Call 1 (fireAndForget: true): value of START_CMD
/tmp/office-clone-XXXX/start.sh

# Call 2 (fireAndForget: true, only when EMULATOR_CMD is non-empty): value of EMULATOR_CMD
~/Library/Android/sdk/emulator/emulator -avd Pixel_9_Pro_XL -no-snapshot-load -no-audio -no-boot-anim -no-window
```

## 3. Connect and pair

```bash
.agents/skills/android-emulator-testing/scripts/session.sh connect "$STATE" [--skip-apk] [--keep-app] [--no-pair]
```

Waits for `sys.boot_completed=1` and clone `/api/health`, unlocks the emulator screen, installs `:app:installDebug` scoped to `ANDROID_SERIAL=$SERIAL`, sets `adb -s "$SERIAL" reverse tcp:$PORT tcp:$PORT`, clears stale `ai.factory.droidoffice.debug` state (unless `--keep-app`), opens `droidoffice://pair?...` on loopback, taps `pair.open`, and waits for the paired office (`tab.office` / `screen.home` / `screen.workers`).

After editing Kotlin code, iterate in place without restarting the emulator or clone:

```bash
.agents/skills/android-emulator-testing/scripts/session.sh reinstall "$STATE"
```

Done when `connect` exits `0` and prints `READY SERIAL=... PORT=...`.

## 4. Drive UI and capture proof (`ui.mjs`)

Pass `--state "$STATE"` (or `--serial <emulator-id>`) so every `adb` command stays scoped to the test emulator:

```bash
UI="node .agents/skills/android-emulator-testing/scripts/ui.mjs --state $STATE"

$UI dump [--filter worker.]                      # retry-safe accessibility tree with centers
$UI wait tab.office --timeout 20                 # wait for resource-id (exact or prefix match)
$UI tap home.worker/ --scroll                    # tap by exact id, prefix, --text, or --desc
$UI type worker.input "Hello world" [--clear]    # focus input and enter text safely
$UI theme orbital-foundry                        # switch theme (or: default / original)
$UI open "droidoffice://open/worker/<id>"        # fire a deep link into the debug app
$UI shot /tmp/proof.png                          # validated PNG screencap
$UI back | $UI key 4 | $UI swipe 540 1600 540 600
```

- **Tag index:** all stable `resource-id` names live in `android/core/src/commonMain/kotlin/ai/factory/droidoffice/core/Tags.kt` (summarized in `android/README.md`).
- **Animated or terminal screens:** `ui.mjs dump` retries automatically when `uiautomator` reports a busy frame; if a live Raw TTY WebView still blocks idle dumps, switch to Thread or capture `shot` directly.
- **Hiring test workers:** follow [`office-clone`](../office-clone/SKILL.md) section 4 (use cheap models like `claude-haiku-5-5`, or hire a local Shell worker when no LLM turn is needed).
- **Secrets:** never commit or log pairing links or device tokens.

## 5. Clean up

```bash
.agents/skills/android-emulator-testing/scripts/session.sh down "$STATE" [--stop-emulator]
```

Removes `adb reverse`, stops the clone server and socket-matched PTY hosts under `$CLONE_DIR`, deletes `$CLONE_DIR`, removes `$STATE`, and stops the emulator when `--stop-emulator` is passed (or when `connect` booted a fresh one).

Cleanup is complete when `down` exits `0`, the clone port is free, and `$CLONE_DIR` is removed.
