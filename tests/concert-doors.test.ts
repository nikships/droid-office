import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { frontOfHouse } from '../src/client/runtime/concert-front.js';
import { answers, type Doing, Hints, Prompts, READ } from '../src/client/runtime/concert-hints.js';
import { memories, type Outing, Tally } from '../src/client/runtime/concert-tally.js';
import { type HintId, sayStep, takeApart } from '../src/client/ui/concert.js';
import type { Cue } from '../src/client/world/concert/score.js';
import { CROSSES, lobby } from '../src/client/world/concert/lobby.js';
import { samePrompt } from '../src/client/world/concert/prompt.js';
import { newGate } from '../src/client/world/concert/seam.js';
import { Body } from '../src/client/world/concert/body.js';
import { newOwner, watch } from '../src/client/world/concert/owner.js';
import { JUKEBOX } from '../src/shared/layout.js';

const threw = (n: number) => `threw ${n}`;
const quiet: Outing = { time: 60, ran: 0, jump: 0, air: 0, still: 0, small: 1, big: 1, thrown: 0, pressed: 0, emotes: 0 };

test('the ticket names the kit, then each place as it is built, then rehearses to the last step', () => {
  const say = sayStep(['kit', 'one', 'two', 'three'], ['a', 'b']);
  assert.deepEqual(
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((done) => say(done, 10)),
    ['kit', 'one', 'two', 'three', 'a', 'a', 'a', 'b', 'b', 'b', 'b'],
  );
});

test('the stub only says what happened, and has room for whoever came along', () => {
  assert.deepEqual(memories(quiet, [], threw), []);
  assert.deepEqual(memories(quiet, ['Nibble'], threw), ['Nibble came along.']);
  assert.deepEqual(memories({ ...quiet, thrown: 3 }, [], threw), ['threw 3']);
  const busy: Outing = { time: 200, ran: 400, jump: 2, air: 30, still: 100, small: 0.1, big: 1, thrown: 2, pressed: 4, emotes: 1 };
  const lines = memories(busy, ['A', 'B', 'C', 'D'], threw);
  assert.equal(lines.length, 4);
  assert.equal(lines.at(-1), 'A, B and 2 more came along.');
  assert.equal(memories(busy, [], threw).length, 4);
});

test('running and jumping are counted in the owner’s own metres, and a ride or a launch is neither', () => {
  const tally = new Tally();
  const body = { pos: new THREE.Vector3(), velocity: new THREE.Vector3(0.4, 0, 0), size: 0.1, grounded: true, riding: false, flying: false, cues: [] as { kind: 'jump' | 'launch'; strength: number }[] };
  const step = (dt: number, over: Partial<typeof body> = {}) => tally.step(Object.assign(body, { cues: [] }, over) as never, 'desk', null, dt);
  for (let i = 0; i < 100; i++) step(0.1);
  assert.ok(Math.abs(tally.outing.ran - 40) < 1e-6);
  step(0.1, { riding: true });
  assert.ok(Math.abs(tally.outing.ran - 40) < 1e-6);
  step(0.1, { riding: false, grounded: false, cues: [{ kind: 'jump', strength: 1 }] });
  body.pos.y = 0.12;
  step(0.1);
  assert.ok(Math.abs(tally.outing.jump - 1.2) < 1e-6);
  step(0.1, { cues: [{ kind: 'launch', strength: 1 }] });
  body.pos.y = 9;
  step(0.1);
  assert.ok(Math.abs(tally.outing.jump - 1.2) < 1e-6);
  assert.equal(tally.outing.small, 0.1);
});

/** Lives through `seconds` of the same thing and returns what they were told, in order. */
function told(hints: Hints, seconds: number, doing: Partial<Doing>) {
  const said: HintId[] = [];
  let last: HintId | null = null;
  for (let t = 0; t < seconds; t += 0.1) {
    const now = hints.step({ afoot: true, moving: true, flying: false, busy: false, did: [], ...doing }, 0.1);
    if (now && now !== last) said.push(now);
    last = now;
  }
  return said;
}

test('a hint is for something they could do and have not, and never comes back once they have', () => {
  const learnt: HintId[][] = [];
  const hints = new Hints(new Set(), (known) => learnt.push([...known]));
  assert.equal(told(hints, 8, {})[0], undefined, 'nobody is told to walk while they walk');
  assert.deepEqual([...new Set(told(hints, 60, { did: ['jump'] }))], ['throw', 'run']);
  assert.deepEqual(learnt, [['jump']]);
  assert.ok(!told(hints, 300, {}).includes('jump'));
  assert.deepEqual(told(new Hints(new Set(['jump', 'throw', 'run', 'emote']), () => {}), 300, {}), []);
});

