# Local telemetry

The owner can record office activity on the host and investigate an incident with the local CLI, even after the office stops.

## Sub-features

- `telemetry` covers opt-in, listener teardown, click-to-worker correlation, companion errors, sessions and minute samples.
- `telemetry-mcp` covers successful calls, invalid arguments and failed authentication.
- `deletion` covers cancel and confirmed deletion.

## How to get to it (user POV)

- Open **Settings → Office & floors → Local telemetry** in the local 3D office.
- Run the [telemetry CLI](../../../../docs/telemetry.md) against the office folder shown on the card.

## Driving it with drive.sh and the CLI

Preconditions: `doctor.sh "$RUN"` passes. Use a disposable clone without `DROID_OFFICE_TELEMETRY`. Clones start without the owner's logs or preference.

- **Toggle.** `await open('settings')`, then click `#settings-tab-office`. Check Off and zero bytes. Click `[data-tel="telemetry.toggle"] + .track`. Check the card shows On and a growing size. Compare window click, submit, keydown, error and unhandledrejection listener counts in DevTools before, during and after opt-in. Each should gain one and return to baseline. Turn it back on.
- **Trace.** Follow [Hire a worker](./hire-worker.md) to run a Shell command that writes a receipt in `$RUN` and exits with a distinct nonzero code. Click the Run button. Verify the file, then use `around` and `trace --aid` to join `worker.send`, `worker.prompt` with the full command, and the worker's exit by ID. Send the worker home.
- **Companion.** Open `/dashboard` in a second page. Throw a named error inside `setTimeout` on that page, wait for a minute sample and close it. Check `ui.error` for the named stack, `perf.sample` for browser and server rows and the matching `ws.session` pair for lifetime.
- **MCP.** Use [Office MCP](./office-mcp.md) with a live local Droid. Check `team_status`, `team_hire`, invalid `worktree: 42` and a wrong bearer. Compare the recorded results with the replies, check the validation path and `401 bad_token` and assert neither credential appears in any segment. Dismiss both workers.
- **Delete.** Click `[data-tel="telemetry.delete"]`, cancel with Escape and check the rows remain. Repeat and click **Delete all**. Verify Off, zero bytes and an empty CLI result.

## Gotchas

- Use the parent of `.droid-office` from the card, which can differ from `$RUN/office`. Allow the client batch and the server queue to flush before reading.
- Disable recording before inspecting retained history if you need an unchanging count. Deletion stops recording and removes that history.
