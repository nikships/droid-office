import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { saveUpdateWindows, takeUpdateWindows } from '../src/desktop/update-windows.js';
function fileFor(t: { after: (fn: () => void) => void }): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'update-windows-'));
  return t.after(() => rmSync(dir, { recursive: true, force: true })), path.join(dir, 'profile', 'update-windows.json');
}
for (const open of [false, true])
  test(`an update restores open=${open} exactly once`, (t) => {
    const file = fileFor(t);
    void (assert.equal(takeUpdateWindows(file), undefined), saveUpdateWindows(file, { open }), assert.deepEqual(takeUpdateWindows(file), { open }), assert.equal(existsSync(file), false));
    assert.equal(takeUpdateWindows(file), undefined, 'a later ordinary launch has no saved update state');
  });
test('the snapshot reflects the window at install time, not an earlier offer', (t) => {
  const file = fileFor(t);
  void (saveUpdateWindows(file, { open: true }), saveUpdateWindows(file, { open: false }), assert.deepEqual(takeUpdateWindows(file), { open: false }));
});
test('a snapshot write failure does not prevent installation', (t) => {
  const file = fileFor(t);
  void (saveUpdateWindows(file, { open: true }), assert.doesNotThrow(() => saveUpdateWindows(path.join(file, 'snapshot.json'), { open: false })));
});
test('invalid update window state is discarded and consumed without affecting future launches', (t) => {
  const file = fileFor(t);
  saveUpdateWindows(file, { open: true });
  for (const raw of ['{broken', 'null', '[]', '{}', '{"open":"true"}']) void (writeFileSync(file, raw), assert.equal(takeUpdateWindows(file), undefined, raw), assert.equal(existsSync(file), false, raw));
});
