import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import type { Grip } from '../src/client/world/concert/act.js';
import { RELEASE } from '../src/client/world/concert/thrown.js';
import { bend, FOREARM, HandGrips, type HandsOn, UPPER_ARM } from '../src/client/world/hand-grips.js';
import { noOffset } from '../src/client/world/hand-life.js';

const DT = 1 / 60;
const GRIPS: readonly Grip[] = ['free', 'fly', 'fall', 'hang', 'hold', 'steer', 'push'];
const X = new THREE.Vector3(1, 0, 0);
const Y = new THREE.Vector3(0, 1, 0);

/** The lens is the hands' own, so a hand drawn on a thing is where the thing is. */
const calm = (over: Partial<HandsOn> = {}): HandsOn => ({ grip: 'free', handle: null, did: null, speed: new THREE.Vector3(), light: new THREE.Vector3(0, 1, 0), pitch: 0, meets: Infinity, cues: [], kick: 0, lens: 55, ...over });

/** Both hands from the office's own resting pose, a frame at a time. */
function rig() {
  const grips = new HandGrips();
  const pair = ([1, -1] as const).map((side) => ({ side, group: new THREE.Group(), offset: noOffset() }));
  let t = 0;
  return {
    grips,
    right: pair[0],
    left: pair[1],
    frame(on: HandsOn | null, still = false) {
      t += DT;
      for (const hand of pair) {
        Object.assign(hand.offset, noOffset());
        hand.group.position.set(hand.side * 0.25, -0.185, -0.44);
        hand.group.rotation.set(0.2, hand.side * 0.22, hand.side * -0.25);
      }
      grips.update(DT, t, on, still, 0, false, { right: pair[0].offset, left: pair[1].offset });
      for (const { side, group } of pair) grips.apply(side, group, 0);
    },
    settle(on: HandsOn | null, seconds = 1.5) {
      for (let i = 0; i < seconds / DT; i++) this.frame(on);
    },
  };
}

test('hands go from any grip to any other without a jump in between', () => {
  for (const from of GRIPS)
    for (const to of GRIPS) {
      const hands = rig();
      hands.settle(calm({ grip: from }));
      const [at, turn] = [new THREE.Vector3(), new THREE.Quaternion()];
      for (let i = 0; i < 60; i++) {
        at.copy(hands.right.group.position);
        turn.copy(hands.right.group.quaternion);
        hands.frame(calm({ grip: to }));
        const [moved, turned] = [at.distanceTo(hands.right.group.position), turn.angleTo(hands.right.group.quaternion)];
        assert.ok(moved < 0.06, `${from} to ${to} moved ${moved.toFixed(3)} m in frame ${i}`);
        assert.ok(turned < 0.3, `${from} to ${to} turned ${turned.toFixed(2)} in frame ${i}`);
      }
    }
});

test('hands stay on the thing they hold wherever the owner looks, and let go of it out of reach', () => {
  const rail = new THREE.Vector3(0, -0.35, -0.45);
  const held = (yaw: number, pitch: number, at = rail) => calm({ grip: 'hold', pitch, handle: { at: at.clone().applyAxisAngle(Y, -yaw), yaw: -yaw, roll: 0, apart: 0.5 } });
  /** Where a hand is in the place, not in the picture. */
  const spot = (hand: { group: THREE.Group }, yaw: number, pitch: number) => hand.group.position.clone().applyAxisAngle(X, pitch).applyAxisAngle(Y, yaw);

  const hands = rig();
  hands.settle(held(0, 0));
  const [right, left] = [spot(hands.right, 0, 0), spot(hands.left, 0, 0)];
  assert.ok(Math.abs(right.distanceTo(left) - 0.5) < 0.03, 'the hands are as far apart as the thing asks');
  assert.ok(right.clone().add(left).multiplyScalar(0.5).distanceTo(rail) < 0.08, 'and either side of it');
  for (const [yaw, pitch] of [
    [0.6, 0],
    [-1.4, 0.5],
    [0.2, -1.2],
  ]) {
    hands.settle(held(yaw, pitch), 0.2);
    assert.ok(spot(hands.right, yaw, pitch).distanceTo(right) < 0.01, `looking ${yaw}, ${pitch}`);
    assert.ok(spot(hands.left, yaw, pitch).distanceTo(left) < 0.01, `looking ${yaw}, ${pitch}`);
  }

  const resting = rig();
  resting.settle(calm());
  hands.settle(held(0, 0, new THREE.Vector3(0, -0.35, -1.6)));
  assert.ok(hands.right.group.position.distanceTo(resting.right.group.position) < 0.01, 'nobody has arms that long');
});

