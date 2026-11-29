# Shared Thread detail

A share link gives the viewer three ways to read the same conversation, without changing what the owner sees or what the link permits.

## Sub-features

- `shared-thread-detail` switches among Compact, Balanced and Detailed without leaving the Thread.
- `shared-thread-remember` keeps the selected level after a browser reload.

## How to get to it (user POV)

- Open a view or edit share link and pick a worker. A single-worker link opens its Thread directly.
- Choose **Thread detail** at the top of the conversation.

## Driving it with Playwright

Preconditions: The isolated clone passes `doctor.sh`. Use a real share link from that clone with a pinned Tailscale stub and a loopback relay. To verify transcript content live, open a Thread with a completed tool-using turn.

- **Change detail.** Use `getByRole('combobox', { name: 'Thread detail' })` at 1440×900 and 1024×700. Select Compact and open a one-line reply with its summary. Select Balanced and check that the reply is visible and completed work is folded. Select Detailed and check that individual tool rows are visible, with their detail buttons reporting `aria-expanded=false`.
- **Reload.** Reload on Detailed and reopen the same Thread if needed. The selector still reads Detailed. The owner page has no guest selector.
- **Captured turn regression.** Run `node --import tsx --test tests/dashboard-guest-pane.test.ts` for both view and edit links, including row counts against the captured transcript.

## Gotchas

- A normal clone keeps sharing locked. Never point a clone at the real Tailscale executable to test this control.
- Without a completed turn, the live check proves reachability and persistence, not row rendering.
- Keep the link token out of screenshots and logs. Revoke the scratch link and clean up the clone afterward.
