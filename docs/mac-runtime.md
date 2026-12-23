# Mac runtime and validation

The Apple silicon app targets macOS 14 and newer. The window, menu bar, notifications, Quick Send and Quick Call, PTY supervisor, local worker hooks, update installer and packager are Rust executables. The office engine now includes a native Rust library. The package still needs Node outside the approved Factory SDK boundary, so the runtime migration remains incomplete.

For a separate checkout and an isolated interactive window, see [Trying the Rust Mac companion](mac-handoff.md).

## What runs where

| Component | Responsibility |
| --- | --- |
| `Contents/MacOS/Droid Office` | AppKit lifecycle and menus, one WKWebView, notifications, office directory selection and settings, startup and crash recovery, HTTP and WebSocket listeners, update checks and installation |
| `Contents/Helpers/Droid Quick Send.app` | Text and image delivery with acknowledgment checks, activation, dedicated Quick Call panel and typed call page |
| `Contents/Helpers/office-pty` | Unix PTY descriptors and child process groups, resize and termination, private sign-in terminals, authenticated detached sessions and checkpoint ordering |
| `Contents/Helpers/office-worker` | Local worker hook delivery, refusal responses, durable spool, worktree setup execution and the bundled Fish voice synthesizer |
| `Contents/Helpers/office-engine.node` | Rust service library for floor and worker persistence, access control, guest redaction, routing, orchestration and settings |
| `Contents/Helpers/node` | Private event and HTTP adapters, SDK integrations, remaining application logic and asynchronous effects |
| `office-package` | Build-time assembly, icons, nested signatures, ZIP digest and feed, DMG, optional notarization and stapling |

When the app starts an office, Rust binds the selected loopback port and serves the bundled dashboard. Dynamic HTTP requests reach the engine over a Unix socket in a private, per-launch directory. For WebSocket upgrades the listener validates the handshake and waits for the same Host, origin, device and guest checks to pass before accepting the connection. Rust handles the dashboard and voice wire protocol, including masking, message limits, fragmentation, ping replies, timeouts and close codes. On loopback it declines optional compression. The Rust event codec constructs and reads length-prefixed messages over the private socket. It discards late events after a close and handles partial reads. The channel uses a four-byte big-endian event length, including a one-byte event type and its payload. Independently started offices retain their own primary HTTP and WebSocket listener. The host marks local connections by the actual socket, never by an HTTP header. The update protocol uses a separate inherited descriptor. An office started independently keeps its listener and lifecycle.

On Unix, the Rust listener also handles connections from Tailscale Serve, guest Funnel and remote MCP. Each backend has its own private socket. The Rust access service checks the configured origin and user before admitting a request, and the WebSocket response cannot echo a guest token. Disabling access closes the associated listener. Rust persists the exact mapping before publication and checks ownership before removing it. The Tailscale CLI runs with bounded output and a deadline.

The app-owned worker hook endpoint uses a separate Rust listener. Worker events have a 1 MiB limit and a read deadline. The listener sends them to the associated worker and only notifies transcript watchers after successful token verification. MCP requests and Whiteboard previews share this port and stream to a dedicated private tool socket. A preview uses the listener’s actual port when checking the origin.

The dashboard and call page use the shared client code in WebKit. They do not load Node or have access to the Node child channel. WebKit has its own data store. Settings, office files and worker records stay in their existing locations. Chromium local storage, cookies and drafts are not imported into WebKit, so browser-only preferences may need to be set again.

**Before the first upgrade**, finish active sessions. Protocol 9 replaces the protocol 7 host and ends its terminals. Restarts between compatible protocol 9 hosts preserve detached workers for up to 30 minutes. A deliberate Quit and Stop Workers ends them immediately.

Rust launches the PTY supervisor and authenticates each office with the private token file. It rejects links and group-readable tokens. Concurrent requests for the same host share one startup. Private sign-in sessions use an inherited Unix socket pair without a filesystem listener. On shutdown the office waits for queued writes and detachment or stop before exiting.