test('nobody is told anything while the place has something to say, or more than twice', () => {
  assert.deepEqual(told(new Hints(new Set(), () => {}), 300, { busy: true }), []);
  const said = told(new Hints(new Set(), () => {}), 900, { moving: false });
  assert.equal(said.filter((id) => id === 'move').length, 2);
});

test('every beat of the count is heard once, the jukebox counts the last four, and is let go on the first note', () => {
  const cues: string[] = [];
  const shown: (string | null)[] = [];
  const front = frontOfHouse({ announce: (marquee) => void shown.push(marquee?.text ?? null), doorCue: (cue) => void cues.push(cue), behindDoors: () => {} });
  front.open();
  cues.length = 0;
  for (let beat = -8; beat < 1; beat += 0.05) front.counting('BLISS', beat);
  assert.deepEqual(cues, ['bank', 'bank', 'bank', 'count', 'count', 'count', 'count']);
  assert.deepEqual([...new Set(shown)], ['BLISS', '4', '3', '2', '1', null]);
});

test('a friend turns up on each number of the count, and everybody is there for the first note', () => {
  const { act } = lobby({ scene: new THREE.Scene(), colliders: [], sky: { lightAt: () => 1 } } as never);
  const here = (beat: number) => [0, 1, 2, 3].map((i) => Math.round(act.joins!({ beat } as Cue, i)));
  assert.deepEqual(here(-4.1), [0, 0, 0, 0]);
  assert.deepEqual(here(-3.1), [1, 0, 0, 0]);
  assert.deepEqual(here(-1.1), [1, 1, 1, 0]);
  assert.deepEqual(here(0), [1, 1, 1, 1]);
});

test('the light passes the owner on the beat wherever they stand, and whoever looks up from their work is let go after every frame', () => {
  const scene = new THREE.Scene();
  const worker = new THREE.Group();
  const head = new THREE.Object3D();
  head.name = 'worker-head';
  head.rotation.y = 0.2;
  scene.add(worker.add(head));
  scene.updateMatrixWorld(true);
  const place = lobby({ scene, colliders: [], sky: { lightAt: () => 1 } } as never);
  const body = new Body(false);
  for (const x of [JUKEBOX.x - 1.5, 0, -16]) {
    const at = new THREE.Vector3(x, 0, 9);
    body.place(at, 0, 1);
    const owner = newOwner(body);
    watch(owner, body);
    place.open(at, 0);
    place.act.update({ beat: -3, phase: 0 } as Cue, owner);
    const ebb = place.act.look.ebb!;
    assert.ok(Math.abs(ebb.beat + ebb.to.distanceTo(owner.eye) / ebb.reach + 3) < 1e-6);
    assert.ok(Math.abs(head.rotation.y - 0.2) > 0.5);
    place.act.drawn!();
    assert.equal(head.rotation.y, 0.2);
  }
  place.close(new THREE.Vector3(), 0, 'here');
  place.act.update({ beat: -3, phase: 0 } as Cue, newOwner(body));
  assert.equal(place.act.look.ebb, null);
});

test('the show closes in round the owner, crosses them as a ball, and ends in the jukebox with nothing left of it', () => {
  const place = lobby({ scene: new THREE.Scene(), colliders: [], sky: { lightAt: () => 1 } } as never);
  const body = new Body(false);
  const at = new THREE.Vector3(JUKEBOX.x - 3, 0, JUKEBOX.z);
  body.place(at, 0, 1);
  const owner = newOwner(body);
  watch(owner, body);
  place.close(at, 0, 'away');
  const gate = newGate();
  const jukebox = new THREE.Vector3(JUKEBOX.x, 1.25, JUKEBOX.z);
  let last = Infinity;
  for (let gone = 0; gone <= 1.0001; gone += 0.02) {
    place.act.gate!({} as Cue, owner, 1 - gone, gate);
    assert.ok(gate.radius <= last + 1e-6, `it grew again at ${gone.toFixed(2)}`);
    last = gate.radius;
    if (Math.abs(gone - CROSSES) < 0.011) assert.ok(gate.radius < 0.45 && gate.at.distanceTo(at) < 1.2);
    if (gate.at.distanceTo(owner.eye) < gate.radius) assert.equal(gate.shut, 0, 'they can see out while it is still round them');
    if (gone > CROSSES && jukebox.x - JUKEBOX.depth / 2 - gate.at.x < gate.radius) assert.equal(gate.shut, 1, 'nothing but light goes into the jukebox');
  }
  assert.ok(last < 1e-3);
  assert.ok(gate.at.distanceTo(jukebox) < JUKEBOX.depth);
});

