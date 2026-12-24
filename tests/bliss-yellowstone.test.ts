import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { arrived, comesOut, coming, DOOR, frame, hears, held, invited, meets, reach, SEAT, seated, settled, sits, sitting, slack, SPRING, T, wet } from '../src/client/world/bliss/yellow/way.js';
import { Deeds, type Owner, Trail } from '../src/client/world/concert/owner.js';

const EYES = 1.4;

function somebody(x: number, z: number) {
  const at = new THREE.Vector3(x, 0, z);
  const eye = new THREE.Vector3(x, EYES, z);
  const owner = { at, eye, ahead: new THREE.Vector3(0, 0, -1), yaw: 0, pitch: 0, size: 1, velocity: new THREE.Vector3(), deeds: new Deeds(), trail: new Trail() };
  return {
    owner: owner as unknown as Owner,
    put(to: THREE.Vector3, time: number) {
      at.copy(to);
      eye.copy(to).y += EYES;
      owner.trail.note({ time, at, yaw: 0, size: 1, grounded: true });
    },
  };
}
/** Someone who has been heard, and sat down where they stood. */
function sat(time = T.in + 3) {
  const who = somebody(SEAT.x + 0.3, SEAT.z + 0.6);
  who.owner.deeds.note('heard', time - 2, who.owner.at);
  who.owner.deeds.note('sit', time, who.owner.at);
  return who;
}
const spot = new THREE.Vector3();

test('the picture has arrived exactly on its name, and never goes back', () => {
  assert.ok(arrived(T.in) < 0.1);
  let before = 0;
  for (let time = T.in - 1; time < T.name; time += 1 / 120) {
    const now = arrived(time);
    assert.ok(now >= before && now <= 1, `${now} after ${before} at ${time.toFixed(2)}`);
    before = now;
  }
  assert.ok(before > 0.9 && arrived(T.name) === 1);
});

test('everyone is brought to the cushion and sat down on it, and nobody who is leaving', () => {
  const { owner, put } = somebody(DOOR.x, DOOR.z);
  assert.equal(hears(T.in + 0.5, owner), false, 'they cannot see it yet');
  assert.equal(hears(T.in + 1.2, owner), true);
  owner.deeds.note('heard', T.in + 1.2, owner.at);
  assert.equal(hears(T.in + 1.3, owner), false, 'once is enough');
  assert.equal(sits(T.in + 1.5, owner), false, 'it is still shuffling over');
  assert.equal(sits(T.in + 2.5, owner), false, 'they get to come by themselves');
  assert.equal(sits(T.in + 2.5, owner, true), true, 'or to ask');
  assert.equal(sits(T.in + 4, owner), true, 'and are fetched if they never do');
  put(new THREE.Vector3(SEAT.x, 0, SEAT.z + 2.8), T.in + 2.5);
  assert.equal(sits(T.in + 2.5, owner), true);
  owner.velocity.set(0, 0, 2);
  assert.equal(sits(T.in + 2.5, owner), false);
});

test('whoever is fetched from the door walks, and is down before the picture is there', () => {
  const { owner } = somebody(DOOR.x, DOOR.z);
  const from = T.in + 4;
  owner.deeds.note('sit', from, owner.at);
  const was = seated(from, owner, new THREE.Vector3());
  let time = from;
  for (; !settled(time, owner); time += 1 / 60) {
    seated(time, owner, spot);
    assert.ok(spot.distanceTo(was) * 60 < 3.2, `${(spot.distanceTo(was) * 60).toFixed(1)} m/s`);
    was.copy(spot);
  }
  assert.ok(was.distanceTo(SEAT) < 1e-3);
  assert.ok(time < T.name + 0.5, `${time.toFixed(2)}`);
});

