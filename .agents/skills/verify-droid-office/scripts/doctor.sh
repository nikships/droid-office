#!/usr/bin/env bash
# Read-only: is this verification office worth driving? Prints one line per check and exits 1 on
# any "fail". Run it first, and again after any drive that failed or surprised you.
#
#   .agents/skills/verify-droid-office/scripts/doctor.sh <RUN>
set -uo pipefail

RUN=${1:-}
[[ -n "$RUN" && -f "$RUN/verify.env" ]] || { echo "fail  no verify.env in '${RUN}': start an office with launch.sh"; exit 1; }
# shellcheck source=/dev/null
source "$RUN/verify.env"
source "$(dirname "$0")/run-process.sh"
bad=0
ok() { echo "ok    $*"; }
warn() { echo "warn  $*"; }
fail() { echo "fail  $*"; bad=1; }

[[ "$PORT" != 4600 ]] && ok "port :$PORT is not the owner's :4600" || fail "port is :4600, the owner's office"
if kill -0 "$PID" 2>/dev/null; then ok "office pid $PID is alive (mode $MODE)"; else fail "office pid $PID is gone: see $RUN/office.log"; fi

if owns_listener "$PORT" "$PID"; then
  ok "listener on :$PORT belongs to this run's process group"
else
  fail "listener on :$PORT is missing or not this run's office: someone else may own the port"
fi

code=$(curl -s -o /dev/null -m 5 -w '%{http_code}' "http://127.0.0.1:$PORT/dashboard")
[[ "$code" == 200 ]] && ok "GET /dashboard 200" || fail "GET /dashboard answered $code"
code=$(curl -s -o /dev/null -m 5 -w '%{http_code}' "http://127.0.0.1:$PORT/")
[[ "$code" == 302 ]] && ok "GET / redirects to /dashboard" || fail "GET / answered $code, not a redirect"
hookfile=$(find "$RUN" -maxdepth 5 -name hook-port -path '*/.droid-office/*' 2>/dev/null | head -1)
hook=$([[ -n "$hookfile" ]] && tr -dc '0-9' <"$hookfile")
if [[ -z "$hook" ]]; then
  warn "no hook-port file under $RUN yet: Office MCP checks skipped"
else
  mcp=$(curl -s -o /dev/null -m 5 -w '%{http_code}' -X POST "http://127.0.0.1:$hook/office/mcp" -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}')
  [[ "$mcp" == 401 || "$mcp" == 403 ]] && ok "Office MCP on hook port :$hook refuses an anonymous call ($mcp)" || fail "Office MCP on :$hook answered an anonymous call with $mcp"
fi

head=$(git -C "$CHECKOUT" rev-parse --short HEAD)
fresh=$(node "$(dirname "$0")/build-freshness.mjs" "$CHECKOUT")
if [[ "$fresh" == stale ]]; then warn "dist/ is older than src/ at $head: npm run build, then relaunch"; elif [[ "$fresh" == current ]]; then ok "serving $CHECKOUT at $head, dist/ newer than src/"; else fail "could not check dist/ freshness"; fi

[[ -f "$RUN/local-storage.json" ]] && ok "browser settings present (local-storage.json)" || warn "no local-storage.json: the office opens with default browser settings"

if [[ "$(uname)" == Darwin ]]; then
  chip=$(sysctl -n machdep.cpu.brand_string 2>/dev/null)
  if [[ "$chip" != Apple* || "$(uname -r | cut -d. -f1)" -lt 23 ]]; then
    warn "native checks need Apple silicon and macOS 14 or newer"
  elif (cd "$CHECKOUT" && node --input-type=module -e '
    import { signedExecutable } from "./.agents/skills/office-clone/scripts/office-app.mjs";
    import { checkDesktop } from "./.agents/skills/office-clone/scripts/office-desktop.mjs";
    try {
      signedExecutable(process.cwd());
      await checkDesktop();
    } catch (error) {
      console.log("warn  " + error.message);
      process.exit(1);
    }
  '); then
    ok "signed Mac app and Accessibility available for drive.sh ... --native (screenshots also need Screen Recording)"
  else
    warn "native checks unavailable: use a separate headless run for page checks"
  fi
fi

owner=$(curl -s -o /dev/null -m 2 -w '%{http_code}' http://127.0.0.1:4600/dashboard || true)
[[ "$owner" == 200 ]] && ok "the owner's office answers on :4600: leave it alone" || ok "no office on :4600"
android_cli=$(command -v android || { [[ -x "$HOME/.local/bin/android" ]] && echo "$HOME/.local/bin/android"; } || true)
if [[ -z "$android_cli" ]]; then
  warn "no Android CLI: Android checks need DroidSim (see the android-testing skill)"
else
  # Read the pack on disk: `android apksim -- version` would download a missing one.
  cli_version=$("$android_cli" --version 2>/dev/null | head -n 1)
  dist="$HOME/.android/cli/packs/$cli_version/apksim/lib/apksim/DIST"
  if [[ -f "$dist" ]]; then
    ok "DroidSim $(sed -n 's/^version=//p' "$dist") (API $(sed -n 's/^api=//p' "$dist")) on Android CLI $cli_version"
  else
    warn "no DroidSim pack for Android CLI $cli_version: android-testing's prepare downloads it"
  fi
fi
if command -v adb >/dev/null 2>&1; then
  n=$(adb devices 2>/dev/null | awk 'NR>1 && $2=="device"' | wc -l | tr -d ' ')
  ok "adb sees $n Android device(s)"
fi
ok "evidence goes to $EVIDENCE"
exit "$bad"
