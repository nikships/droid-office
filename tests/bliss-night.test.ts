import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { BED, blanket, BOX, boxAt, carries, CAUGHT, caught, comesOn, darkness, DESKS, DOOR, door, drawn, draws, packs, SET_DOWN, switches, swept, T, takes } from '../src/client/world/bliss/night/way.js';
import { Body } from '../src/client/world/concert/body.js';
import { newOwner, watch } from '../src/client/world/concert/owner.js';

function somebody(x: number, z: number, yaw = 0) {
  const body = new Body();
  body.place(new THREE.Vector3(x, 0, z), yaw);
  const owner = newOwner(body);
  watch(owner, body);
  return owner;
}
const stands = (owner: ReturnType<typeof somebody>, from: number, until: number, yaw = owner.yaw) => {
  for (let time = from; time <= until; time += 1 / 30) owner.trail.note({ time, at: owner.at, yaw, size: 1, grounded: true });
};

test('the machine’s warm air takes the pinball’s speed off the owner without ever adding any', () => {
  const at = new THREE.Vector3();
  const before = new THREE.Vector3();
  let last = 53 * Math.SQRT2;
  for (let time = T.in; time < T.in + CAUGHT; time += 1 / 120) {
    const speed = caught(time + 1 / 120, at).distanceTo(caught(time, before)) * 120;
    assert.ok(speed < last, `${speed} m/s at ${time}`);
    last = speed;
  }
  assert.ok(caught(T.in + CAUGHT, at).distanceTo(SET_DOWN) < 0.5);
});

test('the blanket goes up in the hands of whoever comes to the bed, and without them if nobody does', () => {
  const near = somebody(BED.x, BED.z + 1.5);
  const away = somebody(0, 10);
  assert.equal(takes(T.sleeps, near), true);
  assert.equal(takes(T.sleeps, away), false);
  near.deeds.note('hem', T.sleeps, BED);
  assert.equal(takes(T.sleeps + 0.1, near), false);
  assert.deepEqual([blanket(T.sleeps, near).from, blanket(T.sleeps, near).shared], [T.sleeps, true]);
  const alone = blanket(T.lift, away);
  assert.deepEqual([alone.shared, alone.k], [false, 1]);
});

test('whoever has come near the bed is taken the last steps, no faster than a run, and has the blanket at the end of them', () => {
  const still = somebody(SET_DOWN.x, SET_DOWN.z);
  assert.equal(draws(T.sleeps, still), false, 'nobody is moved who stays where they are');
  assert.equal(draws(T.sleeps, still, true), true, 'unless they ask');
  const leaves = somebody(0, 7);
  leaves.velocity.set(0, 0, 3);
  assert.equal(draws(T.sleeps, leaves), false, 'nor anybody on their way out');
  const comes = somebody(-0.5, 7.5);
  comes.velocity.set(-0.8, 0, -3);
  assert.equal(draws(T.macrohard, comes), false, 'the headliner has not looked round yet');
  assert.equal(draws(T.sleeps, comes), true);
  comes.deeds.note('drawn', T.sleeps, comes.at);
  const was = comes.at.clone();
  const now = new THREE.Vector3();
  let time = T.sleeps;
  for (; !takes(time, comes); time += 1 / 120) {
    assert.ok(time < T.lift - 0.4, 'they get there while there is still time to pull it');
    drawn(time, comes, now);
    assert.ok(now.distanceTo(was) * 120 < 7.5, `${(now.distanceTo(was) * 120).toFixed(1)} m/s`);
    was.copy(now);
  }
  assert.ok(Math.hypot(was.x - BED.x, was.z - BED.z) < 1);
  comes.deeds.note('hem', time, BED);
  assert.equal(drawn(time, comes, now), null);
});

test('the box is picked up once, stays in front of them wherever they turn, and falls when the floor goes', () => {
  const at = new THREE.Vector3();
  const owner = somebody(BOX.x, BOX.z + 1.2);
  assert.equal(packs(T.lift, owner), false);
  assert.equal(packs(T.you, owner), true);
  boxAt(T.you, owner, at);
  assert.ok(at.distanceTo(BOX) < 1e-9);
  owner.deeds.note('box', T.you, BOX);
  assert.equal(packs(T.you + 0.1, owner), false);
  for (const yaw of [0, 2, -2.8]) {
    owner.yaw = yaw;
    boxAt(T.you + 1, owner, at);
    const ahead = at.clone().sub(owner.eye);
    assert.ok(carries(T.you + 1, owner) && ahead.length() < 0.72, `${ahead.length().toFixed(2)} m from the eyes, past which hands let go`);
    assert.ok(
      ahead
        .setY(0)
        .normalize()
        .dot(new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw))) > 0.999,
    );
  }
  stands(owner, T.you, T.mirror + 1);
  assert.equal(carries(T.mirror, owner), false);
  boxAt(T.mirror + 0.5, owner, at);
  assert.ok(at.y < -1);
});

test('a lamp goes out as the owner passes, or where they click, and every other one before the floor turns black', () => {
  const [desk] = DESKS;
  const owner = somebody(desk.lamp.x + 1.2, desk.lamp.z);
  const lit = comesOn(desk.row) + 0.5;
  const beside = switches(lit, owner);
  assert.ok(beside.includes(0));
  for (const i of beside) owner.deeds.note('lamp', lit, DESKS[i].lamp, undefined, 1, String(i));
  assert.equal(darkness(owner)[0], lit);
  assert.deepEqual(switches(lit + 0.1, owner), []);

  const aims = somebody(0, 3);
  const target = DESKS.findIndex(({ row, at }) => row === 1 && at.x > 0);
  aims.ahead.subVectors(DESKS[target].lamp, aims.eye).normalize();
  assert.deepEqual(switches(T.you, aims, true), [target]);

  for (const [i, time] of darkness(somebody(0, 10)).entries()) assert.ok(time > comesOn(DESKS[i].row) + 0.5 && time <= T.mirror - 0.3, `lamp ${i}`);
});

test('the door opens where the owner was looking on “Yours”, and “Go.” takes them towards it', () => {
  const owner = somebody(3, -20, 1.1);
  stands(owner, T.mirror, T.yours + 0.05);
  stands(owner, T.yours + 0.1, T.go, -2);
  const at = new THREE.Vector3();
  assert.equal(door(owner, T.go, at), 1.1);
  assert.ok(Math.abs(at.distanceTo(owner.at) - DOOR.away) < 1e-6);
  const gone = swept(T.end, owner, new THREE.Vector3()).sub(owner.at).setY(0).normalize();
  assert.ok(gone.dot(at.sub(owner.at).normalize()) > 0.999);
});
