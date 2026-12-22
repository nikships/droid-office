import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CRASH_WINDOW_MS, CrashPolicy } from '../src/desktop/crash-policy.js';
import { formatStartupFailure, rendererCrashFailure } from '../src/desktop/startup-failure.js';
test('a crashed page is reloaded once, and a second crash within a minute asks the owner', () => {
  const policy = new CrashPolicy();
  void (assert.equal(policy.onGone('crashed', 1000, false), 'reload'), assert.equal(policy.onGone('oom', 1000 + CRASH_WINDOW_MS - 1, false), 'dialog'));
  assert.equal(policy.onGone('crashed', 1000 + CRASH_WINDOW_MS, false), 'dialog', 'the dialog is still the answer while two are inside the window');
});
test('crashes more than a minute apart are each reloaded', () => {
  const policy = new CrashPolicy();
  void (assert.equal(policy.onGone('crashed', 0, false), 'reload'), assert.equal(policy.onGone('crashed', CRASH_WINDOW_MS, false), 'reload'), assert.equal(policy.onGone('crashed', CRASH_WINDOW_MS * 3, false), 'reload'));
});
test('a clean exit and a kill while quitting are not crashes and are not counted', () => {
  const policy = new CrashPolicy();
  void (assert.equal(policy.onGone('clean-exit', 0, false), 'ignore'), assert.equal(policy.onGone('killed', 10, true), 'ignore'));
  void (assert.equal(policy.onGone('killed', 20, false), 'reload', 'a kill outside a quit is a crash'), assert.equal(policy.onGone('crashed', 30, false), 'dialog', 'and the ignored ones did not count toward the two'));
});
test('after the owner reloads from the dialog the count starts again', () => {
  const policy = new CrashPolicy();
  void (policy.onGone('crashed', 0, false), assert.equal(policy.onGone('crashed', 1, false), 'dialog'), policy.reset(), assert.equal(policy.onGone('crashed', 2, false), 'reload'));
});
test('the crash dialog has its own kind and says what to do', () => {
  const failure = rendererCrashFailure('reason: crashed');
  void (assert.equal(failure.kind, 'renderer-crashed'), assert.equal(failure.title, 'The office window crashed'), assert.match(formatStartupFailure(failure), /Reload it to try again/));
  assert.match(failure.detail, /reason: crashed/);
});
