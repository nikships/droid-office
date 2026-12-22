// Hires a Shell worker from the sidebar, runs a command in its terminal, reads the result there and
// on a second page, then sends it home.
//   .agents/skills/verify-droid-office/scripts/drive.sh "$RUN" .agents/skills/verify-droid-office/scripts/steps/hire-shell.mjs hire-shell
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { hireShell, runInShell, sendShellHome, workerRow } from './shell-journey.mjs';
import { resetProbe, shellQuote, waitForProbe } from './shell-probe.mjs';

export default async (helpers) => {
  const { page, shot, waitFor, sleep, log, out, url } = helpers;
  const marker = `verify-${Date.now().toString(36)}`;
  const sideEffect = path.join(out, 'shell-wrote.txt');
  const proof = { marker, steps: [] };
  const step = (what, value) => {
    proof.steps.push({ what, ...value });
    log(`step ${what} ${JSON.stringify(value)}`);
  };

  await shot('01-workspace');
  const worker = await hireShell(helpers);
  step('hired shell', worker);
  await shot('02-shell-hired');

  resetProbe(sideEffect);
  await runInShell(page, `echo ${marker} | tee ${shellQuote(sideEffect)}`);
  const wrote = await waitForProbe(sideEffect, (value) => value === marker);
  if (wrote !== marker) throw new Error(`the shell did not write ${marker} to ${sideEffect} (got ${JSON.stringify(wrote)})`);
  step('shell side effect', { file: sideEffect, content: wrote });

  // The echoed command holds the marker too, so wait for the line the command printed.
  await waitFor((m) => [...document.querySelectorAll('.dash-pane.focused .office-wterm .term-grid > *')].some((row) => row.textContent.trim() === m), marker, 15_000);
  step('terminal shows output', { worker: worker.id });
  await shot('03-terminal');

  const second = await page.context().newPage();
  try {
    await second.goto(url);
    await second.locator(`button.dash-floor-chip[data-floor="${worker.floor}"]`).click({ timeout: 30_000 });
    const row = workerRow(second, worker.id);
    await row.waitFor({ timeout: 30_000 });
    step('second page lists worker', { label: await row.getAttribute('aria-label') });
    await second.screenshot({ path: path.join(out, '04-second-page.png') });
    log(`shot ${path.join(out, '04-second-page.png')}`);
  } finally {
    await second.close();
  }

  await sendShellHome(helpers, worker, async () => {
    // The dialog fades in.
    await sleep(500);
    await shot('05-send-home');
  });
  step('sent home', { listed: await workerRow(page, worker.id).count() });
  await shot('06-gone');

  writeFileSync(path.join(out, 'proof.json'), `${JSON.stringify(proof, null, 2)}\n`);
  log(`proof ${path.join(out, 'proof.json')}`);
};