test('a show that ends in the owner’s own room leaves its lights alone, and the friends duck out instead of vanishing', () => {
  const place = lobby({ scene: new THREE.Scene(), colliders: [], sky: { lightAt: () => 1 } } as never);
  const body = new Body(false);
  const at = new THREE.Vector3(JUKEBOX.x - 2, 0, JUKEBOX.z);
  body.place(at, 0, 1);
  const owner = newOwner(body);
  watch(owner, body);
  place.close(at, 0, 'room');
  const here: number[] = [];
  for (let gone = 0; gone <= 1.0001; gone += 0.05) {
    place.lights(gone);
    place.act.update({ time: 200, phase: 0 } as Cue, owner);
    assert.equal(place.act.look.exposure, 1);
    assert.equal(place.act.squad!({} as Cue, owner), null);
    here.push([0, 1, 2, 3].reduce((sum, i) => sum + place.act.joins!({} as Cue, i), 0));
  }
  assert.deepEqual([here[0], here.at(-1)], [4, 0]);
  for (let i = 1; i < here.length; i++) assert.ok(here[i] <= here[i - 1]);
});

test('a prompt shows its keys as keys, and leaves every other word alone', () => {
  const said = (prompt: string) =>
    takeApart(prompt)
      .map(({ word, control }) => (control ? `[${word}]` : word))
      .join(' ');
  assert.equal(said('Click to kick'), '[Click] to kick');
  assert.equal(said('W A S D to walk'), '[W] [A] [S] [D] to walk');
  assert.equal(said('Hold W to swing higher'), 'Hold [W] to swing higher');
  assert.equal(said('A or D to climb the walls'), '[A] or [D] to climb the walls');
  assert.equal(said('A for the big jump'), '[A] for the big jump');
  assert.equal(said('Look at a screen to wake it'), 'Look at a screen to wake it');
});

test('a prompt is up long enough to be read, or not at all', () => {
  const prompts = new Prompts();
  const [never, always] = [() => false, () => true];
  const FRAME = 0.1;
  assert.equal(prompts.step('Click to jump', never, never, FRAME), null, 'it would be gone before anybody had read it');
  assert.equal(prompts.step('Click to jump', always, never, FRAME), 'Click to jump');
  let up = 0;
  while (prompts.step(null, always, never, FRAME)) up += FRAME;
  assert.ok(up > READ - 2 * FRAME && up < READ + FRAME, `it stayed for ${up.toFixed(1)} s`);

  assert.equal(prompts.step('Click to jump', always, never, FRAME), 'Click to jump');
  assert.equal(prompts.step('Space to climb', always, never, FRAME), 'Click to jump', 'the next one waits its turn');
  assert.equal(prompts.step('Space to climb', always, always, FRAME), 'Space to climb', 'they did it');
  assert.equal(prompts.step('Space to climb', never, always, FRAME), 'Space to climb', 'the place still asks for it');
  assert.equal(prompts.step(null, always, never, FRAME), null, 'it had been answered');
});

test('a change of target updates the words immediately without restarting the reading time', () => {
  const prompts = new Prompts();
  const yes = { action: 'jump', text: 'Click to jump on Yes' };
  const also = { action: 'jump', text: 'Click to jump on Also yes' };
  const never = () => false;
  assert.equal(
    prompts.step(yes, () => samePrompt(yes, also), never, 0),
    yes,
  );
  assert.equal(prompts.step(also, never, never, 0.05), also);
  assert.equal(prompts.step(yes, never, never, 0.05), yes);
  assert.equal(prompts.step(null, never, never, READ - 0.11), yes);
  assert.equal(prompts.step(null, never, never, 0.02), null);
});

test('pressing something else does not dismiss a prompt that is still being read', () => {
  const prompts = new Prompts();
  const still = { ahead: 0, right: 0, run: false, jump: false, down: false, yaw: 0, pitch: 0 };
  const shake = 'Click to shake it';
  prompts.step(
    shake,
    () => true,
    () => false,
    0,
  );
  assert.equal(
    prompts.step(
      null,
      () => false,
      (shown) => answers(shown, still, samePrompt(shown, 'Click to reach for an ending')),
      0.1,
    ),
    shake,
  );
});

test('a prompt is answered by the keys it names, and one without any by whatever they do', () => {
  const still = { ahead: 0, right: 0, run: false, jump: false, down: false, yaw: 0, pitch: 0 };
  assert.equal(answers('Click to kick', still, true), true);
  assert.equal(answers('Click to kick', { ...still, ahead: 1, jump: true }, false), false);
  assert.equal(answers('Hold W to swing higher', { ...still, ahead: 1 }, false), true);
  assert.equal(answers('Hold W to swing higher', { ...still, ahead: -1 }, false), false);
  assert.equal(answers('A or D to climb the walls', { ...still, right: -1 }, false), true);
  assert.equal(answers('Look and swim', still, false), false);
  assert.equal(answers('Look and swim', { ...still, ahead: 1 }, false), true);
});