test('one hand reaches for a thing alone, and the other joins it or stays out of it without a jump', () => {
  const at = new THREE.Vector3(0.1, -0.1, -0.5);
  const on = (hand?: 'left' | 'right') => calm({ grip: 'push', handle: { at, yaw: 0, roll: 0, apart: 0.36, only: hand ? (hand === 'right' ? 1 : -1) : 0 } });
  const resting = rig();
  resting.settle(calm());
  const hands = rig();
  hands.settle(calm());
  let strayed = 0;
  for (let i = 0; i < 90; i++) {
    hands.frame(on('right'));
    strayed = Math.max(strayed, hands.left.group.position.distanceTo(resting.left.group.position));
  }
  assert.ok(hands.right.group.position.distanceTo(at) < 0.07, 'the palm is on the thing itself');
  assert.ok(strayed < 0.03, `the other hand went ${strayed.toFixed(3)} m`);

  const was = new THREE.Vector3();
  for (let i = 0; i < 60; i++) {
    was.copy(hands.left.group.position);
    hands.frame(on());
    const moved = hands.left.group.position.distanceTo(was);
    assert.ok(moved < 0.08, `joining moved ${moved.toFixed(3)} m in frame ${i}`);
  }
  assert.ok(Math.abs(hands.right.group.position.x - hands.left.group.position.x - 0.36) < 0.03, 'then both are on it');
});

test('each hand goes round its own rope, and stays there however hard the swing pulls', () => {
  const ropes = new THREE.Vector3(0, -0.2, -0.42);
  const on = (speed: number) => calm({ grip: 'hold', speed: new THREE.Vector3(speed, 0, 0), handle: { at: ropes, yaw: 0, roll: 0, apart: 0.74, upright: true } });
  const hands = rig();
  hands.settle(on(0));
  for (const { side, group } of [hands.right, hands.left]) {
    assert.ok(Math.abs(group.position.x - side * 0.37) < 0.06, `${group.position.x.toFixed(2)} across`);
    assert.ok(Math.abs(X.clone().applyQuaternion(group.quaternion).y) > 0.85, 'the fist closes round something upright');
  }
  const was = hands.right.group.position.clone();
  for (let speed = 0; speed < 80; speed += 1.4) {
    hands.frame(on(speed));
    assert.ok(hands.right.group.position.distanceTo(was) < 0.01, `at ${speed.toFixed(0)} m/s`);
  }
});

test('hands nobody needs rest low, and come up for the song, a jump or something to press', () => {
  const height = (over: Partial<HandsOn>, still = false) => {
    const hands = rig();
    for (let i = 0; i < 120; i++) hands.frame(calm(over), still);
    return hands.right.group.position.y;
  };
  const rest = height({});
  assert.ok(rest < -0.2, `resting at ${rest.toFixed(2)}`);
  const reasons = { song: { kick: 1 }, jump: { meets: 0.6 }, press: { ready: true } };
  for (const [name, reason] of Object.entries(reasons)) assert.ok(height(reason) > rest + 0.05, `${name}: ${height(reason).toFixed(2)}`);
  assert.ok(Math.abs(height({ kick: 1, meets: 0.6 }, true) - rest) < 0.01, 'reduced motion leaves them down');
});

