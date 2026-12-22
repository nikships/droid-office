# Website sections

The public marketing site at https://droid-office.web.app is one landing page of numbered sections: hero, workspace, tour, agents, pocket, why, workers and install. Each has a heading and real screenshots of the apps.

## Sub-features

- `site-sections` renders every section with its heading.
- `site-tour` switches the tour panel with its tabs (`#tour-panel`, `tab-<id>`).
- `site-console` loads with no console errors.

## How to get to it (user POV)

- Open the site and scroll, or follow the header links to `#workspace`, `#tour` and the other ids.

## Driving it with website-sections.mjs

Preconditions:

- `npm ci` at the root (the website is an npm workspace).
- Port 5199 is free, so the run does not take the office's Vite port 5173.

- **Serve.** Run `npm run dev --workspace website -- --port 5199 --strictPort` as a background process in its own process group. Vite prints `Local: http://127.0.0.1:5199/`.
- **Check the sections.** Run `node .agents/skills/verify-droid-office/scripts/website-sections.mjs http://127.0.0.1:5199/ "$EVIDENCE/website"`. Exit code `0`. It prints one `section <id>: <heading>` line for each of the eight ids, saves `section-<id>.png` for each, and writes `website.json` with the page's console errors.
- **Stop.** Kill the dev server's process group, and only that.
- **Production build.** Run `npm run build:website`. Exit code `0`. `website/dist/index.html` exists.

## Gotchas

- `npm run dev:website -- --port …` does not reach Vite through the workspace script. Use `npm run dev --workspace website -- …`.
- The pictures are real captures. Replace one with a new screenshot from an [`office-clone`](../../office-clone/SKILL.md), never with a mock.
- A new section needs its id in `SECTIONS` in `website-sections.mjs`, or the check passes without it.
