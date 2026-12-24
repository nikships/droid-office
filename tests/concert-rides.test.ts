import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { cueAt, timeOfBar } from '../src/client/world/bliss/score.js';
import { Body, STILL, type Input } from '../src/client/world/concert/body.js';
import { newOwner, watch, type Owner } from '../src/client/world/concert/owner.js';
import { clinging, holding, Line, pad, ride, riding, swing, swinging, trough, type Pad, type Rail, type Rope } from '../src/client/world/concert/rides.js';
import type { Cue } from '../src/client/world/concert/score.js';
import type { Venue } from '../src/client/world/concert/venue.js';

const DT = 1 / 60;
const SIZES = [0.02, 1, 50];
/** Drums on every beat from here on. */
const START = timeOfBar(29);
const points = (size: number, ...list: [number, number, number][]) => list.map((at) => new THREE.Vector3(...at).multiplyScalar(size));

type Frame = { time: number; cue: Cue; owner: Owner; body: Body; did: unknown };
/** Somebody in a place for a while, a frame at a time, with whatever it does to them. */
function visit(
  size: number,
  at: [number, number, number],
  venue: Venue,
  play: (cue: Cue, owner: Owner) => unknown,
  seconds: number,
  keys: (time: number, owner: Owner) => Partial<Input>,
  each: (frame: Frame) => void = () => {},
  soft = false,
) {
  const body = new Body(soft);
  const owner = newOwner(body);
  owner.here = true;
  body.place(new THREE.Vector3(...at).multiplyScalar(size), 0, size);
  watch(owner, body);
  for (let n = 1; n <= seconds / DT; n++) {
    const time = n * DT;
    const cue = cueAt(START + time, soft);
    const did = play(cue, owner);
    body.step(DT, { ...STILL, ...keys(time, owner) }, { size, ...venue });
    watch(owner, body);
    for (const { kind, strength } of body.cues) owner.deeds.note(kind, cue.time, owner.at, owner.ahead, strength);
    each({ time, cue, owner, body, did });
  }
  return { owner, body };
}

test('a line is even all the way along, and knows where on it is nearest', () => {
  for (const size of SIZES) {
    const line = new Line(points(size, [0, 0, 0], [0, 3, -10], [8, 1, -14], [20, 6, -10]));
    const [here, there, way] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    for (let i = 0; i < 40; i++) {
      const along = (i / 40) * line.length * 0.97;
      const step = line.length * 0.01;
      line.at(along, here);
      line.at(along + step, there);
      assert.ok(Math.abs(there.distanceTo(here) / step - 1) < 0.03, `${there.distanceTo(here) / step} at ${i}`);
      assert.ok(
        there
          .sub(here)
          .normalize()
          .dot(line.way(along + step / 2, way)) > 0.995,
        'the way it goes',
      );
      assert.ok(Math.abs(line.nearest(here) - along) < 0.05 * size, `nearest ${line.nearest(here)} of ${along}`);
    }
  }
  const loop = new Line(points(1, [5, 0, 0], [0, 0, 5], [-5, 0, 0], [0, 0, -5]), true);
  assert.ok(loop.at(loop.length + 2, new THREE.Vector3()).distanceTo(loop.at(2, new THREE.Vector3())) < 1e-6, 'round and round');
});

test('a jump onto a rail or up to a zip takes them along it to the end, smoothly, and it is the same thing asked twice', () => {
  for (const size of SIZES)
    for (const how of ['grind', 'zip'] as const) {
      const high = how === 'zip' ? 2.6 : 0.8;
      const rail: Rail = { line: new Line(points(size, [0, high, -3], [0, high + 0.4, -14], [6, high + 1, -24])), kind: 'line', how, speed: 11 * size };
      const was = new THREE.Vector3(0, 0, 2 * size);
      const [spot, seen] = [new THREE.Vector3(), new Set<unknown>()];
      let [fast, on] = [0, 0];
      const { owner } = visit(
        size,
        [0, 0, 2],
        { ground: () => 0 },
        (cue, who) => ride(rail, cue, who),
        6,
        (time) => ({ ahead: 1, run: true, jump: time > 0.35 && time < 0.7 }),
        ({ cue, owner: who, body, did }) => {
          seen.add(did);
          fast = Math.max(fast, body.pos.distanceTo(was) / DT / size);
          was.copy(body.pos);
          const there = riding(rail, who, cue.time);
          if (!there || there.over) return;
          on += DT;
          if (on > 0.7) {
            rail.line.at(there.along, spot);
            assert.ok(Math.abs(spot.distanceTo(body.pos) / size - (how === 'zip' ? 1.72 : 0)) < 0.12, `${how} at size ${size}: ${spot.distanceTo(body.pos) / size} from the line`);
          }
          const hands = holding(rail, who, cue);
          if (how === 'grind') assert.equal(hands, 'fly');
          else assert.ok(typeof hands === 'object' && hands && on > 0.7 ? hands.at.distanceTo(who.eye) < 0.72 * size : true, 'the bar is within reach');
        },
      );
      assert.ok(on > 1.4 && on < 3.5, `${how} at size ${size} took ${on.toFixed(2)} s`);
      assert.ok(seen.has('on') && seen.has('riding') && seen.has('off'));
      assert.ok(fast < 26, `${how} at size ${size} went ${fast.toFixed(1)} sizes a second`);
      assert.equal(owner.deeds.all('line').length, 1, 'off the end is off');
      assert.ok(owner.at.z < -24 * size, 'and the speed goes on');
    }
});

