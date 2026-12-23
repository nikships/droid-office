---
name: office-clone
description: Clone the owner's installed Droid Office and drive this checkout's build against it (`office-run.mjs`, headless browser or isolated signed Mac app with Accessibility) without touching `:4600`. Use for running-office checks, bug repros, and PR screenshots.
---

# Testing on a clone of the owner's office

A clone copies the owner's installed office (floors, repositories, Factory and Jira connections, Whiteboards and browser settings) into a scratch directory with no workers, served by this checkout's `dist/`. Use it as the default target for running-office checks, bug repros, and PR screenshots.

## 1. Clone

Build this checkout first (`npm ci` or `npm run build`); `clone-office.sh` invokes `droid-office browser path` from `dist/`.

```bash
.agents/skills/office-clone/scripts/clone-office.sh          # prints $T, e.g. /tmp/office-clone-Kk3x
```

Source resolution order: `--office DIR`, `$DROID_OFFICE_HOME`, `officeDir` in `~/Library/Application Support/com.nikships.droid-office/settings.json`, then `~/droid-office`.

| Copied | Source |
| --- | --- |
| Office config (`factory.json`, `jira.json`, `floors.json`, `orchestrator.json` settings, prompts, subagent settings, theme, paired devices) | `<office>/.droid-office/` |
| The three smallest Git project floors as local clones keeping the real `origin` (all if fewer than three) | ranked by estimated tracked bytes from the local Git index, then floor ID |
| Per-floor state (Whiteboard, team) and Home floor state | `<floor>/.droid-office/`, `~/.droid-office/` |
| Browser settings from a Chromium profile, when present | `localStorage` LevelDB of the app's `office-companion` partition (`uv`). WKWebView storage is separate and is not exported. |
| Droid settings (custom and DroidProxy models, defaults, favorites), never Droid's login or DroidProxy's control file | `~/.factory/settings.json` → `$T/home` |

Other floors retain their office state without a Git checkout. Use a checked-out floor for repository or worker tests. Home does not count toward the three.

Clones omit `telemetry.json` and `telemetry/`. Enable recording in the clone's Settings → Office & floors or set `DROID_OFFICE_TELEMETRY=on` for that run.

