import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { freeShellDesk, hireShell, openShellRun, sendShellHome } from './shell-journey.mjs';
import { shellQuote } from './shell-probe.mjs';

export default async (helpers) => {
  const { page, js, shot, out, url, log } = helpers;
  await page.setViewportSize({ width: 1440, height: 900 });
  const stamp = Date.now().toString(36);
  const normal = `NORMAL-${stamp}`;
  const alternate = `ALTERNATE-${stamp}`;
  const color = `COLOR-${stamp}`;
  const finished = `FINISHED-${stamp}`;
  // The markers must come from printf, not from the shell echoing its command.
  const args = (label) => `${shellQuote(`${label}-`)} ${shellQuote(stamp)}`;
  const floor = (await js(() => window.office.state())).floor;
  const worker = await hireShell(helpers, await freeShellDesk(js));
  const proof = { alternateInBothClients: false, continuedRgb: '', normalRestoredInBothClients: false };
  const terminal = '.office-wterm .term-grid';
  const printed = (p, text) => p.waitForFunction(({ terminal, text }) => [...document.querySelectorAll(terminal)].some((grid) => grid.checkVisibility() && grid.textContent.includes(text)), { terminal, text }, { timeout: 15_000 });
  const companion = await page.context().newPage();
  await companion.setViewportSize({ width: 1440, height: 900 });
  try {
    const run = await openShellRun(helpers, worker);
    const command = [
      'stty -echo',
      // A program asking for 132 columns must not leave a checkpoint the clients refuse.
      `printf '\\033[?40h\\033[?3h'`,
      `printf '\\r\\n%s%s\\r\\n' ${args('NORMAL')}`,
      `printf '\\033[?1049h\\033[2J\\033[H%s%s\\r\\n\\033[38;2;' ${args('ALTERNATE')}`,
      'IFS= read -r _',
      `printf '17;34;51m%s%s\\033[0m' ${args('COLOR')}`,
      'IFS= read -r _',
      `printf '\\033[?1049l\\r\\n%s%s\\r\\n' ${args('FINISHED')}`,
      'stty echo',
    ].join('; ');
    await run.locator('textarea[aria-label=Prompt]').fill(command);
    await run.locator('button[type=submit]').click();
    await js(() => window.office.closeAll());
    await js(() => window.office.interact('E'));
    await printed(page, alternate);
    await shot('01-alternate-at-attach');

    await companion.goto(new URL('/dashboard', url).href);
    const openInCompanion = async () => {
      await companion.locator(`button.dash-floor-chip[data-floor="${floor.id}"]`).click({ timeout: 30_000 });
      await companion.locator(`button.dash-row-open[data-worker="${worker.id}"]`).click({ timeout: 30_000 });
    };
    await openInCompanion();
    await printed(companion, alternate);
    await companion.reload();
    await openInCompanion();
    await printed(companion, alternate);
    proof.alternateInBothClients = true;
    await companion.screenshot({ path: path.join(out, '02-companion-reattached.png') });

    const input = companion.locator('.office-wterm textarea').first();
    await input.focus();
    await companion.keyboard.press('Enter');
    await printed(page, color);
    await printed(companion, color);
    const ink = await companion
      .locator(`${terminal} span`)
      .filter({ hasText: color })
      .first()
      .evaluate((run) => getComputedStyle(run).color);
    if (ink !== 'rgb(17, 34, 51)') throw new Error(`The split color sequence resumed with ${ink}`);
    proof.continuedRgb = ink;
    await companion.screenshot({ path: path.join(out, '03-split-color.png') });

    await companion.keyboard.press('Enter');
    for (const surface of [page, companion]) {
      await printed(surface, finished);
      await printed(surface, normal);
      if (await surface.locator(terminal).filter({ hasText: alternate }).count()) throw new Error('Alternate screen leaked into the restored normal screen');
    }
    proof.normalRestoredInBothClients = true;
    await shot('04-normal-screen-restored');
    writeFileSync(path.join(out, 'proof.json'), `${JSON.stringify(proof, null, 2)}\n`);
    log(JSON.stringify(proof));
  } finally {
    await companion.close();
    await js(() => window.office.closeAll());
    await sendShellHome(helpers, worker);
  }
};
