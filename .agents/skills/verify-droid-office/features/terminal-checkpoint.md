# Live terminal reconnect

Opening or reconnecting to a running terminal continues on the screen and at the input state the program had before the attach.

## Sub-features

- `terminal-checkpoint` restores an active alternate screen, unfinished VT input and the normal screen underneath.
- `terminal-restart` reclaims a running PTY and its checkpoint when the office restarts on the same host protocol.

## How to get to it (user POV)

- Click **Shell** in the sidebar and type a command in its terminal.
- Open that same shell in another browser or the Mac app, or from **Workers** in a paired Android or iOS companion.

## Driving it with the isolated office

Preconditions: `launch.sh` has started this build and `doctor.sh "$RUN"` passed.

- **Reattach to a running program.** Run `scripts/drive.sh "$RUN" scripts/steps/terminal-checkpoint.mjs terminal-checkpoint` using the paths under this skill. The driver hires a Shell, leaves a program on the alternate screen, then attaches, reloads and reattaches a second page to the same session.
- **Continue unfinished output.** Enter on the second page releases the rest of a truecolor sequence in the shell. Both terminals show the new text, and `proof.json` records `rgb(17, 34, 51)` from the cell the second page rendered. Enter again restores the original normal screen in both terminals.
- **Exercise a detached restart.** Run `node --import tsx --test tests/ptyhost-checkpoint.test.ts` from the repo root. The old PTY PID remains live, receives one exact suffix and restores its normal history. This is a PTY process test, not a browser drive.

## Gotchas

- The terminal must attach after the program entered the alternate screen and before it completes the split sequence. Running a command containing the whole marker as one literal may match the echoed shell command instead of the terminal output.
- Use one build on the office and its clients. The migration from the old host protocol replaces existing PTY sessions; the same-version restart is the one that preserves the PTY.
