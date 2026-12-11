import assert from 'node:assert/strict';
import { test } from 'node:test';
import { workspaceCommand, workspaceShortcut, type WorkspaceCommand } from '../src/client/dashboard-shortcuts.js';

function press(key: string, mods: Partial<Pick<KeyboardEvent, 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>> = { metaKey: true }) {
  const e = {
    key,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    isComposing: false,
    defaultPrevented: false,
    repeat: false,
    prevented: false,
    preventDefault() {
      e.prevented = true;
    },
    stopImmediatePropagation() {},
    ...mods,
  };
  return e;
}

test('⌘9 returns the workspace to Auto, beside the manual ⌘1–8 layouts', () => {
  assert.deepEqual(workspaceCommand(press('9')), { action: 'auto' });
  assert.deepEqual(workspaceCommand(press('1')), { action: 'layout', mode: 'single' });
  assert.equal(workspaceCommand(press('8'))?.action, 'layout');
  assert.equal(workspaceCommand(press('9'), true)?.action, 'auto');
});

test('9 without Command alone stays with the terminal', () => {
  assert.equal(workspaceCommand(press('9', {})), undefined);
  assert.equal(workspaceCommand(press('9', { metaKey: true, altKey: true })), undefined);
  assert.equal(workspaceCommand(press('9', { metaKey: true, ctrlKey: true })), undefined);
  assert.deepEqual(workspaceCommand(press('9', { metaKey: true, shiftKey: true })), { action: 'floorIndex', index: 8 });
});

test('⌘9 runs in the workspace and passes through while the directory is open', () => {
  const ran: WorkspaceCommand[] = [];
  const inWorkspace = press('9');
  assert.equal(
    workspaceShortcut(inWorkspace, (c) => ran.push(c)),
    true,
  );
  assert.equal(inWorkspace.prevented, true);
  assert.deepEqual(ran, [{ action: 'auto' }]);
  const inDirectory = press('9');
  assert.equal(
    workspaceShortcut(inDirectory, (c) => ran.push(c), false, 'directory'),
    false,
  );
  assert.equal(inDirectory.prevented, false);
  assert.equal(ran.length, 1);
});
