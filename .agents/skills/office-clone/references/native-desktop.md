# Native desktop checks on macOS

Run the signed Mac app and headless Playwright separately against the same clone.

| What needs proof | Driver |
| --- | --- |
| Controls, layout and state inside the page | Playwright in `office-run.mjs` |
| Native menu bar, sheets, alerts and window metadata | `agent-desktop`, via the PID-scoped `desktop` helper |
| The window as the display shows it | `desktop.shot()`, not a page screenshot |

## Check the installed contract

Load `agent-desktop-macos` and read the installed core docs before using it:

```bash
agent-desktop skills get desktop
agent-desktop skills get platform
agent-desktop status
agent-desktop permissions
agent-desktop snapshot --help
```

`status` reports supported surfaces and nested permission states. The runner checks Accessibility before launching the clone. Screen Recording is additionally required for `desktop.shot()`, not for AX observations. If a required permission is denied, run `agent-desktop permissions --guide`, then recheck; only the owner can approve the system grant. Do not restart or relaunch their app to recover.

## One isolated run

Build, clone and start the office as described in [office-clone](../SKILL.md). Use a signed build from the same source at `release/mac-arm64/Droid Office.app`. The runner checks the signature and release team before launching. Keep the bundle intact. The runner supplies `--user-data-dir`, verifies the clone port in that profile's Quick Send endpoint and waits for a visible window. This establishes attachment, not page readiness. Inspect the screenshot or assert on a relevant Accessibility element before reporting what rendered.

```bash
node .agents/skills/office-clone/scripts/office-run.mjs "$T" native-steps.mjs \
  --source /absolute/path/to/built-checkout --desktop --out "$T/native-proof"
```

```js
// native-steps.mjs
export default async ({ desktop, log }) => {
  // A known target is cheaper than dumping the whole menu bar.
  const found = await desktop.find({
    surface: 'menubar', role: 'menuitem',
    name: 'Restart Office', exact: true,
  });
  if (found.matches.length !== 1 || !found.matches[0].ref_id) {
    throw new Error('Expected one Restart Office item');
  }
  log(await desktop.get(found.matches[0].ref_id, 'title'));
  await desktop.shot('office-window');
};
```

WKWebView does not support Chrome DevTools Protocol. This runner provides no Playwright page, storage injection, dialog acceptance or JavaScript evaluation in the native app. After reloads and menu actions, observe the resulting window again.

### Helper contract

- `desktop.windows()` returns only windows belonging to the launched PID, including hidden ones. Automatic selection considers **visible** windows only. If several qualify, it fails rather than guessing. Pass `{ windowId }` to an observation, or the second argument to `shot`, to disambiguate.
- `desktop.snapshot({ windowId?, surface?, root?, skeleton?, timeoutMs? })` returns AX data, with interactive refs and compact wrappers. Default observation budget is 3000 ms. A cold web view may need an explicit `timeoutMs: 25000`. Check `complete` and drill into a returned `root` when truncated. Do not skeleton menus, sheets or alerts; the helper disables skeleton mode for a surface.
- `desktop.find({ windowId?, surface?, root?, role?, name?, value?, text?, exact?, timeoutMs? })` returns at most **two** matches, enough to detect ambiguity. Default budget is 5000 ms. Require a single addressable match before acting. `root` cannot combine with `surface` or `windowId`.
- `desktop.get(ref, property = 'text')` and `desktop.is(ref, property = 'visible')` return the CLI's data, not a flattened string or boolean.
- `desktop.click(ref)`, `desktop.select(ref, value)` and `desktop.setValue(ref, value)` use **semantic, headless** delivery only. They accept only refs observed by this helper's session. A value write does not prove application-level commit or that every DOM callback ran.
- `desktop.shot(name, windowId?)` captures that native window to `<out>/<name>.png` and returns the CLI's data. It does not capture an arbitrary screen or silently fall back to a browser screenshot.
- Every call returns the CLI's `data`. A structured CLI error throws with `code`, `details` and `disposition` preserved. There are **no automatic retries**. Read `disposition.retry`: only `safe` permits a repeat. For uncertain delivery, observe what actually happened first.
- The runner owns cleanup. It exports `<out>/desktop-*/trace.html` and ends the session before quitting only its own app. Session state and raw snapshots are local artifacts, not files to commit or upload.

Take a fresh snapshot or find after a UI change; old refs are not durable selectors. A successful AX call is not proof of the intended effect. Read the affected region again. While a menu, sheet or alert is open, observe that surface rather than acting on the window behind it.

## Current boundaries

Web content can be incomplete in Accessibility snapshots. Use a separate headless run to test dashboard behavior and label those screenshots as browser evidence.

Window capture can fail when the native full-screen window is off the current Space, even with Screen Recording granted. Preserve the failure; don't focus the window or substitute page pixels and call that native proof. A display/input test that needs focus or real pointer/keyboard events requires explicit owner permission. This helper deliberately has no `--headed`, coordinates, key holds, clipboard or app-lifecycle fallback.

For the **already-running installed app**, use the accessibility path without restarting it or adding a CDP port. Read `agent-desktop list-windows --app "Droid Office"` and choose its exact PID and window ID. The isolated build has the same name. Observe with `snapshot --window-id <id>` or a scoped `find`. Do not change anything in their app unless the task calls for it.

`agent-desktop` does not record video. Use the system's own screen recording for motion. Native cursor overlays are presentation only, not evidence that a real pointer moved.
