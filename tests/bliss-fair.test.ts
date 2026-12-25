import assert from 'node:assert/strict';
import test from 'node:test';
import type * as THREE from 'three';
import { Vector3 } from 'three';
import { Body, STILL, type Input } from '../src/client/world/concert/body.js';
import { newOwner, type Owner } from '../src/client/world/concert/owner.js';
import { company } from '../src/client/world/concert/squad.js';
import { clear } from '../src/client/world/concert/venue.js';
import { HEIGHT } from '../src/client/player.js';
import { host, visit, workers } from './helpers/concert.js';
import { loadModelsFromDisk } from './helpers/models.js';

loadModelsFromDisk();
const { bliss } = await import('../src/client/world/bliss/acts/bliss.js');
const { buildLarks } = await import('../src/client/world/bliss/fair/larks.js');
const { buildRise } = await import('../src/client/world/bliss/fair/rise.js');
const { GIANT, TOP } = await import('../src/client/world/bliss/fair/planting.js');
const { buildVolley } = await import('../src/client/world/bliss/fair/volley.js');
const { CLOVER, land, PERCH, T } = await import('../src/client/world/bliss/fair/way.js');
const { cueAt, timeOfBar } = await import('../src/client/world/bliss/score.js');
const { buildCrowd } = await import('../src/client/world/bliss/crowd.js');
const { buildEx } = await import('../src/client/world/bliss/ex.js');
const { buildHill } = await import('../src/client/world/bliss/hill.js');
const { buildPerformer } = await import('../src/client/world/bliss/performer.js');

const RATE = 60;
type Way = readonly [x: number, z: number];
type Frame = { time: number; at: THREE.Vector3; seat: THREE.Vector3 | null; grounded: boolean; face: number; inside: boolean };

async function festival() {
  const hill = await buildHill(false);
  const [performer, double, ex] = await Promise.all([buildPerformer(false), buildPerformer(false), buildEx(false)]);
  const { act, owner, body, enter, live } = await visit(bliss, { host, soft: false, hill, performer, double, ex, crowd: buildCrowd(workers, hill.heightAt, false) }, false);
  const spot = new Vector3();
  /** Somebody who runs to one place after another, and then does whatever `keys` says. */
  return (from: number, seconds: number, ways: readonly Way[], keys: (time: number, owner: Owner) => Partial<Input> = () => ({}), press?: (time: number, owner: Owner) => boolean) => {
    enter(cueAt(from));
    const left = [...ways];
    const frames: Frame[] = [];
    for (let n = 1; n <= seconds * RATE; n++) {
      const time = from + n / RATE;
      const input: Input = { ...STILL, yaw: body.yaw };
      const [next] = left;
      // Thrown somewhere, they let it take them.
      const stomped = T.stomps.some((at) => time > at && time < at + 1.5);
      if (next && !owner.grounded && !input.jump && !stomped) left.length = 0;
      else if (next) {
        const [x, z] = [next[0] - owner.at.x, next[1] - owner.at.z];
        if (Math.hypot(x, z) < 0.35) left.shift();
        Object.assign(input, { ahead: 1, run: true, yaw: Math.atan2(-x, -z) });
      } else Object.assign(input, keys(time, owner));
      live(cueAt(time), 1 / RATE, input);
      if (press?.(time, owner)) act.press?.(cueAt(time), owner);
      const { x, y, z } = owner.at;
      const inside = clear(act.venue(cueAt(time), owner), x, z, y, HEIGHT, 0.9).touched;
      const seat = act.self?.(cueAt(time), owner)?.seat?.clone() ?? null;
      frames.push({ time, at: owner.at.clone(), seat, grounded: owner.grounded, face: act.focus(cueAt(time), spot, owner).distanceTo(owner.eye), inside });
    }
    const did = (kind: string) => owner.deeds.all(kind).map(({ time }) => time);
    const { at } = act.doorstep!(cueAt(from + seconds), owner);
    return { frames, did, arrived: !left.length, missed: at.distanceTo(owner.at) };
  };
}
const visiting = festival();

const jump = (_: number, owner: Owner) => ({ jump: owner.grounded && !owner.body.wish.jump });

test('the BLISS clover can be walked on to from the grass, and its leaves throw people into the pond and on to the net', async () => {
  const go = await visiting;
  const right = go(T.grass + 0.4, 5, [[CLOVER.x + 1.6, CLOVER.z + 1.6]]);
  assert.equal(right.did('leaf-0').length, 1);
  assert.ok(right.did('ripple').length >= 2, 'a skim is more than one splash');
  const left = go(T.grass + 0.4, 5, [[CLOVER.x - 1.6, CLOVER.z + 1.6]]);
  assert.equal(left.did('leaf-3').length, 1);
  assert.ok(left.did('net').length >= 2, 'the net throws them up again');
});

