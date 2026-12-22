// A no-credit Mission Control check: the pinned row, its shortcut and intro, the Orchestrator setting
// seen from two pages, another floor, and any external bots.
//   .agents/skills/verify-droid-office/scripts/drive.sh "$RUN" .agents/skills/verify-droid-office/scripts/steps/mission-control.mjs mission-control
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { workerRow } from './shell-journey.mjs';

const ORCHESTRATOR = 'orchestrator';

export default async ({ page, js, click, shot, out, url, log }) => {
  const proof = { feature: 'mission-control', steps: [], skipped: [] };
  const record = (id, result) => proof.steps.push({ id, ...result });
  const row = workerRow(page, ORCHESTRATOR);
  const pane = page.locator('.dash-pane[aria-label$=": Orchestrator"]');
  const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
  const toggle = settings.getByRole('checkbox', { name: 'Orchestrator', exact: true });
  const openSettings = async () => {
    await click('[data-tel="settings.open"]');
    await settings.getByRole('tab', { name: /Orchestrator/ }).click();
  };
  const setToggle = async (checked) => {
    if ((await toggle.isChecked()) !== checked) {
      await toggle.focus();
      await toggle.press('Space');
    }
    assert.equal(await toggle.isChecked(), checked);
  };

  await openSettings();
  const wasOn = await toggle.isChecked();
  await shot('01-orchestrator-settings');
  const second = await page.context().newPage();
  try {
    await second.goto(url);
    await setToggle(true);
    await page.keyboard.press('Escape');
    await settings.waitFor({ state: 'detached' });

    await row.waitFor({ state: 'visible', timeout: 30_000 });
    await row.click();
    await pane.locator('.worker-thread[aria-label="Orchestrator thread"]').waitFor();
    // Finished animations only: an entering pane is in the DOM at zero opacity first.
    await pane.evaluate(async (el) => {
      await Promise.all(
        el
          .getAnimations({ subtree: true })
          .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
          .map((a) => a.finished),
      );
    });
    const intro = pane.locator('.orc-intro h3');
    await shot('02-orchestrator');
    record('mission-entry', { via: 'row', label: await row.getAttribute('aria-label'), intro: (await intro.count()) ? await intro.textContent() : 'conversation exists', blocked: await pane.locator('.wt-blocked').isVisible() });

    await workerRow(second, ORCHESTRATOR).waitFor({ state: 'visible', timeout: 30_000 });
    await openSettings();
    await setToggle(false);
    for (const surface of [page, second]) await surface.locator('.dash-mission-off').waitFor({ state: 'visible', timeout: 10_000 });
    await second.screenshot({ path: path.join(out, '03-off-second-page.png') });
    record('mission-shared', { on: false, pages: 2 });
    await setToggle(true);
    for (const surface of [page, second]) await workerRow(surface, ORCHESTRATOR).waitFor({ state: 'visible', timeout: 10_000 });
    record('mission-shared', { on: true, pages: 2 });

    const other = await second.evaluate(() => document.querySelector('button.dash-floor-chip:not([aria-current]):not([hidden])')?.dataset.floor);
    if (other) {
      await second.locator(`button.dash-floor-chip[data-floor="${other}"]`).click();
      await second.locator(`button.dash-floor-chip[data-floor="${other}"][aria-current]`).waitFor({ timeout: 30_000 });
      await workerRow(second, ORCHESTRATOR).waitFor({ state: 'visible', timeout: 30_000 });
      await second.screenshot({ path: path.join(out, '04-another-floor.png') });
      record('mission-shared', { floor: other });
    } else proof.skipped.push('mission-shared floor change: only one floor is open');
    await page.keyboard.press('Escape');
    await settings.waitFor({ state: 'detached' });

    const bots = (await js(() => [...document.querySelectorAll('.dash-mission button.dash-row-open[data-worker]')].map((b) => b.dataset.worker))).filter((id) => id !== ORCHESTRATOR);
    if (!bots.length) proof.skipped.push('mission-bots: the cloned office has no external bots');
    for (const id of bots) {
      await workerRow(page, id).click();
      // The row itself reads "Runs externally", so only the opened pane's note proves the click.
      await page.locator('.dash-pane.focused .dash-bot-note').waitFor();
      record('mission-bots', { id, label: await workerRow(page, id).getAttribute('aria-label') });
    }
  } finally {
    await second.close();
    if (!(await settings.isVisible())) await openSettings();
    await setToggle(wasOn);
    await page.keyboard.press('Escape');
  }
  writeFileSync(path.join(out, 'proof.json'), `${JSON.stringify(proof, null, 2)}\n`);
  log(`proof ${path.join(out, 'proof.json')}`);
};
