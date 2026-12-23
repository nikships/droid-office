#!/usr/bin/env bash
# Runs as the office user on both first provision and upgrades of existing EC2 hosts.
set -euo pipefail
cd "$(dirname "$0")/.."
unset GH_TOKEN FACTORY_API_KEY
export PATH="${CARGO_HOME:-$HOME/.cargo}/bin:$PATH"
if ! command -v rustup >/dev/null; then
  curl --proto '=https' --tlsv1.2 -fsSL https://sh.rustup.rs |
    sh -s -- -y --no-modify-path --profile minimal --default-toolchain stable
else
  rustup toolchain install stable --profile minimal --no-self-update
fi
# The npm prepare hook builds the dashboard, server, and Linux Rust helpers.
# Check the artifacts before restarting a running office.
RUSTUP_TOOLCHAIN=stable npm ci --include=dev --no-audit --no-fund
test -f native/engine/build/office-engine.node || { echo "Missing Rust office engine" >&2; exit 1; }
for helper in office-pty office-worker; do
  test -x "src/desktop/target/release/$helper" || { echo "Missing Linux helper: $helper" >&2; exit 1; }
done
test -f dist/public/terminal/ghostty-vt.wasm || { echo "Missing Ghostty WASM" >&2; exit 1; }
