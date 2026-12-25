import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { STILL, type Input } from '../src/client/world/concert/body.js';
import { host, visit, workers } from './helpers/concert.js';
import { loadModelsFromDisk } from './helpers/models.js';

loadModelsFromDisk();
const { happy } = await import('../src/client/world/bliss/acts/happy.js');
const { cueAt } = await import('../src/client/world/bliss/score.js');
const { buildCrowd } = await import('../src/client/world/bliss/crowd.js');
const { buildEx } = await import('../src/client/world/bliss/ex.js');
const { buildHill } = await import('../src/client/world/bliss/hill.js');
const { buildPerformer } = await import('../src/client/world/bliss/performer.js');
const { ANCHOR, buildArc, T, WATER } = await import('../src/client/world/bliss/swing/arc.js');
const { billows } = await import('../src/client/world/bliss/swing/face.js');
const { AIRTIME } = await import('../src/client/world/bliss/swing/ride.js');

type Keys = (time: number) => Partial<Input>;
type Frame = { time: number; at: THREE.Vector3; speed: number; hop: number };

async function swing(soft: boolean) {
  const hill = await buildHill(soft);
  const [performer, double, ex] = await Promise.all([buildPerformer(soft), buildPerformer(soft), buildEx(soft)]);
  const place = await visit(happy, { host, soft, hill, performer, double, ex, crowd: buildCrowd(workers, hill.heightAt, soft) }, soft);
  return { ...place, performer };
}

test('leaving the swing releases its scenery but not the headliner', async () => {
  const { act, performer, owner, enter } = await swing(false);
  const cue = cueAt(T.water, false);
  enter(cue);
  const scenery = new Set<THREE.BufferGeometry>();
  act.scene.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) return;
    scenery.add(node.geometry);
    node.geometry.addEventListener('dispose', () => scenery.delete(node.geometry));
  });
  assert.ok(scenery.size);
  act.update(cue, owner);
  assert.equal(performer.group.parent, act.scene);
  performer.group.traverse((node) => {
    if (node instanceof THREE.Mesh) node.geometry.addEventListener('dispose', () => assert.fail('disposed a shared performer'));
  });
  act.dispose();
  assert.equal(scenery.size, 0);
});

async function rider(soft: boolean) {
  const { act, owner, body, enter, live } = await swing(soft);
  /** The whole place, from walking in to falling out of it, with somebody's hands on the keys. */
  return (keys: Keys, rate = 120): Frame[] => {
    const start = 89.1;
    enter(cueAt(start, soft));
    const frames: Frame[] = [];
    const was = new THREE.Vector3().copy(owner.at);
    for (let n = 1; start + n / rate < T.end + 0.9; n++) {
      const time = start + n / rate;
      live(cueAt(time, soft), 1 / rate, { ...STILL, yaw: 0, ...keys(time) });
      act.update(cueAt(time, soft), owner);
      frames.push({ time, at: owner.at.clone(), speed: body.velocity.length(), hop: owner.at.distanceTo(was) });
      was.copy(owner.at);
    }
    return frames;
  };
}
const at = (frames: readonly Frame[], time: number) => frames.reduce((best, frame) => (Math.abs(frame.time - time) < Math.abs(best.time - time) ? frame : best)).at;
const crest = (frames: readonly Frame[]) => Math.max(...frames.map((frame) => frame.at.y));

test('nobody on the BLISS swings goes through the side of the cloud they came off', () => {
  const seat = new THREE.Vector3();
  const cloud = billows();
  for (const soft of [false, true]) {
    const arc = buildArc(soft);
    for (let time = T.drop; time < T.silence; time += 1 / 120) {
      arc.at(time, seat);
      for (const { at: middle, size } of cloud) {
        // The lanes run this far either side of the owner's own.
        const across = Math.max(0, Math.abs(middle.x) - 13);
        const away = Math.hypot(across, middle.y - seat.y - 0.9, middle.z - seat.z) - size;
        assert.ok(away > 0.5, `${away.toFixed(2)} m from a billow at ${time.toFixed(2)} s`);
      }
    }
  }
});