test('an arm has one elbow, on the side it was told, and only stretches when it has to', () => {
  const shoulder = new THREE.Vector3(0.21, -0.3, 0.08);
  const out = new THREE.Vector3(1, 0, 0);
  const elbow = new THREE.Vector3();
  for (const wrist of [new THREE.Vector3(0.2, -0.2, -0.4), new THREE.Vector3(0.27, 0.1, -0.1), new THREE.Vector3(0.24, -0.25, 0.02)]) {
    bend(wrist, shoulder, out, elbow);
    assert.ok(Math.abs(elbow.distanceTo(wrist) - FOREARM) < 0.01, `forearm ${elbow.distanceTo(wrist).toFixed(3)}`);
    assert.ok(Math.abs(elbow.distanceTo(shoulder) - UPPER_ARM) < 0.02, `upper arm ${elbow.distanceTo(shoulder).toFixed(3)}`);
    assert.ok(elbow.x > Math.min(wrist.x, shoulder.x), 'the elbow points out');
  }
  const far = new THREE.Vector3(0.3, 0.5, -0.7);
  bend(far, shoulder, out, elbow);
  assert.ok(elbow.distanceTo(far) + elbow.distanceTo(shoulder) < 1.1 * far.distanceTo(shoulder), 'a long reach is nearly straight');
});

test('a throw leaves the hand that throws it, on its way forward, and the hand comes home', () => {
  for (const grip of ['free', 'fly', 'hold'] as const) {
    const hands = rig();
    hands.settle(calm({ grip }));
    let [behind, ahead] = [0, 0];
    for (let i = 0; i < 60; i++) {
      hands.frame(calm({ grip, did: i === 0 ? { kind: 'throw', side: -1 } : null }));
      const time = (i + 1) * DT;
      const { z } = hands.left.offset;
      assert.equal(hands.right.offset.z, 0, 'the other hand has nothing to do with it');
      if (time < RELEASE) behind = Math.max(behind, z);
      if (time >= RELEASE && time < RELEASE + 0.06) ahead = Math.min(ahead, z);
    }
    assert.ok(behind > 0.05 && ahead < -0.1, `${grip}: wound up ${behind.toFixed(2)}, let go at ${ahead.toFixed(2)}`);
    assert.equal(hands.left.offset.z, 0);
  }
});

test('arms come up before a hard landing and take it, and a hop or reduced motion leaves them alone', () => {
  const drop = (speed: number, still = false) => {
    const hands = rig();
    const falling = (meets: number) => calm({ grip: 'fall', speed: new THREE.Vector3(0, -speed, 0), meets });
    for (let i = 0; i < 60; i++) hands.frame(falling(1), still);
    const open = hands.right.group.position.clone();
    for (let left = 0.3; left > 0; left -= DT) hands.frame(falling(left), still);
    const before = hands.right.group.position.distanceTo(open);
    hands.frame(calm({ cues: [{ kind: 'land', strength: speed }] }), still);
    let low = Infinity;
    for (let i = 0; i < 20; i++) {
      hands.frame(calm(), still);
      low = Math.min(low, hands.grips.jolt.y);
    }
    return { before, low };
  };
  const [hop, hard, gentle] = [drop(6), drop(20), drop(20, true)];
  assert.ok(hard.before > 0.06, `ready ${hard.before}`);
  assert.ok(hop.before < 0.03, `a hop ${hop.before}`);
  assert.ok(hard.low < hop.low && hop.low < 0, 'the harder it is, the further they are thrown down');
  assert.ok(gentle.before < 0.03 && gentle.low === 0, 'reduced motion');
});

test('an office with no show in it keeps the hands it had', () => {
  const hands = rig();
  hands.settle(calm({ grip: 'fly' }));
  hands.settle(null, 2);
  assert.equal(hands.grips.active, false);
  assert.ok(hands.right.group.position.distanceTo(new THREE.Vector3(0.25, -0.185, -0.44)) < 0.002);
});
