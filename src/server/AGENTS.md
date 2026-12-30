# Server

- Compiled by `tsconfig.server.json` (NodeNext, Node types, no DOM) into `dist/server` with `.js` relative imports.
- `server.ts`, `workers.ts` and `team.ts` expose APIs backed by sibling runtime and subsystem directories.
- `config.ts` defines CLI flags and `DROID_OFFICE_*` / `PORT` env options in `loadConfig` and `HELP`. See also `.env.example`.
- The two `.droid-office/` scopes are the office-wide directory (next to the started office: floors, connections, prompts, devices, orchestrator) and each floor checkout's directory (workers, scrollback, decor, team, Whiteboard). See **State.** in [docs/guide/how-it-works.md](../../docs/guide/how-it-works.md).

## PTY host

`ptyhost.ts` runs detached so worker terminals survive server restarts, and a newer server replaces a running host only when `PTY_PROTOCOL` (`ptys.ts`) changes. Bump `PTY_PROTOCOL` in the same change whenever editing code the host executes: `ptyhost.ts`, `screen.ts`, the `src/shared/` terminal code they run (`vt-scanner.ts`, `office-ghostty/`, `kitty.ts`), or `ptyhost.ts`'s imports from `ptys.ts` (`SCROLLBACK`, `readMessages`, `SpawnOpts`, `ToHost`, `FromHost`); server-only edits in `ptys.ts` need no bump.