for (const soft of [false, true]) {
  const how = soft ? ' in reduced motion' : '';
  const built = rider(soft);

  test(`the BLISS swing${how} carries somebody who does nothing, all the way`, async () => {
    const frames = (await built)(() => ({}));
    const low = Math.min(...frames.filter(({ time }) => time > T.happy && time < T.silence).map((frame) => frame.at.y));
    if (soft) assert.ok(low > 15, `came down to ${low.toFixed(1)} m`);
    else assert.ok(low > WATER && low < WATER + 0.6, `feet skim the water, and were at ${low.toFixed(2)} m`);
    const quiet = frames.filter(({ time }) => time > T.help && time < T.falls);
    assert.ok(
      quiet.every(({ speed }) => speed < 14),
      'nobody hangs still at the top',
    );
    assert.ok(at(frames, T.falls).y > low + (soft ? 10 : 60), 'the top is no height at all');
    const last = frames.at(-1)!;
    assert.ok(last.at.y < at(frames, T.end).y - 5, 'the last thing that happens is the fall');
  });

  test(`the BLISS swing${how} goes higher for somebody who pumps it, and never as high as what it hangs from`, async () => {
    const ride = await built;
    const sat = crest(ride(() => ({})));
    const pumped = crest(ride((time) => ({ ahead: time < T.drop ? -1 : 1 })));
    assert.ok(pumped > sat + (soft ? 4 : 12), `${pumped.toFixed(1)} m against ${sat.toFixed(1)}`);
    assert.ok(pumped < ANCHOR.y - 60);
  });

  test(`somebody on the BLISS swing${how} is at the very top when the beat drops them`, async () => {
    const ride = await built;
    const hands: Keys[] = [() => ({}), (time) => ({ ahead: time < T.drop ? -1 : 1 }), (time) => ({ right: 1, jump: time > T.silence && time < T.silence + 0.1 })];
    for (const keys of hands) {
      const frames = ride(keys).filter(({ time }) => time > T.help);
      const { time } = frames.reduce((top, frame) => (frame.at.y > top.at.y ? frame : top));
      assert.ok(Math.abs(time - T.falls) < 0.05, `the top was ${(time - T.falls).toFixed(2)} s from the beat`);
    }
  });

  test(`the BLISS swing${how} can be let go of and always has them again`, async () => {
    const ride = await built;
    const sat = ride(() => ({}));
    const leapt = ride((time) => ({ jump: time > T.water && time < T.water + 0.05 }));
    const middle = T.water + AIRTIME / 2;
    assert.ok(at(leapt, middle).y > at(sat, middle).y + (soft ? 0.8 : 2), 'letting go did nothing');
    const back = T.water + AIRTIME + 0.06;
    assert.ok(at(leapt, back).distanceTo(at(sat, back)) < 0.1, 'the seat came back without them');
  });

  test(`the BLISS swing${how} is one smooth ride whatever they do with the keys`, async () => {
    const ride = await built;
    const wild: Keys[] = [
      (time) => ({ right: Math.sin(time * 5) > 0 ? 1 : -1, ahead: 1, run: true }),
      (time) => ({ right: 1, jump: Math.floor(time * 3) % 2 === 0, yaw: time * 4 }),
      (time) => ({ ahead: -1, right: -1, jump: true, yaw: Math.sin(time) * 3 }),
    ];
    for (const [n, keys] of wild.entries()) {
      const frames = ride(keys);
      for (const { time, hop, speed } of frames) {
        assert.ok(hop < 0.8, `hands ${n} at ${time.toFixed(2)}: moved ${hop.toFixed(2)} m in a frame`);
        assert.ok(speed < 90, `hands ${n} at ${time.toFixed(2)}: ${speed.toFixed()} m/s`);
      }
      const across = frames.filter(({ time }) => time > T.drop && time < T.help).map((frame) => Math.abs(frame.at.x));
      assert.ok(Math.max(...across) < 5.2, `hands ${n}: swung ${Math.max(...across).toFixed(1)} m across, into the next seat`);
    }
  });

  test(`the BLISS swing${how} is the same ride at any frame rate`, async () => {
    const ride = await built;
    const keys: Keys = (time) => ({ ahead: 1, right: time > T.water ? 1 : 0 });
    const [slow, fast] = [ride(keys, 30), ride(keys, 120)];
    assert.ok(at(slow, T.silence).distanceTo(at(fast, T.silence)) < 1.6);
  });
}
