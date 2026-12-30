# Owner settings

The 3D office and web companion share a searchable Settings dialog. Quick settings keeps pinned controls in reach. Ordinary preferences save automatically, while unfinished forms stay available for review.

## Sub-features

- `settings.quick` — edit search results, jump to the full page and pin preferences.
- `settings.save` — check persistence, validation and office-wide sync.
- `settings.draft` — retain and review unfinished edits before closing.
- `settings.dots` — add a ChatGPT dot, copy its prompt and run the prompt’s own command.
- `settings.layout` — check navigation and content at desktop and phone widths.

## How to get to it (user POV)

- In the office, open the menu and choose Settings.
- In the web companion, use the Settings gear.
- Follow a link such as `#settings=models` to open a specific page.

## Driving it with office-run

Preconditions: launch a clone with `--companion`, run doctor and start with windows closed. Run the checks on both surfaces.

- **Open** with `await open('settings')` in the office or `await page.locator('[data-tel="settings.open"]').click()` on the dashboard. On first open, expect Quick settings.
- **Search and pin** with `await page.locator('.settings-search').fill('cursor blink')` and `await page.locator('[data-setting="Cursor blink"] .settings-pin').click()`. Open Quick settings and reopen the dialog to check persistence. Restore the original pin state.
- **Check a preference** by searching for worker limit and filling `page.getByLabel('Most workers at once')` with a different positive integer. Press Enter, wait for `.settings-status[data-state=saved]` and read the new value on the second surface. Enter 0 to check inline validation and press Escape to revert.
- **Check model defaults** via `#settings-tab-models`. Change the default worker model and reopen to verify it persisted. Follow the Worker labels shortcut and switch providers without submitting. Navigate away, click `.settings-review` and verify the selection survived. Cancel the edit.
- **Test dismissal** by editing `#chat-display-name`, changing sections and clicking `.settings .close`. Expect an alert dialog. Cancel it and check the draft before canceling the edit.
- **Connect a dot** via `#settings-tab-dots` in the office. Launch the clone with `DROID_OFFICE_REMOTE_MCP=on DROID_OFFICE_TAILSCALE_BIN=/usr/bin/false`, so bots work and the owner's Tailscale Serve stays untouched. Fill `Name for this dot`, press **Create prompt**, then run the `office()` line from the prompt with `office call office_whoami` under `env -i`. Expect that bot's name and id, and **Last call** on its row. Press **Change key or remove…** and expect only that bot open in Tailscale MCP. Rotate its key and rerun the same command, then remove it and expect `No bot is called`. Turn Tailscale MCP off, return and press **Turn on**.
- **Check phone layout** with `await page.setViewportSize({ width: 375, height: 812 })` on the dashboard. Click each `.settings-destination` and visible `.settings-tab`. Check that `.settings-content` has no horizontal overflow and pinned controls stay inside their rows.

## Gotchas

- The dialog remembers the last section during a session. Select Quick settings explicitly on subsequent opens.
- The 3D office and companion keep separate pins. Display and companion appearance need their corresponding surfaces.
- A changed model default affects new hires. No hire, API key change or account connection is needed to verify it.
