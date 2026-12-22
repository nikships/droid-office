# Hire a worker

The owner hires a worker on the open floor: a Droid with a task and model, or a plain Shell. Its row appears in the sidebar, its pane opens with the live terminal or Thread, every other client lists it, and the owner can send it home.

## Sub-features

- `hire-shell` hires a Shell with the sidebar's **Shell** button.
- `hire-terminal` runs a command typed into the Shell's live terminal and shows its output.
- `hire-second-page` lists the worker on a second page at `/dashboard`.
- `crew-deck` opens the same worker from another floor via **All workers**.
- `hire-send-home` sends the worker home from its pane header.
- `hire-droid-dialog` opens the Droid hire window (`✨ Hire a worker`) with **Hire Droid**.
- `hire-resume` finds a local conversation by task and starting folder, then continues it with a new worker.
- `hire-fork` copies a local conversation into a separate session.

## How to get to it (user POV)

- Click **Hire Droid** or **Shell** in the sidebar. An empty pane offers the same hire.
- Click a worker's row to open it. Its pane header has **Changes** and **Send home**.
- For local Droid workers, **Settings → Workers → Guidance** selects Off (default), Messages or Messages + thoughts.
- **Hire Droid** opens `form.hire-workbench` and its Library; a guest gets it without `.hire-resume` or `.hire-recent`.
- On Android, the hire screen (see [Android Workers list](./android-workers.md)).

## Driving it with drive.sh

Preconditions:

- `doctor.sh "$RUN"` passes.
- The open floor is below its worker limit.

- **Full journey.** Run `.agents/skills/verify-droid-office/scripts/drive.sh "$RUN" .agents/skills/verify-droid-office/scripts/steps/hire-shell.mjs hire-shell`. Exit code `0`. The transcript has one `step` line per check below, and `$EVIDENCE/hire-shell/proof.json` records them. `shell-journey.mjs` holds the hire, typing and send-home steps that other drives reuse.
- **Hire a Shell.** Click `.dash-side button.dash-hire` with the text `Shell`. Within 30 s a new `button.dash-row-open[data-worker]` appears and its pane opens. Shot `02-shell-hired.png`.
- **Run a command.** Remove the previous probe file, focus `.dash-pane.focused .office-wterm textarea`, type `echo <marker> | tee "$VERIFY_OUT/shell-wrote.txt"` (substitute the shell-quoted absolute output path) and press Enter. `shell-wrote.txt` holds the current marker within 15 s.
- **Read the terminal.** A line of `.dash-pane.focused .office-wterm .term-grid` is exactly the marker. Shot `03-terminal.png`.
- **Second page.** Open `/dashboard` in a second page and click `button.dash-floor-chip[data-floor="<floor id>"]` to select the worker's floor. `button.dash-row-open[data-worker="<id>"]` appears, with an `aria-label` that starts `Open <name>, ready:`. Shot `04-second-page.png`.
- **Crew deck.** From a different floor in `/dashboard`, click `.dash-all-workers` and then `.dash-building-worker[data-worker="<id>"]`. The active floor changes to the shell's floor and `.dash-pane-name` shows its name. Open **All workers** again, then **Workspace**; the pane remains. After the last worker goes home, the deck says **No workers in the building yet**. A shell has no model or generated update.
- **Crew deck dismissal.** Hire a Droid with its own worktree on a checked-out clone floor. From another floor click the sibling `.dash-building-dismiss` beside `.dash-building-worker[data-worker="<id>"]`. Check `form.send-home .note.good` and the delete-both selection, then Escape and verify the card stays. With a new untracked file, reopen and check `.note.warn` and **Keep both**. Remove the test file, reopen, confirm once and check that the card, Git worktree and local branch disappear without changing the active floor. For a shell, expect only the simple confirmation.
- **Send home.** Click `.dash-pane.focused .dash-home`, which opens `[role=alertdialog][aria-label="Send <name> home?"]`. Click its `Send home` button. The worker's row disappears within 30 s. Shot `06-gone.png`.
- **Workbench.** At 1440×900 and 1024×700, click **Hire Droid** and check `form.hire-workbench` (the first task is optional). Change `#hire-models` and the Effort slider. On a Git floor with other checkouts, open **Add repositories**, search, select a project and click **Done**. Confirm `#wt-toggle` is checked and switching it off clears the selection. Escape closes a nested dialog before the Workbench. Do not submit unless the owner asked for a real Droid hire.
- **Library.** Write a draft, click **Resume a worker**, then click **New task instead**. Verify that the original draft, model and effort remain. Check that Escape and the close button also return to Workbench.
- **Fork.** Hire Haiku 5.5 with a unique word to remember. Wait for its reply and send it home. Check `.hire-recent .list-row` on that floor. Click the row, verify `.lib-detail` and type a follow-up. Press Option+Enter in the search box. Verify a distinct local session ID, the remembered word and an unchanged original reply. Send the copy home.
- **Resume.** On another floor, open **Resume a worker** and verify the conversation is absent from **This floor**. Choose **Everywhere**, search by the remembered word, filter by folder and check the saved model, effort and transcript. Use the arrows to select the original. Ask for the word and current directory without repeating either, then **Resume & send**. Check the original session ID and new reply in the clone's local history, then send the worker home.

### Memory reminders

These are manual checks, separate from the `hire-shell.mjs` drive.

- **Memory settings.** At 1440×900 and 1024×700 open `[data-tel="settings.open"]`, `#settings-tab-workers` and the `Memory reminders` radiogroup. Verify it defaults to Off and that Off, Messages and Messages + thoughts persist in the clone's `subagents.json`.
- **Memory steering.** If Gemini is connected and remote checks are authorized, select Messages. Hire Haiku 5.5 with “That needs you to sign in.” as the fictional final reply with no tool calls. Check the clone transcript for exactly one reminder, even if the worker reports another blocker. Send the worker home.

Memory reminders use Gemini Decisions 2 with the shared Gemini API key. When Gemini is not connected or the key is rejected, checks are skipped.

Gemini receives the full rendered `⛬` reply or enabled visible `Thinking:` block without clipping or redaction. Only text still in the terminal buffer is available. Checks do not read tool calls or session files. The office combines Gemini scores with cues about access, configuration and operational handoffs.

Checks run serially and may be skipped under load. A positive check sends a fixed steering prompt without interrupting the worker: a running command may finish before Droid acts on it, and a resting worker starts a follow-up. Drafts, menus and stale results are skipped. Replies to reminders are still checked, but only one reminder can be sent until new input.

## Gotchas

- A Droid hire in a clone runs `droid` signed in with the office's Factory key (a fresh office has none, and its workers stay signed out). Open the window freely. Finish a Droid hire only when the owner asks or the task needs one, use native Factory Haiku 5.5 (`claude-haiku-5-5`, 0.04x) or DroidProxy Luna 6 / Haiku 5.5 (never legacy Haiku 4.5 at 0.4x), and send it home afterwards.
- A worker with a worktree gets the send-home sheet with cleanup choices, not the `Send <name> home?` confirm. A Shell never has a worktree.
- The office refuses a hire at its worker limit with a toast. The steps file then times out waiting for the worker. Read `02-shell-hired.png`.
- Names are random (`Pixel 🐚`). Always look the worker up by id, never by a fixed name.
- The shell echoes the command, so the marker is on screen before the command ran. Match a whole terminal line, or the file it wrote.