The detached PTY runs the same pinned Ghostty WebAssembly module as the browser in the Rust `wasmi` interpreter. Rust owns the escape sequence scanner, Kitty graphics store, tracked placements, query responses and checkpoint generation. The helper has no JavaScript engine or fallback and embeds the WASM at build time. The server uses this same Rust implementation for screen previews, frame deltas, restored history and cursor tracking. CI compares the native preview against browser Ghostty and tests the signed PTY helper for exact checkpoints, replies and live shell reattachment.

## Native services

The shared server loads the signed `office-engine.node` from Helpers. In a checkout, `npm run build:desktop` compiles it into `native/engine/build`. Restart after rebuilding. The server requires the library on both paths. There is no fallback to older TypeScript policy. Independent offices must use the matching build.

The Rust crate in `src/desktop/engine` is independent of Node. `src/desktop/bindings` handles Node-API conversion and background work. Each office owns its services, each connection has its own request history, and a background operation never borrows state or sockets from the event loop. The server supplies socket facts and current worker observations, runs the I/O requested by Rust, and forwards SDK events. The native service owns these decisions.

- CLI options and environment, shutdown policy, local TLS certificate generation, startup text and pairing QR codes
- Floor registry, order, aliases, project discovery, cloning, cleanup safety, workspace containment, checkout and branch creation, forking, Git fetch and change inspection. Worktree cleanup requires matching Git registration
- Worker records, launch plans, seating, computer reservations, workspace setup and cleanup, command discovery, restart decisions, queue editing, capacity, turn transitions, orchestrator settings, submission history, prompt attribution and blocking decisions
- LAN, device, guest and Tailscale validation, credential persistence, guest scopes, request admission and outbound filtering
- HTTP routing, owner gates, device, guest and floor response plans, pairing, join links and refusal pages, update command tracking, once-only replies and audits, WebSocket admission and targeting, backpressure, terminal size restoration, tray summaries and companion preferences
- Hire and resume validation, team event journals, delivery decisions, remote worker credentials, inbox receipts and MCP identity checks
- Transcript ingestion, bounded per-client subscriptions, live revision tracking, snapshots and incremental changes compatible with the dashboard, bounded paging, cursor ownership, child sessions, workspace caches, linked images, narration, record projection and privacy filtering, voice profiles, playback state, transcript parsing and provider output validation
- Model and skill projections, hidden models and prompts, label preferences and credentials, label scheduling, cancellation, retry and session checks
- Chat history and presence, floor activity, visits, worktree setup revision checks, limit recovery and approval guards, wake filtering, remote routing, inbox cursors, delivery and telemetry storage and privacy
- Whiteboard asset containment, size limits, build scheduling, installation and publication state, link watchers, markup references and output validation. Native storage publishes blobs before the board manifest, retains leased snapshots for range reads and verifies existing capability links. The renderer schedules work, manages the disk cache, limits captures and handles preview capabilities, expiry, HTML templates and mark layout
- Terminal attachment, resizing, hook responses, answers, steering, boot and exit actions, queue edits and rollback, frame recovery, scheduling and guarded submissions after a screen change
- Voice call scheduling, provider selection, transcript cursors, interruption handling, live playback and audio framing, replay cache, provider subprocess management, cancellation and rewrite requests. Rust also prepares, redacts and sends Grok webhooks
- Team status and wait decisions, review and handoff policy, Git inspection, integration, conflict reporting and output limits
- Factory cloud worker state, reservation and startup, turn revisions, question reconciliation, rollback after failed delivery and polling after stream loss
- Whiteboard checkout, presentation receipts, Markdown links, binary assets and media validation, file and folder publication, app build supervision, cancellation, output limits and cache management. User-authored Vite projects run their own Node tooling
- Hook token checks and replay of pending worker events. The reader uses the same directory lock as the helper and skips a busy writer
- Local Droid profile merging, model and effort overrides, SSH projection without local hook commands or credentials, and argument filtering
- Subscription and benchmark projections, retry and polling policy, usage estimates and the local DroidProxy control client
- Factory account state, credential persistence, capability probes, quota windows and model gates. The server ignores probes that return after an account change
- Saved session indexing, model lookup and search in bounded transcript windows, including file identity checks and a background projection cache
- Image uploads and storage, cache limits, file signatures, containment and response checks. The binding accepts binary buffers directly
- Jira and Gemini Decisions request construction, responses and bounded HTTPS using platform trust. Injected transports, explicit cancellation and Node-specific proxy or certificate settings still use a bounded fetch adapter
- Board command validation and delivery, GitHub and GitLab issue, pull request and pipeline polling, paging and projections. Rust calls the provider CLIs directly with bounded output and deadlines
- Bundled skills and subagent setup, verified downloads, sign-in terminal input and progress, and Droid installation
- MCP team waits, typed owner responses and deadlines, event and question handling, owner and Whiteboard action planning, card and mark operations, read tracking, permissions, response formatting and visibility
- MCP Streamable HTTP framing, discovery and legacy initialization, JSON-RPC validation, progress, cancellation scope, tool visibility, remote admission, endpoint state and retries

