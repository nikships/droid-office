#!/usr/bin/env bash
# Lifecycle helper for pairing ai.factory.droidoffice.debug on an Android emulator with an isolated
# Droid Office clone over adb reverse. Never touches :4600, physical phones, or release builds.
#
#   session.sh prepare   [--avd NAME] [--serial ID] [--clone DIR] [--port N] [--fresh] [--build-server] [--window] [--state FILE]
#   session.sh connect   <STATE_FILE> [--skip-apk] [--keep-app] [--no-pair]
#   session.sh reinstall <STATE_FILE>
#   session.sh status    <STATE_FILE>
#   session.sh down      <STATE_FILE> [--stop-emulator]
set -euo pipefail

SCRIPT_DIR=$(cd "$(dirname "$0")" && pwd)
CHECKOUT=$(cd "$SCRIPT_DIR/../../../.." && pwd)
UI_JS="$SCRIPT_DIR/ui.mjs"
PKG="ai.factory.droidoffice.debug"
ACTIVITY="ai.factory.droidoffice.MainActivity"

die() { echo "android-emu: $*" >&2; exit 1; }

resolve_sdk() {
  local sdk="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
  if [[ -z "$sdk" && -f "$CHECKOUT/android/local.properties" ]]; then
    sdk=$(sed -n 's/^sdk\.dir=//p' "$CHECKOUT/android/local.properties" | head -n 1 | sed 's/\\:/:/g; s/\\\\/\\/g')
  fi
  if [[ -z "$sdk" && -d "$HOME/Library/Android/sdk" ]]; then
    sdk="$HOME/Library/Android/sdk"
  fi
  ADB=""
  if [[ -n "$sdk" && -x "$sdk/platform-tools/adb" ]]; then
    ADB="$sdk/platform-tools/adb"
  elif command -v adb >/dev/null 2>&1; then
    ADB=$(command -v adb)
  fi
  [[ -n "$ADB" ]] || die "adb not found; set ANDROID_HOME or android/local.properties"

  EMULATOR=""
  if [[ -n "$sdk" && -x "$sdk/emulator/emulator" ]]; then
    EMULATOR="$sdk/emulator/emulator"
  elif command -v emulator >/dev/null 2>&1; then
    EMULATOR=$(command -v emulator)
  fi
}

first_running_emulator() {
  "$ADB" devices | awk '$2 == "device" && $1 ~ /^emulator-/ { print $1; exit }'
}

pick_avd() {
  local wanted="${1:-}"
  [[ -n "$EMULATOR" ]] || die "emulator binary not found; install Android Emulator or pass --serial"
  local avds
  avds=$("$EMULATOR" -list-avds | sed '/^$/d')
  [[ -n "$avds" ]] || die "no Android AVDs found (create one in Android Studio Device Manager)"
  if [[ -n "$wanted" ]]; then
    echo "$avds" | grep -Fxq "$wanted" || die "AVD '$wanted' not found. Available: $(echo "$avds" | tr '\n' ' ')"
    echo "$wanted"
    return
  fi
  for preferred in Pixel_9_Pro_XL asks35; do
    if echo "$avds" | grep -Fxq "$preferred"; then
      echo "$preferred"
      return
    fi
  done
  echo "$avds" | head -n 1
}

write_state() {
  local file="$1"
  cat >"$file" <<ENV
ADB=$(printf '%q' "$ADB")
EMULATOR=$(printf '%q' "$EMULATOR")
AVD=$(printf '%q' "$AVD")
SERIAL=$(printf '%q' "$SERIAL")
CLONE_DIR=$(printf '%q' "$CLONE_DIR")
OWNS_CLONE=$(printf '%q' "$OWNS_CLONE")
OWNS_EMULATOR=$(printf '%q' "$OWNS_EMULATOR")
PORT=$(printf '%q' "$PORT")
PKG=$(printf '%q' "$PKG")
WINDOW=$(printf '%q' "$WINDOW")
ENV
  chmod 600 "$file"
}

