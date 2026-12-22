export const workerRow = (page, id) => page.locator(`button.dash-row-open[data-worker="${id}"]`);

const shellRows = () => [...document.querySelectorAll('button.dash-row-open[data-worker]:not([data-worker="orchestrator"])')].map((row) => row.dataset.worker);

/** Clicks Shell in the sidebar and returns the worker it seated on the open floor. */
export async function hireShell({ page, js }) {
  const before = await js(shellRows);
  await page.locator('.dash-side button.dash-hire', { hasText: 'Shell' }).click();
  const added = await page.waitForFunction((seen) => [...document.querySelectorAll('button.dash-row-open[data-worker]:not([data-worker="orchestrator"])')].map((row) => row.dataset.worker).find((id) => !seen.includes(id)), before, {
    timeout: 30_000,
  });
  const id = await added.jsonValue();
  await openShell(page, id);
  const name = (await page.locator('.dash-pane.focused .dash-pane-name').textContent()).trim();
  const floor = await js(() => document.querySelector('button.dash-floor-chip[aria-current]')?.dataset.floor);
  return { id, name, floor };
}

/** Opens the worker in the focused pane and waits for its live terminal. */
export async function openShell(page, id) {
  await workerRow(page, id).click({ timeout: 30_000 });
  await page.waitForFunction((worker) => document.querySelector(`button.dash-row-open[data-worker="${worker}"]`)?.getAttribute('aria-current') === 'true', id, { timeout: 10_000 });
  await page.waitForFunction(() => document.querySelector('.dash-pane.focused .office-wterm .term-grid')?.textContent.trim(), undefined, { timeout: 30_000 });
}

/** Types a command into the focused pane's terminal with real keys. */
export async function runInShell(page, command) {
  await page.locator('.dash-pane.focused .office-wterm textarea').first().focus();
  await page.keyboard.insertText(command);
  await page.keyboard.press('Enter');
}

export async function sendShellHome({ page }, worker, beforeSend) {
  await workerRow(page, worker.id).click();
  await page.locator('.dash-pane.focused .dash-home').click();
  const confirm = page.locator(`[role=alertdialog][aria-label="Send ${worker.name} home?"]`);
  await confirm.waitFor({ timeout: 10_000 });
  if (beforeSend) await beforeSend();
  await confirm.locator('button', { hasText: 'Send home' }).click();
  await workerRow(page, worker.id).waitFor({ state: 'detached', timeout: 30_000 });
}
