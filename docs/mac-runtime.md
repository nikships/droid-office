# Mac runtime and validation

The Apple silicon app targets macOS 14 and newer. The window, menu bar, notifications, Quick Send and Quick Call, PTY supervisor, local worker hooks, update installer and packager are Rust executables. The app still bundles Node for the shared office engine. This is an incomplete migration to a Rust-only runtime.

## What runs where

| Component | Responsibility |
| --- | --- |
| `Contents/MacOS/Droid Office` | AppKit lifecycle and menus, one WKWebView, notifications, office directory selection and settings, startup and crash recovery, HTTP listener, update checks and installation |
| `Contents/Helpers/Droid Quick Send.app` | Text and image delivery with acknowledgment checks, activation, dedicated Quick Call panel and typed call page |
| `Contents/Helpers/office-pty` | Unix PTY descriptors and child process groups, resize and termination, private sign-in terminals, authenticated detached sessions and checkpoint ordering |
| `Contents/Helpers/office-worker` | Local worker hook delivery, refusal responses, durable spool, worktree setup execution and the bundled Fish voice synthesizer |
| `Contents/Helpers/node` | Shared office engine, including dynamic routes, protocol handlers, integrations and domain state |
| `office-package` | Build-time assembly, icons, nested signatures, ZIP digest and feed, DMG, optional notarization and stapling |

When the app starts an office, Rust binds the selected loopback port and serves the bundled dashboard. It streams dynamic HTTP requests and WebSocket upgrades to a Unix socket in a private, per-launch directory. The engine applies the existing Host, origin, device and guest checks. The host marks local connections by the actual socket, never by an HTTP header. The update protocol uses a separate inherited descriptor. An office started independently keeps its listener and lifecycle.

The dashboard and call page use the shared client code in WebKit. They do not load Node or have access to the Node child channel. WebKit has its own data store. Settings, office files and worker records stay in their existing locations. Chromium local storage, cookies and drafts are not imported into WebKit, so browser-only preferences may need to be set again.

**Before the first upgrade**, finish active sessions. Protocol 8 replaces the protocol 7 host and ends its terminals. Restarts between compatible protocol 8 hosts preserve detached workers for up to 30 minutes. A deliberate Quit and Stop Workers ends them immediately.

## Remaining Node dependencies

- The current Factory SDK entry point imports Node APIs. The shared MCP server uses its JavaScript SDK and the whiteboard renderer drives sandboxed Chromium through Playwright. Removing Node for those exact integrations requires replacing the SDK clients or providing independent protocol adapters. User-authored whiteboard projects may additionally require their own npm toolchain.
- The shared engine still implements floor and worker state, pairing, Tailscale and guest sessions, dynamic APIs, WebSocket message dispatch, orchestration, voice and board operations. Their implementation language is a migration gap. No intrinsic Node requirement has been established for those responsibilities. Eliminating the sidecar requires moving these services and persistence to Rust and validating the same web and phone protocols.
- The terminal codec must preserve Ghostty WASM state, Kitty placements, scanner continuation and ordered terminal responses across detach and restore. On Mac, a Rust helper runs the shared implementation in the system JavaScriptCore engine without a DOM or Node APIs. Some system engines cannot execute WebAssembly under the hardened runtime. Only a failed WebAssembly capability probe selects the Node codec on Mac. A missing bundle or a codec programming error fails startup. Linux uses the Node codec. Native performance and compatibility still need verification on the minimum supported Mac.
- The original Fish voice provider runs in Rust on Mac. A user-modified or third-party voice provider may explicitly request a Node script through its provider manifest. Preserving that executable interface requires a JavaScript runtime for those specific scripts.
- Source and CI builds use npm, Vite and TypeScript for the shared UI and engine. Windows development uses `node-pty`. The Mac package excludes it. A remote worker can use the portable hook on its own machine without installing a Mac binary.

## Checks

From the repository root, use stable Rust and Node with npm.

```sh
npm ci
npm run lint
npm run typecheck
npm run test:coverage
npm run test:desktop
cargo fmt --manifest-path src/desktop/Cargo.toml --check
cargo clippy --manifest-path src/desktop/Cargo.toml --locked --all-targets -- -D warnings
cargo run --manifest-path src/desktop/Cargo.toml --locked --bin office-package -- --check-runtime
```

On Apple silicon macOS with the official arm64 Node distribution and Xcode Command Line Tools, build a temporary ad hoc signed app for a local check.

```sh
npm run package:mac -- --check
profile="$(mktemp -d)"
app="release/mac-arm64/Droid Office.app"
"$app/Contents/MacOS/Droid Office" --startup-check --check-office --user-data-dir="$profile"
```

The check starts a disposable office with a clean home, disabled remote services and a non-default port, waits for WebKit to connect, then stops it. Without `--check-office`, a startup check loads the office on the isolated profile’s configured port or checks WebKit initialization if no port is set. PR CI copies the bundle out of the checkout before testing both paths.

Use a real Mac with an isolated profile and a signed, unmodified app for manual validation. Check window bounds, occlusion and reopen, Cmd+W and Cmd+Q, tray counts, notification activation, Quick Send text and pasted images, Quick Call audio, downloads and external links. Check update cancellation, signature rejection, restart and rollback with controlled signed fixtures before releasing. Linux cross-compilation cannot validate AppKit behavior, signing, Gatekeeper or notarization.
