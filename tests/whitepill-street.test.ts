import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { Body } from '../src/client/world/concert/body';
import { newOwner, type Owner } from '../src/client/world/concert/owner';
import { AT } from '../src/client/world/whitepill/clockout/times';
import { FENCE, furnish, goalFor, LEVEL, Rubble, sites, STOPS, survey } from '../src/client/world/whitepill/street/plan';
import { read, rubble, sideline, TIERS } from '../src/client/world/whitepill/street/shape';
import { ON } from '../src/client/world/whitepill/street/times';

const END = STOPS.at(-1)!.word;
const { sin, cos, hypot, abs } = Math;

test('a clock number can roll past the old sideline without pinching the owner there', () => {
  assert.equal(sideline(AT.nine), FENCE.x);
  for (const [time, x] of [
    [68.917, -31.575],
    [68.933, -31.905],
    [68.95, -32.235],
  ]) {
    const side = sideline(time);
    assert.ok(side >= abs(x) + 1.7 + 0.32);
    assert.ok(side < LEVEL);
  }
});

/** Somebody who sets off from here at this pace, turns as they go, and is held at the fence as the street holds them. */
function walk(from: { x: number; z: number; yaw: number }, pace: number, turning: number, each: (owner: Owner, time: number) => void) {
  const owner = newOwner(new Body(false));
  owner.at.set(from.x, 0, from.z);
  owner.yaw = from.yaw;
  const dt = 0.1;
  for (let time = STOPS[0].call; time < END; time += dt) {
    owner.yaw += turning * dt;
    owner.ahead.set(-sin(owner.yaw), 0, -cos(owner.yaw));
    owner.velocity.copy(owner.ahead).multiplyScalar(pace);
    owner.at.addScaledVector(owner.velocity, dt);
    owner.at.x = THREE.MathUtils.clamp(owner.at.x, -FENCE.x, FENCE.x);
    owner.at.z = Math.min(FENCE.shore, owner.at.z);
    owner.eye.copy(owner.at).setY(1.4);
    survey(owner, time);
    each(owner, time);
  }
  return owner;
}
const walkers = [-FENCE.x, -12, 0, 20, FENCE.x].flatMap((x) =>
  [0, 1, 2, 3, 4, 5].flatMap((turn) =>
    [
      [0, 0],
      [4.6, 0],
      [7.5, 0.25],
      [7.5, -0.6],
    ].map(([pace, turning]) => ({ from: { x, z: 0, yaw: (turn * Math.PI) / 3 }, pace, turning })),
  ),
);

test('every monument goes up on level ground, never on top of the owner, and in front of their eyes wherever there is room', () => {
  let seen = 0;
  let all = 0;
  for (const { from, pace, turning } of walkers) {
    let last = 0;
    walk(from, pace, turning, (owner, time) => {
      const found = sites(owner, time);
      if (found.length === last) return;
      last = found.length;
      const site = found.at(-1)!;
      const where = `${site.name} for somebody at ${owner.at.x.toFixed()}, ${owner.at.z.toFixed()} going ${pace}`;
      assert.ok(abs(site.x) < LEVEL, `${where} is up the side of the valley`);
      const [dx, dz] = [site.x - owner.at.x, site.z - owner.at.z];
      const away = hypot(dx, dz);
      // The clock is chosen by where its owner stands, and is thirty-four metres off by itself.
      if (site.name === 'clock') return;
      // The first domino is put down for their hand.
      assert.ok(away > (site.name === 'dominoes' ? 1 : 2.5) && away < 60, `${where} is ${away.toFixed(1)} m away`);
      const ahead = (dx * owner.ahead.x + dz * owner.ahead.z) / away > cos(Math.PI / 3);
      all++;
      if (ahead) seen++;
      const room = abs(owner.at.x) < 20 && owner.at.z + owner.ahead.z * 40 < 20;
      assert.ok(ahead || !room, `${where} is out of their sight`);
    });
  }
  // The rest are up against the side of the valley, or looking out over the lake.
  assert.ok(seen / all > 0.85, `only ${seen} of ${all} are in front of them`);
});

test('no lamp or stall stands on the match while it is played', () => {
  for (const { from, pace, turning } of walkers) {
    const owner = walk(from, pace, turning, () => {});
    const found = sites(owner, END);
    const net = goalFor(found.find((site) => site.name === 'cup')!);
    const { lamps, stalls } = furnish(found);
    for (const { x, z, since, folds } of [...lamps, ...stalls]) {
      assert.ok([x, z, since].every(Number.isFinite));
      if (since > ON.math || folds < ON.math) continue;
      const [dx, dz] = [x - net.x, z - net.z];
      const [across, out] = [dx * cos(net.yaw) - dz * sin(net.yaw), dx * sin(net.yaw) + dz * cos(net.yaw)];
      assert.ok(abs(across) > TIERS.from || out < 0 || out > TIERS.near, `something stands on the pitch at ${across.toFixed(1)}, ${out.toFixed(1)}`);
    }
  }
});

test('whatever can be stood on is somewhere, and grows out of the ground rather than appearing under anybody', () => {
  const out = new Rubble();
  for (const { from, pace, turning } of walkers.filter((_, i) => i % 5 === 0)) {
    let before = 0;
    walk(from, pace, turning, (owner, time) => {
      out.clear();
      rubble(read(owner, time), time, out);
      for (const solid of out.solids) assert.ok([solid.x, solid.z, solid.top, solid.yaw ?? 0, ...(solid.half ?? [solid.radius])].every(Number.isFinite), `${JSON.stringify(solid)} at ${time.toFixed(2)}`);
      const under = Math.max(0, ...out.solids.filter((solid) => !solid.bottom && solid.radius && hypot(solid.x - owner.at.x, solid.z - owner.at.z) < solid.radius).map((solid) => solid.top));
      assert.ok(pace > 0 || under - before < 3, `${under.toFixed(1)} m came up under somebody standing still at ${time.toFixed(2)}`);
      before = under;
    });
  }
});

test('the 0 that has crept up on somebody is out of their way before the balloons take them up, and otherwise stays to see them off', () => {
  for (const [from, sinks] of [
    [[1.5, -2.5], true],
    [[0, 3], true],
    [[0, 14], false],
    [[-9, -9], false],
  ] as const) {
    const owner = walk({ x: 0, z: 0, yaw: 0 }, 0, 0, () => {});
    for (let time = END; time <= AT.tonight + 0.1; time += 0.05) owner.trail.note({ time, at: owner.at, yaw: 0, size: 1, grounded: true });
    owner.deeds.note('hop', AT.office - 0.5, new THREE.Vector3(owner.at.x + from[0], 0, owner.at.z + from[1]), owner.ahead);
    assert.equal(read(owner, AT.tonight - 0.5).sunk, 0);
    assert.equal(read(owner, AT.tonight).sunk > 0.45, sinks, `${from}`);
  }
});
