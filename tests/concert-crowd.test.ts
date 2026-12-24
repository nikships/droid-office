import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { Body, STILL, type Input } from '../src/client/world/concert/body';
import { colourful, dressed } from '../src/client/world/concert/crowd/crowd';
import { surveyed } from '../src/client/world/concert/crowd/ground';
import { newRegard, regard, stepAside } from '../src/client/world/concert/crowd/regard';
import { seat } from '../src/client/world/concert/crowd/seating';
import { newOwner, watch } from '../src/client/world/concert/owner';
import { RADIUS } from '../src/client/player';
import type { Cue } from '../src/client/world/concert/score';

test('a lawn keeps its clearing, faces nobody into anybody and seats everyone', () => {
  const seats = seat('lawn', 2400, 6);
  assert.equal(seats.length, 2400 * 4);
  const heads = Array.from({ length: 2400 }, (_, i) => {
    const [x, , z, yaw] = seats.subarray(i * 4, i * 4 + 4);
    return { x: x - Math.sin(yaw) * 0.55, z: z - Math.cos(yaw) * 0.55, away: Math.hypot(x, z) };
  });
  assert.ok(Math.min(...heads.map((h) => h.away)) > 6);
  let closest = Infinity;
  for (let i = 0; i < heads.length; i++) for (let j = 0; j < i; j++) closest = Math.min(closest, Math.hypot(heads[i].x - heads[j].x, heads[i].z - heads[j].z));
  assert.ok(closest > 0.3, `two heads ${closest.toFixed(2)} m apart`);
});

test('a surveyed ground agrees with the height it was given, and swaps back to an earlier one', () => {
  const hill = (x: number, z: number) => 6 * Math.exp(-((x / 30) ** 2) - (z / 24) ** 2);
  const flat = () => 0;
  const ground = surveyed(hill);
  const first = ground.version();
  for (const [x, z] of [
    [0, 0],
    [13.3, -7.1],
    [-41, 60],
  ]) {
    assert.equal(ground.stand(x, 0.8, z)[1], hill(x, z) + 0.8);
    assert.ok(Math.abs(ground.uneven(x, z)) < 0.02);
  }
  ground.use(flat);
  assert.notEqual(ground.version(), first);
  assert.equal(ground.stand(4, 0, 4)[1], 0);
  ground.use(hill);
  assert.equal(ground.version(), first);
  ground.dispose();
});

test('a front row keeps every worker colour and is never short of others', () => {
  const strangers = ['#d8456b', '#7b5bd6', '#3f8fe8', '#3cbf48', '#fff04a', '#7fe3f5', '#ff5f8f', '#b4e33f', '#2f6bff'];
  const wear = (...colors: string[]) =>
    dressed(
      colors.map((color) => ({ color })),
      strangers,
    );
  assert.deepEqual(['#8b95a5', '#9aa0a6', '#ffffff'].filter(colourful), []);
  for (const own of [[], ['#8b95a5'], ['#e0913f'], ['#8b95a5', '#e0913f', '#8b95a5']]) assert.ok(new Set(wear(...own)).size >= 8, `${own.length} workers`);
  assert.deepEqual(wear('#8b95a5', '#e0913f').slice(0, 1), ['#e0913f']);
  const full = [...strangers].reverse();
  assert.deepEqual(wear(...full), full);
});

const DT = 1 / 60;
/** Somebody on a level floor with a crowd about them, a frame at a time. */
function among(size = 1) {
  const body = new Body();
  const owner = newOwner(body);
  body.place(new THREE.Vector3(), 0, size);
  watch(owner, body);
  let time = 10;
  const note = () => owner.trail.note({ time, at: owner.at, yaw: owner.yaw, size: owner.size, grounded: owner.grounded, flying: body.flying, stride: body.stride, carried: body.carried });
  note();
  return {
    body,
    owner,
    get time() {
      return time;
    },
    live(seconds: number, input: Partial<Input> = {}) {
      for (let i = 0; i < Math.round(seconds / DT); i++) {
        time += DT;
        body.step(DT, { ...STILL, ...input }, { ground: () => 0, size });
        watch(owner, body);
        note();
        for (const { kind, strength } of body.cues) owner.deeds.note(kind, time, owner.at, owner.ahead, strength);
      }
    },
    seen: (soft = false) => regard(newRegard(), { time } as Cue, owner, (at) => at, soft),
  };
}

