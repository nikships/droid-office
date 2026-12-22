// Attaches two pages to one Shell while a program sits on the alternate screen with half a
// color sequence sent, then releases the rest and the normal screen from the second page.
//   .agents/skills/verify-droid-office/scripts/drive.sh "$RUN" .agents/skills/verify-droid-office/scripts/steps/terminal-checkpoint.mjs terminal-checkpoint
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { hireShell, openShell, runInShell, sendShellHome } from './shell-journey.mjs';
import { shellQuote } from './shell-probe.mjs';

export default async (helpers) => {
  const { page, shot, out, url, log } = helpers;
  await page.setViewportSize({ width: 1440, height: 900 });
  const stamp = Date.now().toString(36);
  const normal = `NORMAL-${stamp}`;
  const alternate = `ALTERNATE-${stamp}`;
  const color = `COLOR-${stamp}`;
  const finished = `FINISHED-${stamp}`;
  // The markers must come from printf, not from the shell echoing its command.
  const args = (label) => `${shellQuote(`${label}-`)} ${shellQuote(stamp)}`;
  const worker = await hireShell(helpers);
  const proof = { alternateOnBothPages: false, continuedRgb: '', normalRestoredOnBothPages: false };
  const terminal = '.office-wterm .term-grid';
  const printed = (p, text) => p.waitForFunction(({ terminal, text }) => [...document.querySelectorAll(terminal)].some((grid) => grid.checkVisibility() && grid.textContent.includes(text)), { terminal, text }, { timeout: 15_000 });
  const second = await page.context().newPage();
  await second.setViewportSize({ width: 1024, height: 700 });
  try {
    const command = [
      'stty -echo',
      `printf '\\r\\n%s%s\\r\\n' ${args('NORMAL')}`,
      `printf '\\033[?1049h\\033[2J\\033[H%s%s\\r\\n\\033[38;2;' ${args('ALTERNATE')}`,
      'IFS= read -r _',
      `printf '17;34;51m%s%s\\033[0m' ${args('COLOR')}`,
      'IFS= read -r _',
      `printf '\\033[?1049l\\r\\n%s%s\\r\\n' ${args('FINISHED')}`,
      'stty echo',
    ].join('; ');
    await runInShell(page, command);
    await printed(page, alternate);
    await shot('01-alternate-screen');

    await second.goto(url);
    const openInSecond = async () => {
      await second.locator(`button.dash-floor-chip[data-floor="${worker.floor}"]`).click({ timeout: 30_000 });
      await openShell(second, worker.id);
    };
    await openInSecond();
    await printed(second, alternate);
    await second.reload();
    await openInSecond();
    await printed(second, alternate);
    proof.alternateOnBothPages = true;
    await second.screenshot({ path: path.join(out, '02-second-page-reattached.png') });

    await second.locator('.office-wterm textarea').first().focus();
    await second.keyboard.press('Enter');
    await printed(page, color);
    await printed(second, color);
    const ink = await second
      .locator(`${terminal} span`)
      .filter({ hasText: color })
      .first()
      .evaluate((run) => getComputedStyle(run).color);
    if (ink !== 'rgb(17, 34, 51)') throw new Error(`The split color sequence resumed with ${ink}`);
    proof.continuedRgb = ink;
    await second.screenshot({ path: path.join(out, '03-split-color.png') });

    await second.keyboard.press('Enter');
    for (const surface of [page, second]) {
      await printed(surface, finished);
      await printed(surface, normal);
      if (await surface.locator(terminal).filter({ hasText: alternate }).count()) throw new Error('Alternate screen leaked into the restored normal screen');
    }
    proof.normalRestoredOnBothPages = true;
    await shot('04-normal-screen-restored');
    writeFileSync(path.join(out, 'proof.json'), `${JSON.stringify(proof, null, 2)}\n`);
    log(JSON.stringify(proof));
  } finally {
    await second.close();
    await sendShellHome(helpers, worker);
  }
};