test('the BLISS clover still throws people clear of the grass once the planted hill is under it', async () => {
  const go = await visiting;
  const ways: Way[][] = [
    [[CLOVER.x + 1.6, CLOVER.z + 1.6]],
    [
      [8, 66],
      [CLOVER.x + 1.6, CLOVER.z - 1.6],
    ],
    [
      [-5, 66],
      [-3.5, 60],
      [CLOVER.x - 1.6, CLOVER.z - 1.6],
    ],
    [[CLOVER.x - 1.6, CLOVER.z + 1.6]],
  ];
  for (const from of [T.plant + 0.1, T.plant + 1.5])
    for (const [i, way] of ways.entries()) {
      const { did, frames } = go(from, 7, way);
      const [thrown] = did(`leaf-${i}`);
      assert.ok(thrown, `leaf ${i} throws nobody`);
      const down = frames.find(({ time, grounded }) => time > thrown + 0.02 && grounded)?.time ?? Infinity;
      assert.ok(down - thrown > 0.6, `leaf ${i} drops them after ${(down - thrown).toFixed(2)} s`);
    }
});

test('the BLISS kites are a jump away, and each carries people up over the crest', async () => {
  const go = await visiting;
  for (const [i, way] of (
    [
      [-6, 69],
      [12, 68],
      [-7, 52],
    ] as const
  ).entries()) {
    // The last waits behind the clover, so they come round it, on the side where no other kite can take them.
    const { frames, did } = i === 2 ? go(T.kites + 2.4, 11, [[8, 70], [9, 56], way], jump) : go(T.kites + 1, 13, [way], jump);
    assert.equal(did(`kite-${i}`).length, 1, `kite ${i}`);
    assert.equal(did(`kite-${i}-off`).length, 0, `kite ${i} dropped somebody`);
    assert.ok(Math.max(...frames.map(({ at }) => at.y)) > 20, `kite ${i} stays low`);
    const near = Math.min(...frames.filter(({ time }) => time < T.plant).map(({ face }) => face));
    assert.ok(near > 0.26 * GIANT + 1, `kite ${i} takes them ${near.toFixed(1)} m from the middle of the headliner's helmet`);
  }
});

test('a BLISS kite can still be caught while the planted hill comes up under it', async () => {
  const go = await visiting;
  const { did } = go(T.plant + 0.2, 3.3, [[-6, 69]], jump);
  assert.equal(did('kite-0').length, 1);
});

test('whoever the BLISS clover throws on to the small office lands on its roof, and still gets to its door', async () => {
  const go = await visiting;
  // It comes up behind the clover just as they run on to that, and they steer for it in the air.
  const { frames, missed } = go(T.bliss - 1, 5.4, [[CLOVER.x - 0.4, CLOVER.z + 1.2]], (_, { at }) => ({ ahead: Math.hypot(at.x + 2.4, at.z - 59.4) > 0.6 ? 1 : 0, yaw: Math.atan2(at.x + 2.4, at.z - 59.4) }));
  const roof = frames.filter(({ time, grounded, at }) => time > T.bliss + 1 && grounded && at.y > TOP + 0.3);
  assert.ok(roof.length > 30, `${roof.length} frames on the roof`);
  assert.ok(missed < 3, `${missed.toFixed(1)} m from its door`);
});

test('the BLISS ball goes on from where it was hit, on the planted hill as well', () => {
  const rise = buildRise();
  const cue = cueAt(T.plant + 4);
  rise.set({ at: { x: 30, z: 62 }, radius: 56, high: 20 }, cue.time);
  const volley = buildVolley(rise);
  const owner = newOwner(new Body(false));
  const [before, after] = [new Vector3(), new Vector3()];
  volley.at(owner, cue.beat, before);
  owner.eye.copy(before).x += 7;
  assert.ok(volley.press(cue, owner, host));
  volley.at(owner, cue.beat, after);
  assert.ok(after.distanceTo(before) < 0.01, `it jumps ${after.distanceTo(before).toFixed(1)} m`);
});