test('a crowd makes room for the owner and nobody is put on top of anybody', () => {
  const me = among();
  me.live(0.5);
  const known = me.seen();
  for (let angle = 0; angle < 6.3; angle += 0.3) {
    let last = 0;
    for (let far = 0.05; far < 8; far += 0.1) {
      const at = stepAside(known, { x: Math.sin(angle) * far, z: Math.cos(angle) * far });
      const away = Math.hypot(at.x, at.z);
      assert.ok(away > 0.85, `${away.toFixed(2)} m from the owner`);
      assert.ok(away > last, 'whoever stood behind still does');
      last = away;
    }
    assert.ok(last - 7.95 < 0.05, 'and somebody far off never moves');
  }
});

test('a lane opens the way the owner walks, and closes behind them', () => {
  const me = among();
  me.live(1.5, { ahead: 1 });
  const known = me.seen();
  const beside = (ahead: number) => {
    const at = stepAside(known, { x: 0.15, z: me.owner.at.z - ahead });
    return Math.abs(at.x);
  };
  assert.ok(beside(1.4) > RADIUS, `${beside(1.4)} ahead of them`);
  assert.ok(beside(7) < 0.2 && beside(-7) < 0.2, 'nobody else has to move');
});

test('a crowd jumps with the owner, but nobody can follow them into the sky', () => {
  const me = among();
  me.live(0.5);
  me.live(0.3, { jump: true });
  assert.ok(me.seen().hops[0] > 0.7);
  me.live(1.5);
  assert.equal(Math.max(...me.seen().hops), 0);
  me.body.launch(0, 17, 0);
  me.live(1.4);
  assert.ok(me.owner.at.y > 4);
  assert.equal(me.seen().hops[0], 0);
});

test('people clear the spot somebody is falling on, feel them land, and close in again', () => {
  const me = among();
  me.live(0.3);
  const usual = me.seen().me.w;
  me.live(0.4, { jump: true });
  me.live(0.6);
  assert.equal(me.seen().landings[0].w, 0, 'an ordinary jump moves nobody');
  me.body.launch(0, 17, 0);
  me.live(0.9);
  assert.equal(me.seen().me.w, 0, 'nobody makes room for somebody eight metres up');
  while (me.owner.at.y > 1) me.live(DT);
  const coming = me.seen().me.w;
  assert.ok(coming > usual + 0.5, `${coming} before they land`);
  me.live(0.3);
  const { landings, me: room } = me.seen();
  assert.ok(landings[0].w > 0.4 && room.w > usual + 0.5);
  assert.ok(me.seen(true).landings[0].w < landings[0].w / 2, 'and less with reduced motion');
  me.live(3);
  assert.ok(Math.abs(me.seen().me.w - usual) < 0.01);
});

test('dancing on one spot gets a circle to dance in, and walking off gives it up', () => {
  const me = among();
  me.live(3);
  assert.equal(me.seen().round.x, 0);
  me.owner.deeds.note('emote', me.time, me.owner.at, me.owner.ahead, 1, 'dance');
  me.live(3);
  const { round, me: room, emoted } = me.seen();
  assert.ok(round.x > 0.9 && room.w > 2, `${room.w} m of floor`);
  assert.equal(emoted.x, 4);
  me.live(2.5, { ahead: 1 });
  assert.ok(me.seen().round.x < 0.1);
});

test('what a crowd knows is worked out from the trail and the clock, whoever asks and however often', () => {
  const me = among();
  me.live(1, { ahead: 1 });
  me.live(0.3, { jump: true, ahead: 1 });
  const first = me.seen();
  me.seen();
  assert.deepEqual(me.seen(), first);
  assert.deepEqual(
    regard(newRegard(), { time: me.time } as Cue, undefined, (at) => at),
    newRegard(),
  );
});