test('a hand goes in by itself on the word, once, and is out again before the picture comes for them', () => {
  const { owner, put } = sat();
  put(seated(T.you, owner, new THREE.Vector3()), T.you);
  assert.equal(invited(T.touch, owner), false);
  assert.equal(invited(T.can, owner), true);
  owner.deeds.note('reach', T.can - 0.3, spot);
  assert.equal(invited(T.can, owner), false);
  assert.equal(comesOut(T.can + 0.3, owner), false);
  assert.equal(comesOut(T.can + 0.6, owner), true);
  owner.deeds.note('back', T.can + 0.5, spot);
  assert.ok(reach(T.comes, owner) < 0.15 && wet(T.comes, owner) > 0.5, 'out, and still steaming');
  assert.ok(held(owner, spot).distanceTo(owner.eye) < 0.72, 'near enough for the hand to stay up');
  assert.equal(invited(T.comes, owner), false);
});

test('whoever gets up is not sat down again until they have been away', () => {
  const { owner, put } = sat();
  const rose = T.in + 6;
  owner.deeds.note('rise', rose, owner.at);
  assert.equal(sitting(rose + 0.1, owner), 'up');
  assert.equal(sitting(rose + 1, owner), 'no');
  put(new THREE.Vector3(SEAT.x, 0, SEAT.z + 0.5), rose + 1);
  assert.equal(sits(rose + 1, owner), false);
  put(new THREE.Vector3(SEAT.x, 0, SEAT.z + 2), rose + 2);
  put(new THREE.Vector3(SEAT.x, 0, SEAT.z + 0.5), rose + 3);
  assert.equal(sits(rose + 3, owner), true);
});

test('sitting down, leaning in and getting up are one smooth way, faster than nobody', () => {
  const { owner } = sat();
  const from = T.in + 3;
  const was = seated(from, owner, new THREE.Vector3());
  assert.ok(was.distanceTo(owner.at) < 1e-6);
  const [into, up] = [from + 5, from + 7];
  for (let time = from; time < up + 0.5; time += 1 / 60) {
    if (time >= into && !owner.deeds.last('reach')) owner.deeds.note('reach', time, SEAT);
    if (time >= up && !owner.deeds.last('rise')) {
      owner.deeds.note('back', time, SEAT);
      owner.deeds.note('rise', time, was);
    }
    const now = seated(time, owner, spot);
    const speed = now.distanceTo(was) * 60;
    assert.ok(speed < 3.2, `${speed.toFixed(1)} m/s at ${(time - from).toFixed(2)}`);
    was.copy(now);
  }
  assert.ok(Math.abs(was.y) < 1e-3, 'back on their feet');
});

test('from the cushion a hand gets into the picture, wherever about it they look', () => {
  const { owner, put } = sat();
  const time = T.can + 0.3;
  put(seated(time, owner, new THREE.Vector3()), time);
  assert.ok(settled(time, owner));
  for (const [x, y] of [
    [0, 0],
    [-0.5, 0.2],
    [0.4, 0.4],
    [0.2, -0.5],
  ]) {
    owner.ahead.set(x, y, -1).normalize();
    assert.ok(meets(owner, SPRING.z, slack(time, owner), spot), `looking ${x}, ${y}`);
  }
  owner.deeds.note('reach', time, spot);
  put(seated(time + 0.8, owner, new THREE.Vector3()), time + 0.8);
  assert.equal(reach(time + 0.8, owner), 1);
  assert.ok(meets(owner, SPRING.z, 0, spot));
  assert.ok(spot.distanceTo(owner.eye) < 0.72, `${spot.distanceTo(owner.eye).toFixed(2)} m from the eyes, past which hands let go`);
});

test('the picture comes over whoever is there before the next place begins, and stays put for reduced motion', () => {
  const pane = { wide: 0, high: 0, y: 0, z: 0 };
  for (const eye of [0.3, 0.7, 7.4]) {
    assert.equal(frame(T.comes, eye, false, pane).z, SPRING.z);
    assert.ok(frame(T.end - 0.15, eye, false, pane).z > eye + 1, `over somebody at ${eye}`);
    assert.equal(frame(T.end, eye, true, pane).z, SPRING.z);
  }
  assert.equal(coming(T.end, true), 0);
});