test('nobody walks onto a rail by accident, and a hop comes off it with its speed', () => {
  const rail: Rail = { line: new Line(points(1, [0, 0.3, 0], [0, 0.3, -60])), kind: 'line', how: 'grind', speed: 12 };
  const floor: Venue = { ground: () => 0 };
  const walked = visit(
    1,
    [0, 0, 3],
    floor,
    (cue, who) => ride(rail, cue, who),
    2,
    () => ({ ahead: 1 }),
  );
  assert.equal(walked.owner.deeds.last('line'), undefined);
  let [after, hopped] = [0, 0];
  visit(
    1,
    [0, 0, 3],
    floor,
    (cue, who) => ride(rail, cue, who),
    2.6,
    (time) => ({ ahead: 1, run: true, jump: (time > 0.25 && time < 0.4) || time > 1.8 }),
    ({ did, body }) => {
      if (did === 'off') hopped = body.velocity.y;
      if (hopped && !after) after = -body.velocity.z;
    },
  );
  assert.ok(hopped > 4, `up at ${hopped}`);
  assert.ok(after > 10, `along at ${after}`);
});

test('a rope swings somebody back and forth, further when they pull, never over the top, and lets go forwards', () => {
  for (const size of SIZES) {
    const rope: Rope = { top: new THREE.Vector3(0, 8, -3).multiplyScalar(size), length: 7 * size, kind: 'rope' };
    const go = (pulls: boolean, lets = false) => {
      let far = 0;
      let on = 0;
      const was = new THREE.Vector3(0, 0, 0.5 * size);
      const visited = visit(
        size,
        [0, 0, 0.5],
        { ground: () => 0 },
        (cue, who) => swing(rope, cue, who),
        9,
        (time, who) => ({ ahead: time < 0.8 || (pulls && Math.floor(time * 5) % 2 === 0) ? 1 : 0, jump: (time > 0.15 && time < 0.4) || (lets && who.velocity.z < -3 * size && time > 4) }),
        ({ cue, owner, body }) => {
          assert.ok(body.pos.distanceTo(was) / DT / size < 17, `${body.pos.distanceTo(was) / DT / size} sizes a second`);
          was.copy(body.pos);
          const there = swinging(rope, owner, cue.time);
          if (!there) return;
          on += DT;
          far = Math.max(far, on > 3 ? Math.abs(there.hands.z - rope.top.z) / size : 0);
          assert.ok(there.hands.y < rope.top.y, 'never over the top');
          if (on > 0.7) assert.ok(clinging(rope, owner, cue)!.at.distanceTo(owner.eye) < 0.7 * size, 'in reach of their hands');
        },
      );
      return { ...visited, far, on };
    };
    const [hangs, pulls, lets] = [go(false), go(true), go(true, true)];
    assert.ok(hangs.far > 0.5, `swung ${hangs.far}`);
    assert.ok(pulls.far > hangs.far * 1.3, `pulled ${pulls.far} against ${hangs.far}`);
    assert.ok(lets.owner.deeds.last('rope-off') && lets.owner.at.z < rope.top.z, 'off it, on the far side');
  }
});

test('a pad waits for the kick and throws whoever stands on it to where it says, calm or not', () => {
  for (const soft of [false, true]) {
    const spring: Pad = { at: new THREE.Vector3(), radius: 1.5, to: new THREE.Vector3(6, 5, -12), high: 4, kind: 'pad' };
    const ground = (x: number, z: number) => (Math.hypot(x - spring.to.x, z - spring.to.z) < 3 ? 5 : 0);
    let threw = Infinity;
    const { owner } = visit(
      1,
      [0.5, 0, 0],
      { ground },
      (cue, who) => pad(spring, cue, who) && (threw = Math.min(threw, cue.phase)),
      2.4,
      () => ({}),
      undefined,
      soft,
    );
    assert.ok(threw <= 0.2, `threw at ${threw} of a beat`);
    assert.equal(owner.deeds.all('pad').length, 1);
    assert.ok(owner.at.distanceTo(spring.to) < 0.8, `came down at ${owner.at.toArray()}`);
    const beside = visit(
      1,
      [4, 0, 0],
      { ground },
      (cue, who) => pad(spring, cue, who),
      1.5,
      () => ({}),
    );
    assert.equal(beside.owner.deeds.last('pad'), undefined);
  }
});

test('a trough carries somebody down round its bends without a key, and keeps them in it', () => {
  for (const size of SIZES) {
    const line = new Line(points(size, [0, 12, 0], [0, 9, -12], [7, 5, -22], [18, 1.5, -26], [30, 0.4, -26]));
    const venue: Venue = { ground: trough(line, 4 * size, 1.4 * size, () => 0), slick: 1 };
    const spot = new THREE.Vector3();
    let fast = 0;
    const { owner } = visit(
      size,
      [0, 12, -0.6],
      venue,
      () => null,
      7,
      (time) => ({ ahead: time < 0.3 ? 1 : 0 }),
      ({ owner: who, body }) => {
        fast = Math.max(fast, body.velocity.length() / size);
        if (who.at.x > 28 * size) return;
        line.at(line.nearest(who.at, true), spot);
        assert.ok(Math.hypot(who.at.x - spot.x, who.at.z - spot.z) < 2 * size, `out of it at ${who.at.clone().divideScalar(size).toArray()}`);
      },
    );
    assert.ok(owner.at.x > 26 * size, `got to ${owner.at.clone().divideScalar(size).toArray()}`);
    assert.ok(fast > 9 && fast < 30, `${fast} sizes a second`);
  }
});