The SDK entry points in `src/server/factory/sdk` retain the official Factory APIs for daemon sessions, live cloud events, model and skill discovery, and isolated labels. The app-owned office uses the Rust `FactorySdk` caller to discover models, commands and skills over bounded inherited pipes. At most two discovery processes run concurrently. The Rust reader projects only public fields before returning results. The private entry point has no network listener. Standalone offices still use the same SDK adapters in process. The Mac office runs a dedicated local SDK adapter. Rust controls the lifetime of the child and restarts it when the Droid executable or credentials change. Session provisioning returns only a session ID and a flag indicating whether the launching terminal needs the office's fallback key. A separate cloud adapter serves all active sessions for each connected Factory computer. Rust checks relay URLs, pins, request ordering and frame sizes. Rust also launches isolated label jobs, with bounded output, cancellation, filtered credentials and private temporary homes. Tests exercise the compiled bridge with a fake Droid and verify session lifecycle, stream delivery and cancellation with test providers. These checks cannot establish live account compatibility.

The JavaScript MCP server SDK is a development dependency for types and interoperability testing. Staging rejects it in production dependencies. The Rust implementation supports this office's stateless tools endpoint. The official client suite exercises legacy initialization and pinned 2026-07-28 discovery. The Node adapter supplies the HTTP request stream, Zod schemas, tool callbacks and abort signals.

## Remaining Node dependencies

- Factory's supported Node SDK is the agreed exception. Its local sessions, cloud streams, discovery and labels use separate SDK adapters. The independent office retains in-process adapters for local sessions and cloud streams.
- The office process still uses Node for private HTTP and event delivery, the main standalone WebSocket listener, worker callbacks, command effects, external integrations, the MCP tool callbacks, some provider I/O, live audio callbacks and browser capture. These are remaining migration work. They have no established requirement to run in Node.
- Whiteboard rendering uses Playwright for browser isolation, resource interception, socket blocking and tiled captures. The [Rust Playwright binding](https://github.com/padamson/playwright-rust) also ships a Node driver. Playwright documents [lower fidelity with CDP](https://playwright.dev/docs/api/class-browsertype#browser-type-connect-over-cdp). A sandboxed Chromium 159 loopback check saw a WebSocket upgrade reach the test server with CDP Fetch interception and again with Network.setBlockedURLs. Playwright routeWebSocket blocked the upgrade. A direct browser protocol implementation would have to preserve these restrictions across nested frames, popup targets and navigation before replacing the adapter. User-authored Whiteboard projects may also request npm.
- The original Fish voice provider runs in Rust on Mac. A user-modified or third-party voice provider may explicitly request a Node script through its provider manifest. Preserving that executable interface requires a JavaScript runtime for those specific scripts.
- Source and CI builds use npm, Vite and TypeScript for the shared UI and engine. Windows development uses `node-pty`. The Mac package excludes it. Rust starts SSH and prepares the profile and arguments locally. The remote computer uses portable Node scripts to install or remove its worker configuration and deliver hooks without installing a Mac binary.

## Checks

From the repository root, use stable Rust and Node with npm.

```sh
npm ci
npm run lint
npm run typecheck
npm run test:coverage
npm run test:desktop
cargo fmt --manifest-path src/desktop/Cargo.toml --all --check
cargo clippy --manifest-path src/desktop/Cargo.toml --workspace --locked --all-targets -- -D warnings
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
