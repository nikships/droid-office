# Server

- Compiled by `tsconfig.server.json` (NodeNext, Node types, no DOM) into `dist/server` with `.js` relative imports. Keep `src/client` unimported here.
- Keep top-level entry modules (`server.ts`, `workers.ts`, `team.ts`, and decomposed subsystem entries) as thin public facades over their sibling runtime/subsystem directories, preserving exported symbols at the entry path.
- Add CLI flags and `DROID_OFFICE_*` / `PORT` env options in `loadConfig` and `HELP` in `config.ts` (plus `.env.example`).
- Separate the two `.droid-office/` scopes: the office-wide directory (next to the started office: floors, connections, prompts, devices, orchestrator) and each floor checkout's directory (workers, scrollback, team, Whiteboard). Put new state files in the matching scope and list them in the **State.** bullet of [docs/guide/how-it-works.md](../../docs/guide/how-it-works.md).

## Rust engine

The server requires the matching native engine. Run `npm run build:desktop` before testing changes in `src/desktop/engine`, `src/desktop/bindings` or `src/shared/guest-rules.json`. Keep service state and decisions in the Rust crate, event-loop adapters in the server, and official Factory SDK imports in `factory/sdk`. Verify both `npm run test:desktop` and the affected web or mobile protocol tests.

## PTY host

The Rust `office-pty` executable runs detached so worker terminals survive server restarts. Bump `PTY_PROTOCOL` in `ptys.ts` and `VERSION` in `src/desktop/src/bin/office-pty.rs` together when changing the host, its wire format, or its `src/desktop/src/pty/` checkpoint engine. A mismatched host is replaced and its sessions are lost. Server-only edits in `ptys.ts` need no bump.
