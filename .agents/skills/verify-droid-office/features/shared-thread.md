# Shared Thread detail

A share link gives the viewer three ways to read the same conversation, without changing what the owner sees or what the link permits.

## Sub-features

- `shared-thread-detail` switches among Compact, Balanced and Detailed without leaving the Thread.
- `shared-thread-remember` keeps the selected level after a browser reload.

## How to get to it (user POV)

- Open a view or edit share link and pick a worker. A single-worker link opens its Thread directly.
- Open the Settings gear in the top bar. Choose **Thread detail** or a theme under **Appearance**.

## Driving it with Playwright

Preconditions: The isolated clone passes `doctor.sh`. Use a real share link from that clone with a pinned Tailscale stub and a loopback relay. To verify transcript content live, open a Thread with a completed tool-using turn.

- **Change detail.** Open `getByRole('button', { name: 'Settings', exact: true })` and use `getByRole('combobox', { name: 'Thread detail' })` at 1440×900 and 1024×700. Close the modal after each change. Check the reply previews in Compact, full replies and folded work in Balanced, and individually closed tool rows in Detailed.
- **Appearance and reload.** Pick an artwork theme and verify the backdrop changes without closing Settings. Reload, open Settings again, and check both choices were saved. Press Escape to close. The modal has no owner controls.
- **Captured turn regression.** Run `node --import tsx --test tests/dashboard-guest-pane.test.ts` for both view and edit links, including row counts against the captured transcript.

## Gotchas

- A normal clone keeps sharing locked. Never point a clone at the real Tailscale executable to test this control.
- Without a completed turn, the live check proves reachability and persistence, not row rendering.
- Keep the link token out of screenshots and logs. Revoke the scratch link and clean up the clone afterward.
