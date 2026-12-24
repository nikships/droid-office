import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { stride } from '../src/client/world/bliss/panes/stride';
import { WORKER_PIVOTS as AT } from '../src/client/world/character/worker-model';

const STEP = 0.6;
const turn = ([x, y, z]: readonly [number, number, number]) => new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(x, y, z));

/** Where the pose carries one ankle, with the ground he has covered added on. */
function ankle(steps: number, side: 'L' | 'R', slope: number) {
  const pose = stride(steps, STEP, slope);
  const at = new THREE.Vector3(0, AT.footL.y - AT.shinL.y, 0).applyMatrix4(turn(pose[`shin${side}`]!));
  at.y += AT.shinL.y - AT.thighL.y;
  at.applyMatrix4(turn(pose[`thigh${side}`]!)).applyMatrix4(turn(pose.body!));
  return { along: at.z + steps * STEP, above: at.y + AT.thighL.y + pose.lift! - AT.footL.y - slope * at.z };
}

test('a running droid never slides a foot that is on the ground', () => {
  for (const slope of [0, -0.3]) {
    for (const side of ['L', 'R'] as const) {
      let landed = 0;
      let before = ankle(0, side, slope);
      for (let steps = 0.02; steps < 4; steps += 0.02) {
        const now = ankle(steps, side, slope);
        assert.ok(now.above > -0.005, `${side} foot is ${now.above} under the ground at step ${steps}`);
        if (now.above < 1e-4 && before.above < 1e-4) {
          landed++;
          assert.ok(Math.abs(now.along - before.along) < 1e-4, `${side} foot slid at step ${steps}`);
        }
        before = now;
      }
      assert.ok(landed > 50, `${side} foot was only down for ${landed} of 200 moments`);
    }
  }
});
