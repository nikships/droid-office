import assert from 'node:assert/strict';
import test from 'node:test';
import type * as THREE from 'three';
import type { Show } from '../src/client/world/concert/director.js';
import { bot, type Bot } from '../tools/concert/bots.js';
import { host } from './helpers/concert.js';
import { loadModelsFromDisk } from './helpers/models.js';
import { layPaper } from './helpers/paper.js';

layPaper();
loadModelsFromDisk();
const { loadPropManifest, preloadProps, propScene } = await import('../src/client/world/props.js');
const { setWorkerModel } = await import('../src/client/world/character/worker-model.js');
await loadPropManifest();
await preloadProps(['droid-worker']);
setWorkerModel(propScene('droid-worker')!);

const STEP = 1 / 30;
/** Frames between two that are drawn. */
const DRAWN = 12;

/** Goes up to whatever there is to see and does whatever they are asked to, a moment after they are asked. */
function helpful(): Bot {
  const walk = bot('follow');
  let asked = 0;
  return (show, dt, looking) => {
    const own = walk(show, dt, looking);
    asked = (show as Show).prompt ? asked + dt : 0;
    const presses = asked > 0.5 ? 1 : 0;
    if (presses) asked = 0;
    return { ...own, presses };
  };
}

/** Lives through a show from its first second to its last as one owner, and says where they have been and what they did there. */
function live(show: Show, clock: { currentTime: number }, until: number, mind: Bot) {
  const been: string[] = [];
  const answered = new Set<string>();
  const looking = { yaw: 0, pitch: 0 };
  clock.currentTime = 0;
  show.appear();
  const { rescues } = show.body;
  for (let n = 0; clock.currentTime < until; n++) {
    clock.currentTime += STEP;
    const { input, presses, emote } = mind(show, STEP, looking);
    if (emote) show.emote(emote);
    show.step(STEP, input, presses);
    looking.yaw = show.body.yaw;
    looking.pitch = input.pitch;
    const { slot, act } = show.here;
    const when = `${slot.id} at ${clock.currentTime.toFixed(2)}`;
    if (been.at(-1) !== slot.id) been.push(slot.id);
    if (show.answered) answered.add(slot.id);
    assert.ok([...show.body.pos.toArray(), ...show.body.velocity.toArray(), show.body.yaw].every(Number.isFinite), `${when} the owner is nowhere`);
    assert.equal(show.body.rescues, rescues, `${when} the owner fell out of the world`);
    if (n % DRAWN) continue;
    show.draw(100);
    act.scene.updateMatrixWorld();
    act.scene.traverseVisible((node: THREE.Object3D) => assert.ok(node.matrixWorld.elements.every(Number.isFinite), `${when} ${node.name || node.type} is nowhere`));
  }
  return { been, answered };
}

for (const name of ['bliss', 'whitepill'] as const)
  test(`${name}: every kind of owner lives through the whole show, place after place`, async () => {
    const [{ prepareShow, RUNNING_ORDER }, { DURATION }] = await Promise.all([import(`../src/client/world/${name}/show.js`), import(`../src/client/world/${name}/score.js`)]);
    const clock = { currentTime: 0 };
    const show: Show = await prepareShow(host, clock, { soft: false });
    const order = RUNNING_ORDER.map(({ id }: { id: string }) => id);
    const { been, answered } = live(show, clock, DURATION, helpful());
    assert.deepEqual(been, order);
    assert.ok(answered.size > order.length / 3, `only ${[...answered].join()} took the click they asked for`);
    // The second one starts the song again in the same show.
    assert.deepEqual(live(show, clock, DURATION, bot('roam 3')).been, order);
    assert.deepEqual(live(show, clock, DURATION, bot('A@0-999,Space@0-999')).been, order);
    show.dispose();
  });