load_state() {
  local file="${1:-}"
  [[ -n "$file" && -f "$file" ]] || die "missing state file: ${file:-<none>}"
  # shellcheck disable=SC1090
  source "$file"
}

cmd_prepare() {
  local avd="" serial="" clone_dir="" port="" fresh=false build_server=false window=false state=""
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --avd) avd="$2"; shift 2 ;;
      --serial) serial="$2"; shift 2 ;;
      --clone) clone_dir="$2"; shift 2 ;;
      --port) port="$2"; shift 2 ;;
      --fresh) fresh=true; shift ;;
      --build-server) build_server=true; shift ;;
      --window) window=true; shift ;;
      --state) state="$2"; shift 2 ;;
      -h | --help) sed -n '2,10p' "$0"; exit 0 ;;
      *) die "unknown prepare option: $1" ;;
    esac
  done

  resolve_sdk

  local owns_emulator=false
  if [[ -z "$serial" ]]; then
    serial=$(first_running_emulator || true)
  fi
  if [[ -z "$serial" ]]; then
    avd=$(pick_avd "$avd")
    owns_emulator=true
  fi

  local owns_clone=false
  if [[ -n "$port" ]]; then
    [[ "$port" =~ ^[0-9]+$ && "$port" -ne 4600 ]] || die "--port must be a numeric port other than 4600"
  elif [[ -n "$clone_dir" ]]; then
    [[ -f "$clone_dir/start.sh" ]] || die "no start.sh in --clone $clone_dir"
    port=$(sed -n 's/.*--port \([0-9][0-9]*\).*/\1/p' "$clone_dir/start.sh" | head -n 1)
    [[ -n "$port" && "$port" -ne 4600 ]] || die "could not read non-4600 port from $clone_dir/start.sh"
  else
    if [[ "$build_server" == true || ! -f "$CHECKOUT/dist/server/server/cli.js" ]]; then
      echo "android-emu: building dist/..." >&2
      (cd "$CHECKOUT" && npm run build >&2)
    fi
    clone_dir=$(mktemp -d /tmp/office-clone-XXXX)
    local clone_args=(--dest "$clone_dir")
    [[ "$fresh" == true ]] && clone_args+=(--fresh)
    "$CHECKOUT/.agents/skills/office-clone/scripts/clone-office.sh" "${clone_args[@]}" >&2
    port=$(sed -n 's/.*--port \([0-9][0-9]*\).*/\1/p' "$clone_dir/start.sh" | head -n 1)
    [[ -n "$port" && "$port" -ne 4600 ]] || die "could not read port from $clone_dir/start.sh"
    owns_clone=true
  fi

  state=${state:-$(mktemp /tmp/android-emu-XXXXXX)}
  AVD="$avd" SERIAL="$serial" CLONE_DIR="$clone_dir" OWNS_CLONE="$owns_clone" OWNS_EMULATOR="$owns_emulator" PORT="$port" WINDOW="$window"
  write_state "$state"

  echo "STATE=$state"
  echo "PORT=$port"
  echo "CLONE_DIR=$clone_dir"
  echo "SERIAL=$serial"
  echo "AVD=$avd"
  if [[ -n "$clone_dir" && -x "$clone_dir/start.sh" ]]; then
    echo "START_CMD=$clone_dir/start.sh"
  else
    echo "START_CMD="
  fi
  if [[ -z "$serial" ]]; then
    local win_flag="-no-window"
    [[ "$window" == true ]] && win_flag=""
    echo "EMULATOR_CMD=$EMULATOR -avd $avd -no-snapshot-load -no-audio -no-boot-anim${win_flag:+ $win_flag}"
  else
    echo "EMULATOR_CMD="
  fi
}

