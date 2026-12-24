import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { heightAt } from '../src/client/world/bliss/hill/shape.js';
import { poseAt } from '../src/client/world/bliss/performer/moves.js';
import { facing, pace, runningAt, STOP } from '../src/client/world/bliss/render/pace.js';
import { timeOfBeat } from '../src/client/world/bliss/score.js';

const at = new THREE.Vector3();
const turn = new THREE.Euler();
const [a, b] = [new THREE.Vector3(), new THREE.Vector3()];

function feet(beat: number) {
  const steps = pace(beat, at);
  facing(beat, turn, a, b);
  const pose = poseAt(timeOfBeat(steps), { move: 'run', was: 'walk', blend: runningAt(beat), energy: 1, soft: false });
  return [pose.legR, pose.legL].map(({ ball }, i) => {
    const world = new THREE.Vector3(...ball).applyEuler(turn).add(at);
    return { cycle: (steps + i * 0.5) % 1, world };
  });
}

test('the BLISS render run keeps its boots planted while it speeds up the hill', () => {
  const landed: (THREE.Vector3 | null)[] = [null, null];
  let steps = 0;
  for (let beat = 7; beat < STOP; beat += 0.02) {
    feet(beat).forEach(({ cycle, world }, i) => {
      if (cycle >= 0.21) {
        landed[i] = null;
        return;
      }
      if (!landed[i]) steps++;
      landed[i] ??= world;
      const slid = Math.hypot(world.x - landed[i].x, world.z - landed[i].z);
      assert.ok(slid < 0.05, `foot ${i} slides ${slid.toFixed(3)} m at beat ${beat.toFixed(2)}`);
      const off = world.y - heightAt(world.x, world.z);
      assert.ok(Math.abs(off) < 0.06, `foot ${i} is ${off.toFixed(3)} m off the ground at beat ${beat.toFixed(2)}`);
    });
  }
  assert.ok(steps > 40, `only ${steps} steps`);
});

test('the BLISS render run only ever speeds up, and stops at the brow', () => {
  let last = 0;
  for (let beat = -2; beat < STOP - 0.5; beat += 0.25) {
    pace(beat, a);
    pace(beat + 0.25, b);
    const ground = a.distanceTo(b);
    assert.ok(ground > last - 0.02, `he slows down at beat ${beat}`);
    last = ground;
  }
  pace(STOP, a);
  pace(STOP + 2, b);
  assert.ok(a.distanceTo(b) < 1e-3);
});