**Excluded or disarmed so starting the clone cannot resume live sessions or mutate real issues:** `workers.json`, `cloud-workers.json`, `guests.json`, the entire `/orchestrator/` session directory, `remote-workers.json`, `remote-mcp.json`, `tailnet-https.json`, `guest-funnel.json` (the owner's public Funnel mapping), PTY/hook sockets (`pty.sock`, `pty-host.*`, `hook-port`), `scrollback/`, `worktrees/`, `drops/` and `images/`.

**No installed office (`--fresh`):** mutually exclusive with `--office`; creates an office whose one project floor is a local clone of this checkout, with default browser settings (`DROID_OFFICE_BROWSERS_PATH` overrides the browser cache). Prefer a real owner clone whenever one exists.

Done when `clone-office.sh` exits `0` and prints `$T` containing `start.sh`. If `local-storage.json` is absent, the browser uses default settings.

## 2. Start

```bash
T=/tmp/office-clone-Kk3x     # path printed by clone-office.sh
npm run build                # start.sh serves this checkout's dist/
$T/start.sh                  # run with fireAndForget; prints URL (port 4677 or next free)
```

- Launch `$T/start.sh` with `fireAndForget` (a `&` job inside a one-off shell dies when that shell exits).
- `start.sh` binds `127.0.0.1` with `--home $T/office --projects $T/floors` and `HOME=$T/home`, isolating Home-floor state and PTY hosts inside `$T` while preserving `GH_CONFIG_DIR`, `GIT_CONFIG_GLOBAL`, `factory.json` and Whiteboard Chromium.
- **Droid is signed in.** `start.sh` exports `FACTORY_API_KEY` from the clone's `factory.json` (an exported `FACTORY_API_KEY` wins), and `$T/home` holds a copy of the owner's `~/.factory/settings.json`, so the hire picker offers the owner's models (DroidProxy ones included) and Droid workers run. DroidProxy's control file stays out: its token lets an office rewrite the owner's real Droid settings, so a clone's Settings → Subscriptions cannot read or change DroidProxy. Without a Factory key it prints that workers are signed out. The scratch `HOME` is required: the owner's office folder can be their home, so a real `HOME` would resume their live workers and share their PTY host. Never point a clone at the real `HOME`, copy `~/.factory/` auth files, hand-build another scratch home, or export the key yourself. Every process the clone starts (Shell workers included) sees `FACTORY_API_KEY`: never echo it or print the environment in a clone terminal.
- After any source edit, rerun `npm run build` and restart `$T/start.sh`; clone state persists across restarts.
- `start.sh` exports `DROID_OFFICE_REMOTE_MCP`, `DROID_OFFICE_TAILNET_HTTPS` and `DROID_OFFICE_GUEST_SHARING` as `off` unless the run sets them, so a clone never changes the owner's Tailscale Serve or publishes anything through Funnel, even when the copied `guest-links.json` has external sharing on. `DROID_OFFICE_GUEST_SHARING=on` is refused (exit 2) unless `DROID_OFFICE_TAILSCALE_BIN` names a stub `tailscale`; the office then runs only that executable, with no fallback to the installed CLI.

## 3. Drive: `office-run.mjs`

Run one self-contained browser session per check (holding an `agent-browser` daemon across office restarts drops to a 30s-closing headless Chrome):

```bash
node .agents/skills/office-clone/scripts/office-run.mjs "$T" steps.mjs --out /tmp/shots
```

`office-run.mjs` reads the port from `$T/start.sh` (refusing `:4600`), launches Playwright's cached headless shell, seeds `localStorage` from `$T/local-storage.json`, opens `/dashboard`, waits until the top bar's connection dot reports a live floor, runs `steps.mjs` (or saves `<out>/office.png` if omitted), auto-accepts native `alert()`/`confirm()`, prints page errors, and closes the browser. Exit `1` writes `failure.png`. Server state persists across runs.

Steps export one default async function that gets Playwright's `page` and these helpers:

```js
// steps.mjs
export default async ({ page, js, click, shot, sleep, waitFor, reload, log, url, out }) => {
  await click('[data-tel="settings.open"]');                 // first match, or the first whose text fits
  await click('.settings-tab', /Connections/);
  await shot('connections');                                 // <out>/connections.png
  await page.keyboard.press('Escape');
  await click('.dash-side button.dash-hire', 'Hire Droid');
  await page.fill('form.hire-workbench textarea', 'Say hi');
  log(await js(() => document.querySelector('form.hire-workbench')?.innerText));
};
```

| Handle | What it is |
| --- | --- |
| `button.dash-floor-chip[data-floor="<id>"]` | A floor tab; the open one has `aria-current`. Tabs that don't fit fold under **+N more**. |
| `button.dash-row-open[data-worker="<id>"]` | A worker's row in the sidebar (`orchestrator` is the Orchestrator) |
| `.dash-side button.dash-hire` | **Hire Droid** and **Shell** |
| `.dash-pane.focused`, `.dash-pane-name`, `.dash-home` | The focused pane, its worker's name, **Send home** |
| `.office-wterm .term-grid`, `.office-wterm textarea` | The live terminal's text and its keyboard input |
| `.dash-boards button`, `[data-tel="whiteboard.open"]`, `[data-tel="settings.open"]` | Top bar boards, Whiteboard and Settings |

The steps in [`verify-droid-office`](../verify-droid-office/SKILL.md)'s `scripts/steps/` are working examples; `shell-journey.mjs` there exports hiring, typing into and dismissing a Shell.

### Native Mac runs

Use `--source /absolute/path/to/built-checkout` with a Developer ID signed Rust build in `release/mac-arm64/Droid Office.app`. The runner verifies the bundle, creates a fresh profile under `--out`, checks the app attached to the clone port and scopes `agent-desktop` to that PID. It quits only that process. Read [the native guide](references/native-desktop.md) for permissions and sample steps.

Native steps receive `{ desktop, sleep, log, url, out }`. The `--desktop` helper is automatic with `--source`. Without steps, the runner saves the visible window as `office.png`. Inspect that image before claiming dashboard readiness. WKWebView uses an ephemeral store for these runs and has no CDP connection for Playwright. Run page and localStorage checks separately without `--source`.

## 4. Real-account boundaries

Use real account state (unit-test stubs follow [tests/AGENTS.md](../../../tests/AGENTS.md)). When an item to verify is absent from the owner's account, create it through the product or API after getting owner approval for paid or external writes, and delete it during cleanup; never substitute mocked APIs, seeded data or empty `git init` repos.

- **Factory & GitHub**: reads are free; creating/deleting computers or Environments, starting cloud sessions, or opening/commenting on issues and PRs mutates the real account or repository. Ask first unless already authorized, track every created resource, and delete it afterwards.
- **Local workers & Orchestrator**: Droid in the clone is signed in (see section 2), so a completed hire runs a real session on the owner's credits. Hire when the task's verification needs a live worker, keep tasks short and local, and send workers home afterwards. Never edit the owner's own Droid settings. For cheap live test/repro hires, use native Factory Haiku 5.5 (`claude-haiku-5-5`, 0.04x) or DroidProxy Luna 6 / Haiku 5.5 (never legacy `claude-haiku-4-5-20251001`, 0.4x). Record the actual model used and honor any no-push/no-PR limits.
- **Cloud workers**: launch real Factory sessions; send them home and delete their artifacts when finished.

## 5. Clean up

Stop the clone server and only the detached `droid-office-ptys` hosts whose sockets live inside `$T` (sockets outside `$T` belong to the owner's live office):

```bash
kill <start.sh pid>
lsof -t "$T"/office/.droid-office/orchestrator/.droid-office/pty.sock "$T"/home/.droid-office/pty.sock "$T"/floors/*/.droid-office/pty.sock 2>/dev/null | xargs kill 2>/dev/null
rm -rf "$T"
```

Cleanup is complete when the clone's port is free, no socket under `$T` remains open, `$T` is deleted, and every Factory or GitHub resource created for the check is removed.
