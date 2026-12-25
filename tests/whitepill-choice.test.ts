import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { Body } from '../src/client/world/concert/body.js';
import { newOwner, type Owner } from '../src/client/world/concert/owner.js';
import { buildChoice, CLACK, OFFERED } from '../src/client/world/whitepill/night/choice.js';
import { height, T, TURNED } from '../src/client/world/whitepill/night/shot.js';

type Look = (time: number) => { yaw: number; pitch: number };
const FRAME = 1 / 60;
const level: Look = () => ({ yaw: 0.4, pitch: 0.1 });

/** Fires somebody up past the two of them, and calls `each` with every frame. */
function rides(look: Look, each: (time: number, owner: Owner, choice: ReturnType<typeof buildChoice>, pills: THREE.Object3D[]) => void, clicks: number[] = []) {
  const choice = buildChoice();
  const pills = choice.group.children.slice(0, 2);
  const owner = newOwner(new Body());
  const waiting = [...clicks];
  for (let time = T.kick - 0.5; time < T.drop + 2.5; time += FRAME) {
    const { yaw, pitch } = look(time);
    owner.at.set(3, height(Math.min(time, T.drop), false) - Math.max(0, time - T.drop) ** 2 * 10, -2);
    owner.eye.copy(owner.at).setY(owner.at.y + 1.4);
    Object.assign(owner, { yaw, pitch });
    owner.trail.note({ time, at: owner.at, yaw, pitch, size: 1, grounded: false, flying: true });
    if (time >= TURNED && !owner.deeds.last('turned')) owner.deeds.note('turned', time, owner.at, owner.ahead, yaw);
    if (time >= T.drop && !owner.deeds.last('opened')) owner.deeds.note('opened', time, owner.eye);
    const way = owner.deeds.last('turned')?.strength ?? yaw;
    if (time >= waiting[0]) {
      waiting.shift();
      choice.press(time, owner, way);
    }
    choice.update(time, owner, way, 1000);
    each(time, owner, choice, pills);
  }
  return owner;
}
const took = (owner: Owner) => owner.deeds.all('took').map(({ strength }) => strength);

test('a pill comes to each hand as it is sung, and the palms are on them', () => {
  rides(level, (time, owner, choice, pills) => {
    assert.ok(pills.every(({ position }) => position.toArray().every(Number.isFinite)));
    for (const [i, at] of OFFERED.entries()) if (time < at - 0.4 && choice.group.visible) assert.equal(pills[i].visible, false);
    if (time < OFFERED[1] + 0.3 || time > T.im - 0.2) return;
    const handle = choice.grip(time, owner, owner.yaw)!;
    const right = new THREE.Vector3(Math.cos(handle.yaw), 0, -Math.sin(handle.yaw));
    for (const [i, side] of [-1, 1].entries()) {
      const palm = handle.at.clone().addScaledVector(right, (side * handle.apart!) / 2);
      assert.ok(palm.distanceTo(owner.eye) < 0.72, `out of reach at ${time}`);
      assert.ok(palm.distanceTo(pills[i].position) < 0.3, `off it at ${time}`);
    }
  });
});

test('they go from the hands to one white pill without a jump, for somebody who looks about', () => {
  const last = [new THREE.Vector3(), new THREE.Vector3()];
  const from = new THREE.Vector3();
  rides(
    (time) => ({ yaw: Math.sin(time * 1.3), pitch: 0.5 * Math.sin(time * 1.7) }),
    (time, owner, choice, pills) => {
      if (time > OFFERED[1] + 0.3 && time < T.drop - FRAME)
        for (const [i, { position }] of pills.entries()) {
          const moved = position.clone().sub(owner.eye).distanceTo(last[i]);
          assert.ok(moved < 1.3, `${moved} at ${time}`);
        }
      for (const [i, { position }] of pills.entries()) last[i].copy(position).sub(owner.eye);
      from.copy(pills[0].position);
      if (time > CLACK && time < T.drop) assert.ok(from.distanceTo(pills[1].position) < 1e-6);
      if (time > T.drop + 0.4 && choice.group.visible) assert.ok(from.distanceTo(pills[1].position) > 2);
    },
  );
});

test('a click takes the one they look at, the next one the other, and nobody has to', () => {
  const quick = OFFERED[0] + 0.2;
  const late = OFFERED[1] + 0.3;
  assert.deepEqual(took(rides(level, () => {}, [quick, late, late + 0.2])), [-1, 1]);
  const turning =
    (way: number): Look =>
    (time) => ({ yaw: way * Math.max(0, time - OFFERED[1]), pitch: 0 });
  assert.deepEqual(took(rides(turning(1), () => {}, [late])), [-1]);
  assert.deepEqual(took(rides(turning(-1), () => {}, [late])), [1]);
  assert.deepEqual(took(rides(level, () => {}, [CLACK + 0.1])), []);
});

test('the prompt is up long enough to be read, and goes once both are taken', () => {
  let shown = 0;
  rides(level, (time, owner, choice) => void (shown += choice.prompt(time, owner) ? FRAME : 0));
  assert.ok(shown > 1.2, `${shown} s`);
  rides(
    level,
    (time, owner, choice) => {
      if (took(owner).length === 2) assert.equal(choice.prompt(time, owner), null);
    },
    [OFFERED[0] + 0.2, OFFERED[1] + 0.2],
  );
});
