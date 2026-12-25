import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { Prompts, READ } from '../src/client/runtime/concert-hints.js';
import type { Act } from '../src/client/world/concert/act.js';
import type { Owner } from '../src/client/world/concert/owner.js';
import { promptText, samePrompt } from '../src/client/world/concert/prompt.js';
import { host, visit, workers } from './helpers/concert.js';
import { loadModelsFromDisk } from './helpers/models.js';

loadModelsFromDisk();
const { RUNNING_ORDER } = await import('../src/client/world/bliss/show.js');
const { cueAt, timeOfBar } = await import('../src/client/world/bliss/score.js');
const { buildCrowd } = await import('../src/client/world/bliss/crowd.js');
const { buildEx } = await import('../src/client/world/bliss/ex.js');
const { buildHill } = await import('../src/client/world/bliss/hill.js');
const { buildPerformer } = await import('../src/client/world/bliss/performer.js');

async function buildKit() {
  const soft = false;
  const hill = await buildHill(soft);
  const [performer, double, ex] = await Promise.all([buildPerformer(soft), buildPerformer(soft), buildEx(soft)]);
  return { host, soft, hill, performer, double, ex, crowd: buildCrowd(workers, hill.heightAt, soft) };
}
type Kit = Awaited<ReturnType<typeof buildKit>>;
/** What the director does between acts. */
function reset({ performer, double, ex, hill, crowd }: Kit) {
  for (const { group } of [performer, double, ex, hill, crowd]) {
    group.removeFromParent();
    group.visible = true;
    group.position.set(0, 0, 0);
    group.rotation.set(0, 0, 0);
    group.scale.setScalar(1);
  }
}

/** Everything about a frame that a seek could get wrong without a picture: where things are, and what is shown. */
function frame(act: Act, owner: Owner, kit: Kit, time: number) {
  reset(kit);
  act.update(cueAt(time), owner);
  act.scene.updateMatrixWorld();
  const numbers: number[] = [];
  const shown: string[] = [];
  act.scene.traverseVisible((node) => {
    if (node instanceof THREE.Light && !node.intensity) return;
    shown.push(`${node.type} ${node.name}`);
    numbers.push(...node.matrixWorld.elements);
    if (node instanceof THREE.InstancedMesh) numbers.push(node.count);
  });
  act.drawn?.();
  return { numbers, shown };
}

// The other acts draw words on a canvas or stand in the live office, so they need a browser.
const HEADLESS = ['help', 'saver', 'happy', 'city', 'yellowstone', 'bliss'];

const built = buildKit();

test('BLISS help: the button named on screen follows the eyes, even on the way down', async () => {
  const { help } = await import('../src/client/world/bliss/acts/help.js');
  const { T } = await import('../src/client/world/bliss/wire/sketch.js');
  const { act, owner, enter, live } = await visit(help, await built, false);
  const prompts = new Prompts();
  const from = timeOfBar(20.5) - READ - 0.04;
  enter(cueAt(from));
  const look = (time: number, side: number) => {
    owner.ahead.set(side, 0, -1).normalize();
    const wanted = act.prompt!(cueAt(time), owner);
    const lasts = () => samePrompt(wanted, act.prompt!(cueAt(time + READ), owner));
    return promptText(prompts.step(wanted, lasts, () => false, 1 / 60));
  };
  assert.equal(look(from, -1), 'Click to jump on Yes');
  assert.equal(look(from + 1 / 60, 1), 'Click to jump on Also yes');
  live(cueAt(T.leaps), 1 / 60);
  assert.ok(owner.deeds.last('flung'));
  assert.equal(look(T.leaps, -1), 'Click to jump on Yes');
  assert.equal(look(T.leaps + 1 / 60, 1), 'Click to jump on Also yes');
  act.dispose();
});

for (const id of HEADLESS)
  test(`BLISS ${id}: the same moment and the same owner always make the same picture`, async () => {
    const kit = await built;
    const i = RUNNING_ORDER.findIndex((slot) => slot.id === id);
    const { act, owner, enter } = await visit(RUNNING_ORDER[i].make, kit, false);
    const until = RUNNING_ORDER[i + 1]?.from ?? 99;
    const times: number[] = [];
    for (let bar = RUNNING_ORDER[i].from; bar < until; bar += 0.375) times.push(timeOfBar(bar));
    enter(cueAt(times[0]));
    const played = times.map((time) => frame(act, owner, kit, time));
    // Back and forth in long steps, so nothing is right only because of the frame before it.
    for (let n = 0; n < times.length; n++) {
      const at = (n * 7 + 3) % times.length;
      const { numbers, shown } = frame(act, owner, kit, times[at]);
      const what = `at ${times[at].toFixed(2)}`;
      assert.ok(numbers.every(Number.isFinite), `${what} something is nowhere`);
      assert.deepEqual(shown, played[at].shown, `${what} a seek shows different things`);
      const off = numbers.findIndex((value, k) => Math.abs(value - played[at].numbers[k]) > 1e-4 * Math.max(1, Math.abs(value)));
      assert.equal(off, -1, `${what} a seek moves something: ${numbers[off]} was ${played[at].numbers[off]}`);
    }
    act.dispose();
  });