test('the crowd sends the BLISS ball to the owner on a bar line, wherever they are and whichever way they look', async () => {
  const go = await visiting;
  const volley = buildVolley(buildRise());
  const at = new Vector3();
  const lands = timeOfBar(81);
  const owners: Record<string, (time: number) => Partial<Input>> = {
    'whoever stands still': () => ({}),
    'whoever has turned away': (time) => ({ yaw: Math.PI * Math.min(1, time - T.start) }),
    'whoever runs off': (time) => ({ ahead: 1, run: true, yaw: 1.2 + 0.4 * (time - T.start) }),
  };
  for (const [name, keys] of Object.entries(owners)) {
    const was = new Vector3();
    let fastest = 0;
    let shown = 0;
    const { did } = go(T.start, 11, [], keys, (time, owner) => {
      volley.at(owner, cueAt(time).beat, at);
      if (time > T.start + 0.1) fastest = Math.max(fastest, at.distanceTo(was) * RATE);
      was.copy(at);
      if (Math.abs(time - lands) < 0.15 && at.clone().sub(owner.eye).normalize().dot(owner.ahead) > 0.5) shown++;
      return false;
    });
    const [hit] = did('ball');
    assert.ok(Math.abs(hit - lands) < 0.1, `${name} meets it at ${hit?.toFixed(2)} s and not at ${lands.toFixed(2)} s`);
    assert.ok(shown > 5, `${name} has it in front of them in ${shown} frames`);
    assert.ok(fastest < 45, `it goes ${fastest.toFixed()} m/s past ${name}`);
  }
});

test('the BLISS swing takes people as they walk on to it, and letting go lands them on the net', async () => {
  const go = await visiting;
  const { did, frames } = go(
    T.grass + 0.4,
    15,
    [
      [-14, 60],
      [-14, 58],
    ],
    (time) => ({ jump: Math.abs(time - 156) < 0.1 }),
  );
  const [off] = did('swing-off');
  assert.equal(did('swing').length, 1);
  assert.ok(did('net')[0] - off < 1.6, 'straight on to it');
  const lifted = (forwards: boolean) => {
    const out = frames.flatMap(({ at, seat }) => (seat && (forwards ? at.z < 56 : at.z > 60) ? [seat.y - at.y] : []));
    return out.reduce((sum, up) => sum + up, 0) / out.length;
  };
  assert.ok(lifted(true) > lifted(false) + 0.3, `feet ${lifted(true).toFixed(2)} m up in front, ${lifted(false).toFixed(2)} m at the back`);
  const last = frames.at(-1)!.at;
  assert.ok(Math.hypot(last.x + 14, last.z - 43.5) < 1, 'and they stay on it');
});

test('the BLISS card stairs can be run up without a jump, and the slide at the top ends in the pond', async () => {
  const go = await visiting;
  const { did, frames } = go(T.grass + 1, 21, [
    [-24, 45],
    [-27, 37],
    [-31, 28],
    [-31, 19],
    [-26.5, 10],
    [-20, 5],
    [PERCH.x, PERCH.z],
    [-15, 5.5],
  ]);
  assert.equal(did('flume').length, 1);
  assert.ok(did('flume')[0] < T.touch2, 'in time for the way down');
  assert.equal(did('flume-off').length, 1);
  assert.ok(did('ripple').length, 'they come off it over the water');
  // They are held with their soles under the glass, and their feet lie on it.
  const legs = frames.filter(({ time, seat }) => seat && time > did('flume')[0] + 0.3);
  assert.ok(legs.length > 60 && legs.every(({ at, seat }) => seat!.y > at.y + 0.05), 'their legs stay on top of the slide');
  // Never thrown about on the way: no frame moves them further than the slide is fast.
  for (let i = 1; i < frames.length; i++) assert.ok(frames[i].at.distanceTo(frames[i - 1].at) < 0.6, `${frames[i].time.toFixed(2)} s`);
});

test('the BLISS crowd catches whoever jumps on it, passes them along on its hands, and throws them up again on Space', async () => {
  const go = await visiting;
  const { did, frames } = go(T.grass + 0.4, 9, [[3, 82]], (time, owner) => ({ jump: jump(time, owner).jump || Math.abs(time - 152) < 0.1 }));
  const [on, again] = did('surf');
  const [off] = did('surf-off');
  assert.ok(on < off && off < again && again - off < 2.5, 'and they come down on it again');
  const carried = frames.filter(({ time }) => time > on + 1 && time < off);
  assert.ok(carried.every(({ grounded }) => !grounded));
  assert.ok(carried[0].at.distanceTo(carried.at(-1)!.at) > 8);
});

