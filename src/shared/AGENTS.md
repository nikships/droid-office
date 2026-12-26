# Shared

- Compiled by both `tsconfig.server.json` (Node, no DOM) and `tsconfig.client.json` (DOM, no Node). The shared target is ES2022 without Node or DOM globals. NodeNext resolves relative imports with `.js` extensions (client callers omit extensions).
- Shared domain logic (`layout.ts`, `nav.ts`, `status.ts`, `prompts.ts`, `thread-presentation.ts`, `team.ts`, `whiteboard*.ts`, `kitty.ts`) and brand/Whiteboard SVGs (`svg/`) live here.
- `protocol.ts` defines `ClientMsg` and `ServerMsg`. Endpoints: server handlers (`src/server/server-runtime/`, `src/server/server.ts`, `src/server/floor.ts`), web client (`src/client/net.ts`, `src/client/state.ts`, `src/client/ui/`), and Android (`android/.../core/Protocol.kt` when mobile reads the field).