wait_for_emulator() {
  local deadline=$((SECONDS + 180))
  while [[ -z "$SERIAL" ]]; do
    SERIAL=$(first_running_emulator || true)
    [[ -n "$SERIAL" ]] && break
    (( SECONDS < deadline )) || die "timed out waiting for emulator to appear in adb devices (did you launch EMULATOR_CMD with fireAndForget?)"
    sleep 2
  done
  while [[ $SECONDS -lt $deadline ]]; do
    local boot pm_ok
    boot=$("$ADB" -s "$SERIAL" shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')
    pm_ok=$("$ADB" -s "$SERIAL" shell pm path android 2>/dev/null | tr -d '\r')
    if [[ "$boot" == "1" && "$pm_ok" == package:* ]]; then
      "$ADB" -s "$SERIAL" shell wm dismiss-keyguard >/dev/null 2>&1 || true
      "$ADB" -s "$SERIAL" shell input keyevent 82 >/dev/null 2>&1 || true
      return 0
    fi
    sleep 2
  done
  die "timed out waiting for $SERIAL boot_completed"
}

wait_for_office() {
  local deadline=$((SECONDS + 45))
  while [[ $SECONDS -lt $deadline ]]; do
    if curl -fsS "http://127.0.0.1:$PORT/api/health" >/dev/null 2>&1; then
      return 0
    fi
    sleep 1
  done
  die "clone server on http://127.0.0.1:$PORT/api/health did not become ready (did you launch START_CMD with fireAndForget?)"
}

cmd_connect() {
  local state="${1:-}"; shift || true
  load_state "$state"
  local skip_apk=false keep_app=false no_pair=false
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --skip-apk) skip_apk=true; shift ;;
      --keep-app) keep_app=true; shift ;;
      --no-pair) no_pair=true; shift ;;
      *) die "unknown connect option: $1" ;;
    esac
  done

  wait_for_office
  wait_for_emulator
  write_state "$state"

  if [[ "$skip_apk" == false ]]; then
    echo "android-emu: installing $PKG on $SERIAL..." >&2
    (cd "$CHECKOUT/android" && ANDROID_SERIAL="$SERIAL" ./gradlew :app:installDebug --quiet)
  fi

  "$ADB" -s "$SERIAL" reverse "tcp:$PORT" "tcp:$PORT" >/dev/null

  if [[ "$keep_app" == false ]]; then
    "$ADB" -s "$SERIAL" shell pm clear "$PKG" >/dev/null 2>&1 || true
  fi
  "$ADB" -s "$SERIAL" shell pm grant "$PKG" android.permission.POST_NOTIFICATIONS >/dev/null 2>&1 || true

  if [[ "$no_pair" == false ]]; then
    local pair_url="droidoffice://pair?v=1&name=Office%20clone&t=loopback-verification&u=http://127.0.0.1:$PORT"
    "$ADB" -s "$SERIAL" shell am start -W -a android.intent.action.VIEW -d "'$pair_url'" -p "$PKG" >/dev/null
    # Wait for either pair.open (fresh pairing) or tab.office/screen.home (already paired)
    local deadline=$((SECONDS + 30))
    local opened=false
    while [[ $SECONDS -lt $deadline ]]; do
      local dump
      dump=$(node "$UI_JS" --state "$state" dump 2>/dev/null || true)
      if echo "$dump" | grep -q '^com\.android\.permissioncontroller:id/permission_allow_button[[:space:]]'; then
        node "$UI_JS" --state "$state" tap com.android.permissioncontroller:id/permission_allow_button >/dev/null || true
        sleep 1
        continue
      fi
      if echo "$dump" | grep -q '^pair\.open[[:space:]]'; then
        node "$UI_JS" --state "$state" tap pair.open >/dev/null
        opened=true
        break
      fi
      if echo "$dump" | grep -Eq '^(tab\.office|screen\.home|screen\.workers)[[:space:]]'; then
        opened=true
        break
      fi
      sleep 1
    done
    [[ "$opened" == true ]] || die "pairing screen did not reach Ready/Open within 30s; inspect with ui.mjs dump"
    node "$UI_JS" --state "$state" wait tab.office --timeout 20 >/dev/null || node "$UI_JS" --state "$state" wait screen.home --timeout 10 >/dev/null
  else
    "$ADB" -s "$SERIAL" shell am start -W -n "$PKG/$ACTIVITY" >/dev/null
  fi

  echo "READY SERIAL=$SERIAL PORT=$PORT CLONE_DIR=$CLONE_DIR PKG=$PKG STATE=$state"
}

