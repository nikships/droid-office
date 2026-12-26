# Whiteboard app card

Edit `src/App.tsx` and `src/app.css`. The office installs dependencies and rebuilds on save. Add packages here with `npm install <pkg>`. Keep `build` ending in `vite build`: the office appends its own output directory and ignores `dist/`.

- `src/factory.css` provides a transparent background. The live pane can be narrower than the 1280px PNG.
- Give comment targets stable `data-wb-id` values. `src/whiteboard.ts` handles shared card state. Skip side effects when `rendering()` is true. Keep secrets out.
- For keyboard controls, the play area needs focus to receive keys without interfering with the rest of the office.

Before handoff:

1. Run `npm run check` here. Confirm the latest save shows `App build: ok` in `whiteboard_read { cards: [id], peek: true }`. Fix errors from its log and save again. A failed build leaves the previous version visible.
2. Call `whiteboard_card { action: "preview", card: id }`. Open the private local `previewUrl` (10 minutes), not a dev server or stored blobs. Reload resets isolated state. No real Whiteboard actions or pings are sent, but app network calls still run.
3. Playtest at 1280, 640 and 360 px. Click inside before using keys. Check the main flow, reset and clipping. Read again with `peek: true` for preview bridge status, stale builds and runtime errors. Fix and repeat before presenting. Share the card, not the preview URL.
