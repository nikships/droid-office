# Worker Thread

A worker's Thread reads its conversation as messages, and the tool calls and thinking between them. Thread view settings (Settings → Thread: Work between replies, Tool steps, Tool calls, Thinking) change how that work shows, live and once it is done. The web companion, the Mac companion and the office's terminal Thread view render the same rows (`src/client/ui/worker-thread/`), so a Thread check runs in the web companion.

## Sub-features

- `thread-live` shows a running turn as it happens: the live thought, pending tools and the current stretch of work.
- `thread-fold` with "Work between replies" set to "Fold into one line", folds each stretch into one line, running work included, whose label says what it is doing ("Running 3 commands · Reading a file") and turns past tense when it ends.
- `thread-steps` with "Show each step" (the default), shows each tool row and thought.
- `thread-done` shows the finished turn at 1440×900 and 1024×700.

## How to get to it (user POV)

- Web companion (`/dashboard`): pick a worker, then **Thread** in its pane header. Settings (gear) → Thread holds the view settings.
- Office: E at a worker's desk, then **Thread** in the terminal window.
- Android: a worker's screen, Thread tab (its own Compose renderer; check it on Android when the change touches `android/`).

## Driving it with thread.mjs

Preconditions:

- Launch with `scripts/launch.sh --companion` (skips the 3D scene). `start.sh` signs the clone's Droid in with the office's Factory key, so hires run as the owner with no extra setup.
- The default hire uses native Factory Haiku 5.5, else DroidProxy Haiku 5.5, else DroidProxy GPT 6 Luna (the owner can hide native models in Settings → Models), and edits no files.

- **Live and finished turn.** `node .agents/skills/verify-droid-office/scripts/thread.mjs "$RUN" --view '{"work":"fold"}'`. Exit code `0`. The transcript prints one line each time the Thread changes (`t=12s working rows=2 folds=[{"label":"Running 2 commands","live":true,"open":false}]`), `$EVIDENCE/thread/live-NN.png` shows each change, `done-1440x900.png` and `done-1024x700.png` the end, and `samples.jsonl` holds every snapshot. The worker it hired is sent home.
- **Opened while running.** Add `--open-live`: the driver opens the running fold once it appears; later samples must keep `"open":true` through the turn's end.
- **Default view.** `--view '{"work":"steps"}'` (or no `--view` with the owner's saved settings) shows the step rows; `folds` stays empty.
- **Another task or worker.** `--prompt "…"` gives the hire a different task; `--worker <id>` samples a worker that already exists (no hire, nothing sent home).

## Gotchas

- Do not drive the 3D office for a Thread check. `/dashboard` renders the same Thread without shader warm-up, and `thread.mjs` already handles floor tabs folded under "+N more", the model picker and sending the worker home.
- Prompts that name tools ("use Execute") can be refused by a Droid that only runs tools through Script. The default prompt names commands, not tools.
- `--view` merges into the owner's saved `droid-office.thread-view` for this run's tab only.
- A worker the driver could not send home is named in the transcript; send it home before `cleanup.sh`.