cmd_reinstall() {
  local state="${1:-}"
  load_state "$state"
  [[ -n "$SERIAL" ]] || die "no SERIAL recorded in $state; run connect first"
  (cd "$CHECKOUT/android" && ANDROID_SERIAL="$SERIAL" ./gradlew :app:installDebug --quiet)
  "$ADB" -s "$SERIAL" reverse "tcp:$PORT" "tcp:$PORT" >/dev/null
  "$ADB" -s "$SERIAL" shell am start -W -n "$PKG/$ACTIVITY" >/dev/null
  echo "REINSTALLED SERIAL=$SERIAL PORT=$PORT PKG=$PKG"
}

cmd_status() {
  local state="${1:-}"
  load_state "$state"
  local health="down"
  curl -fsS "http://127.0.0.1:$PORT/api/health" >/dev/null 2>&1 && health="up"
  local dev="missing"
  [[ -n "$SERIAL" ]] && "$ADB" devices | awk -v s="$SERIAL" '$1==s && $2=="device" { found=1 } END { exit !found }' && dev="online"
  echo "STATE=$state SERIAL=${SERIAL:-none} ($dev) PORT=$PORT ($health) CLONE_DIR=${CLONE_DIR:-none} OWNS_EMULATOR=$OWNS_EMULATOR"
}

cmd_down() {
  local state="${1:-}"; shift || true
  load_state "$state"
  local stop_emulator="$OWNS_EMULATOR"
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --stop-emulator) stop_emulator=true; shift ;;
      --keep-emulator) stop_emulator=false; shift ;;
      *) die "unknown down option: $1" ;;
    esac
  done

  if [[ -n "$SERIAL" ]]; then
    "$ADB" -s "$SERIAL" reverse --remove "tcp:$PORT" >/dev/null 2>&1 || true
    if [[ "$stop_emulator" == true && "$SERIAL" == emulator-* ]]; then
      "$ADB" -s "$SERIAL" emu kill >/dev/null 2>&1 || true
    fi
  fi

  if [[ "$OWNS_CLONE" == true && -n "$PORT" && "$PORT" -ne 4600 ]]; then
    local spids
    spids=$(lsof -t -iTCP:"$PORT" -sTCP:LISTEN 2>/dev/null || true)
    [[ -n "$spids" ]] && kill $spids 2>/dev/null || true
  fi

  if [[ "$OWNS_CLONE" == true && -n "$CLONE_DIR" && -d "$CLONE_DIR" ]]; then
    local pty_pids
    pty_pids=$(lsof -t "$CLONE_DIR"/office/.droid-office/orchestrator/.droid-office/pty.sock "$CLONE_DIR"/home/.droid-office/pty.sock "$CLONE_DIR"/floors/*/.droid-office/pty.sock 2>/dev/null || true)
    [[ -n "$pty_pids" ]] && kill $pty_pids 2>/dev/null || true
    sleep 1
    rm -rf "$CLONE_DIR"
  fi

  rm -f "$state"
  echo "CLEANED PORT=$PORT SERIAL=${SERIAL:-none} STOPPED_EMULATOR=$stop_emulator"
}

sub="${1:-}"
shift || true
case "$sub" in
  prepare) cmd_prepare "$@" ;;
  connect) cmd_connect "$@" ;;
  reinstall) cmd_reinstall "$@" ;;
  status) cmd_status "$@" ;;
  down) cmd_down "$@" ;;
  -h | --help | "") sed -n '2,10p' "$0"; exit 0 ;;
  *) die "unknown command: $sub" ;;
esac
