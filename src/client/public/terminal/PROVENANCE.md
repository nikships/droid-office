# Vendored `libghostty-vt` WebAssembly Binary

- **Artifact**: `ghostty-vt.wasm`
- **Upstream project**: [Ghostty](https://github.com/ghostty-org/ghostty) (`libghostty-vt`)
- **Version**: `1.0.2`
- **Upstream file**: `https://release.files.ghostty.org/libghostty-vt/1.0.2/ghostty-vt-1.0.2-small.wasm`
- **License**: MIT (see `LICENSE` alongside this file)
- **SHA-256**: `db63f0ed3525b5b562bdc80158bdca2bbdc1e978f8db5baf28d0db56b3fbdc2a`
- **Build features** (`ghostty_build_info`):
  - `VERSION_STRING`: `1.0.2`
  - `SIMD`: `false`
  - `KITTY_GRAPHICS`: `false` (Office owns Kitty graphics sidecar and placeholder overlay)
  - `FEATURE_SNAPSHOT`: `true`
  - `FEATURE_FORMATTER`: `true`
  - `FEATURE_SELECTION`: `true`
  - `FEATURE_SEARCH`: `true`
  - `FEATURE_RENDER_STATE`: `true`
  - `FEATURE_INPUT_ENCODE`: `true`
  - `FEATURE_COLOR`: `true`
  - `FEATURE_GRID_INTROSPECTION`: `true`
  - `FEATURE_GLYPH_PROTOCOL`: `true`

## Verification / Refresh

Run `node tools/build-office-ghostty.mjs --verify` to verify the vendored binary against the pinned SHA-256 checksum, or `node tools/build-office-ghostty.mjs` to re-fetch and verify it from the official release URL.
