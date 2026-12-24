import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

// Vite turns a model imported with ?url into its address. Node needs telling.
registerHooks({
  resolve: (specifier, context, next) => (specifier.endsWith('?url') ? { url: `data:text/javascript,export default ${encodeURIComponent(JSON.stringify(specifier))}`, format: 'module', shortCircuit: true } : next(specifier, context)),
});
const { wallsLeft } = await import('../src/client/world/whitepill/acts/nested.js');
const { askew, wallsPassed } = await import('../src/client/world/whitepill/acts/pill.js');

test('the way into the white pill never backs up and meets a wall on bars 51 and 53', () => {
  assert.ok(Math.abs(wallsPassed(51)) < 1e-9);
  assert.equal(wallsPassed(53), 1);
  let last = wallsPassed(49.4);
  for (let bar = 49.4; bar <= 53; bar += 0.01) {
    const at = wallsPassed(bar);
    assert.ok(at >= last - 1e-9 && at - last < 0.1, `jumps or backs up at bar ${bar}`);
    last = at;
  }
  assert.equal(askew(50.5), 0);
  assert.equal(askew(52), 0);
});

test('the way out of the pills passes a wall on every bar and is in space from bar 121', () => {
  for (let bar = 116; bar <= 121; bar++) assert.ok(Math.abs(wallsLeft(bar) - (121 - bar)) < 0.005, `bar ${bar}`);
  let last = wallsLeft(114.5);
  for (let bar = 114.5; bar <= 124; bar += 0.01) {
    const at = wallsLeft(bar);
    assert.ok(at <= last + 1e-9 && last - at < 0.1, `jumps or backs up at bar ${bar}`);
    last = at;
  }
  assert.ok(wallsLeft(121.5) < 0);
});
