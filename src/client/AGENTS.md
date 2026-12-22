# Client

- Vite root configured by the repository root's `vite.config.ts` (register every shipped HTML entry in `build.rollupOptions.input`; static files in `public/` serve from `/`). Typechecked by `tsconfig.client.json` (Bundler resolution, DOM, no Node types, extensionless relative imports including `../shared/*`), using the root `package.json`.
- The workspace at `/dashboard` lives in `dashboard*.ts` (with `dashboard/` and `dashboard-pane/`), DOM modals and panels in `ui/` (with its own `AGENTS.md`), terminals in `term-engine/`, calls in `voice/` (`quick-call.html` is the Mac Quick Send helper's call page), and styles in `styles/` (ordered by `style.css`).
- Keep modules imported by `tests/` free of `window` and `document` calls at import time so `node --import tsx` loads them cleanly.
- Send and receive `ClientMsg` and `ServerMsg` (`src/shared/protocol.ts`) through `net.ts`, updating server handlers and client readers together.
- Verify interactive changes in the running office with the [`office-clone`](../../.agents/skills/office-clone/SKILL.md) skill. Give new controls an `aria-label` or role and a stable class or `data-*` handle so drives can reach them.
- Source hot reload (Settings → Office & floors, or Vite on `:5173`) reloads the full page and never restarts the server ([docs/guide/development.md](../../docs/guide/development.md#source-hot-reload-with-the-normal-local-launch)).
