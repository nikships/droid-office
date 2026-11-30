# Vendored `@wterm/dom`

- **Upstream package**: `@wterm/dom@0.6.0` (`https://github.com/vercel-labs/wterm`, directory `packages/@wterm/dom`)
- **License**: Apache-2.0 (see `LICENSE` in this directory, preserved unmodified from upstream)
- **Generator**: `node tools/vendor-wterm-dom.mjs` (verify with `node tools/vendor-wterm-dom.mjs --check`)

## Applied patches

1. **Issue #310 — Velocity-adaptive directional scrollback overscan (`dist/renderer.js`, `dist/renderer.d.ts`, `dist/wterm.js`)**
   - Adds directional overscan (`overscanBefore`, `overscanAfter`, `marginBefore`, `marginAfter`) to `DOMRenderer.syncScrollback`.
   - Tracks passive `scroll` velocity and direction in `WTerm`, expanding mounted scrollback ahead of travel (40-row base runway, up to 120 rows in the active scroll direction) and shrinking back to the bounded base window after 250 ms idle.
   - Keeps stock 10-row overscan during active live-tail streaming (`followOutput`), warming the 40-row bottom runway once output settles for 150 ms so streaming CPU cost is unchanged while initial fast wheel scrolls up from the bottom stay blank-free.
   - Keeps that quiet-tail runway repaint from moving a fractional reader position. The repaint is tagged only when a new render was actually scheduled, so a paused fit cannot suppress the settled tail follow.
   - Leaves native scroll mechanics untouched (`scroll` remains passive; no `wheel` or `pointerdown` interception).
   - Preserves all Droid Office internal hooks (`_pendingResizeScrollTop`, `_shouldScrollToBottom`, `clearDirty`).

## Dropped candidates

- **Issue #305 (`_setScrollTop` forced layout on ALT frames)**: Verified NO-GO. Guarding `_setScrollTop` removes the forced-layout stack but Blink runs the same lifecycle layout before paint with no measurable end-to-end CPU/layout/task win across both the tight rAF repro and a 3-pane + 400-row HUD workload.

## Packaging for fresh `npm ci`

To wire this vendored package into the root build (web, Electron, and Android `tools/android-terminal.mjs`):

1. In root `package.json`, point `"@wterm/dom"` to `"file:vendor/wterm-dom"` (keeping `"@wterm/core": "0.6.0"` unchanged).
2. Refresh `package-lock.json` with `npm install --package-lock-only` (or `npm install`).
3. Verify fresh install and parity with `npm ci && node tools/vendor-wterm-dom.mjs --check && npm run build`.
