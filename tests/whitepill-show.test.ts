import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

// Vite turns a model imported with ?url into its address. Node needs telling.
registerHooks({
  resolve: (specifier, context, next) => (specifier.endsWith('?url') ? { url: `data:text/javascript,export default ${encodeURIComponent(JSON.stringify(specifier))}`, format: 'module', shortCircuit: true } : next(specifier, context)),
});
const { wallsLeft } = await import('../src/client/world/whitepill/acts/nested.js');
const { askew, wallsPassed } = await import('../src/client/world/whitepill/acts/pill.js');
const { cueAt, DURATION, timeOfBar } = await import('../src/client/world/whitepill/score.js');
// Loading the running order loads every act, and with it every word their cues are timed to.
const { billing, RUNNING_ORDER } = await import('../src/client/world/whitepill/show.js');

test('one act, or two and a wipe between them, is billed at every moment of the song', () => {
  let on = 0;
  let wipe = -1;
  const billed = new Set<number>();
  for (let time = 0; time <= DURATION; time += 1 / 60) {
    const now = billing(cueAt(time));
    assert.ok(RUNNING_ORDER[now.on], `nothing on at ${time}`);
    assert.ok(now.on >= on, `the running order goes back at ${time}`);
    if (now.next !== null) {
      assert.equal(now.next, now.on + 1);
      assert.ok(now.progress >= 0 && now.progress <= 1, `progress ${now.progress} at ${time}`);
      if (wipe === now.next) assert.ok(now.progress >= billing(cueAt(time - 1 / 60)).progress);
    }
    wipe = now.next ?? -1;
    on = now.on;
    billed.add(on);
  }
  assert.equal(billed.size, RUNNING_ORDER.length);
});

test('the running order is in time order and has one of each act', () => {
  assert.equal(new Set(RUNNING_ORDER.map((slot) => slot.id)).size, RUNNING_ORDER.length);
  RUNNING_ORDER.forEach((slot, i) => {
    if (i) assert.ok(slot.from > RUNNING_ORDER[i - 1].from);
    assert.ok(timeOfBar(slot.from) < DURATION);
    assert.ok(slot.title.length > 0);
  });
});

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