test('the BLISS crowd passes people round the clouds and the card stairs, never through them', async () => {
  const go = await visiting;
  const middle = { x: 3, z: 40 };
  // Along the inner row, past the two low clouds and under the stairs.
  const { did, frames } = go(T.grass + 0.4, 20, [[-1, 82]], (_, owner) => {
    const [x, z] = [owner.at.x - middle.x, owner.at.z - middle.z];
    return owner.deeds.last('surf') ? { yaw: Math.atan2(z + 0.15 * x, -x + 0.15 * z) } : jump(0, owner);
  });
  assert.equal(did('surf-off').length, 0);
  const carried = frames.filter(({ time }) => time > did('surf')[0]);
  assert.ok(carried.at(-1)!.at.z < 10, 'all the way past the stairs');
  assert.deepEqual(
    carried
      .filter(({ inside }) => inside)
      .map(({ time, at }) => `${time.toFixed(2)} s at ${at.toArray().map((v) => v.toFixed(1))}`)
      .slice(0, 5),
    [],
  );
  const aside = carried.slice(1).map(({ at }, i) => Math.hypot(at.x - carried[i].at.x, at.z - carried[i].at.z));
  assert.ok(Math.max(...aside) < 0.2, `${Math.max(...aside).toFixed(2)} m in a frame`);
});

test('the office comes to everybody on the BLISS hill, so that they cross on its doorstep wherever they are', async () => {
  const go = await visiting;
  const seconds = 7;
  const from = T.end - seconds;
  const wanderers: Parameters<typeof go>[] = [
    [from, seconds, []],
    [from, seconds, [[3, 40]]],
    [
      from,
      seconds,
      [
        [45, 40],
        [3, 80],
        [-40, 30],
      ],
    ],
    [from, seconds, [], jump],
    [from, seconds, [], (time) => ({ ahead: 1, run: true, yaw: time * 1.7 })],
  ];
  for (const [i, wanderer] of wanderers.entries()) assert.ok(go(...wanderer).missed < 0.01, `wanderer ${i}`);
});

test('the BLISS clouds take people from the grass to the duck and on to the slide, whether they look at the next one or keep running at it', async () => {
  const go = await visiting;
  const steps = ['cloud-0', 'cloud-1', 'cloud-2', 'cloud-3', 'cloud-4', 'duck'];
  const next = [
    [-17.7, 71.2],
    [-26.5, 66],
    [-33, 57],
    [-37.5, 47.5],
    [-36, 35.5],
    [PERCH.x, PERCH.z],
  ];
  for (const ahead of [0, 1]) {
    const { did } = go(T.grass + 0.6, 14, [[-6.5, 76.5]], (time, owner) => {
      const on = steps.findLastIndex((kind) => owner.deeds.last(kind));
      // Thrown by one, they are already looking past where they will land.
      const [x, z] = on < 0 ? [-9.6, 75.4] : next[Math.min(on + 1, next.length - 1)];
      return { yaw: Math.atan2(owner.at.x - x, owner.at.z - z), ahead: on < 0 ? 1 : ahead, run: true, jump: on < 0 && time % 0.8 < 0.4 };
    });
    const times = steps.map((kind) => did(kind)[0]);
    assert.ok(
      times.every((time, i) => time > (times[i - 1] ?? 0)),
      `${ahead ? 'running' : 'looking'}: ${times}`,
    );
    assert.equal(did('flume').length, 1, ahead ? 'running' : 'looking');
    assert.ok(did('flume')[0] < T.touch2, 'in time to be back for the planting');
  }
});

test('the BLISS friends each have their own fun close to the owner, move there without a jump, and are back for the planting', async () => {
  const owner = newOwner(new Body(false));
  owner.friends = company(workers);
  const larks = buildLarks();
  const nobody = owner.friends.map(() => null);
  const before: (THREE.Vector3 | null)[] = owner.friends.map(() => null);
  const seen = new Set<string>();
  for (let time = T.stomps[0] - 2; time < T.plant; time += 1 / RATE) {
    // Up the hill at a run, as whoever goes to see the headliner does.
    const z = 60 - 5 * (time - T.stomps[0] + 2);
    owner.at.set(0, land(0, z), z);
    owner.trail.note({ time, at: owner.at, yaw: 0, pitch: 0, size: 1, grounded: true, flying: false, stride: 0, carried: new Vector3() });
    larks.squad(cueAt(time), owner, nobody).forEach((spot, i) => {
      const at = spot && spot.settled! > 0.98 ? spot.at.clone() : null;
      if (at && before[i]) assert.ok(at.distanceTo(before[i]) < 0.9, `friend ${i} jumps ${at.distanceTo(before[i]).toFixed(2)} m at ${time.toFixed(2)}`);
      if (at) assert.ok(at.distanceTo(owner.at) < 20, `friend ${i} is ${at.distanceTo(owner.at).toFixed(1)} m away at ${time.toFixed(2)}`);
      if (at) seen.add(`${i}`);
      before[i] = at;
      if (time > T.touch2) assert.equal(spot, null, `friend ${i} is still away at ${time.toFixed(2)}`);
    });
  }
  assert.equal(seen.size, owner.friends.length);
});
