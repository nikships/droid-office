# Mac companion

The Rust crate here builds the host, Quick Send, PTY supervisor, worker helper and packager. Keep the shared dashboard in `src/client`. Read [Mac runtime and validation](../../docs/mac-runtime.md) before changing a process boundary.

- Keep one AppKit office window on the main thread. Delegate callbacks enqueue events. A modal or a nested run loop can reenter AppKit while the host is mutably borrowed.
- Treat WebKit content as untrusted. Restrict top-level navigation to the active office and send external links to Launch Services. Never expose a filesystem, shell or general IPC bridge to the page. Quick Call has its own narrower policy.
- Retain `~/Library/Application Support/com.nikships.droid-office` and the log directory `~/Library/Logs/Droid Office`. Ordinary `--user-data-dir=<folder>` runs only attach to an existing, non-default office. For packaged tests use a signed, unmodified app and an isolated profile.
- Closing the window and Cmd+Q leave the office behind the menu bar. Option+Cmd+Q stops the owned engine with SIGTERM, preserving workers. Quit and Stop Workers uses SIGINT after confirmation. Never stop an independently started office.
- Only the Rust listener can mark an incoming local desktop socket. Keep the private directory mode 0700. Deny origin, device and guest bypasses, including over upgraded connections.
- Keep macOS 14 and Apple silicon gates aligned in `app.rs`, `build/Info.plist`, the deployment target and the update metadata. Sign helpers before the outer app. Only the bundled Node binary gets JIT permissions.
- Reject untrusted update paths and URLs. Verify the ZIP digest, expected version, signed bundle identifier and developer team, and Gatekeeper before replacement. Keep rollback and cancellation tests.
- Run `npm ci` from the root, then `cargo fmt --check`, `cargo clippy --locked --all-targets -- -D warnings` and `cargo test --locked` here. The built dashboard test needs the root build output. Regenerate menu icons with `tools/tray-icon.py`.
