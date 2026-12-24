import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { loadModelsFromDisk } from './helpers/models.js';

loadModelsFromDisk();
const { KEYS } = await import('../src/client/world/bliss/acts/saver.js');
const { buildPerformer } = await import('../src/client/world/bliss/performer.js');
const { flight, surge } = await import('../src/client/world/bliss/saver/flight.js');
const { hero } = await import('../src/client/world/bliss/saver/hero.js');
const { flown, lanes } = await import('../src/client/world/bliss/saver/cascade.js');
const { street, TAKEOFF } = await import('../src/client/world/bliss/saver/street.js');
const { lens } = await import('../src/client/world/concert/act.js');
const { cueAt, timeOfBeat } = await import('../src/client/world/bliss/score.js');

/** The act starts on this beat of the song. */
const START = 28 * 4;
const LANDS = 9;
const route = flight(KEYS);
const [lane] = lanes([]);

function show(soft: boolean) {
  const pushed = (beat: number) => (soft ? beat : surge(beat, 0.45));
  const stage = street(route, pushed);
  return { pushed, stage, star: hero(route, lane, stage) };
}

test('the BLISS headliner dances down the street with its boots at rest on the travelling meter', async () => {
  const performer = await buildPerformer(false);
  try {
    for (const soft of [false, true]) {
      const { stage, star } = show(soft);
      /** Both boots, measured from the stage and at its own scale. */
      const boots = (beat: number) => {
        const { at, yaw, scale, act } = star.turn(beat);
        performer.group.position.copy(at);
        performer.group.rotation.set(0, yaw, 0);
        performer.group.scale.setScalar(scale);
        performer.update(cueAt(timeOfBeat(START + beat), soft), act);
        return [performer.feet.left, performer.feet.right].map((foot) =>
          foot
            .clone()
            .sub(new THREE.Vector3(0, stage.topAt(beat), stage.stageAt(beat)))
            .divideScalar(scale),
        );
      };
      const sole = Math.min(...boots(12.5).map(({ y }) => y));
      const step = 1 / 64;
      let down = 0;
      for (let beat = LANDS; beat < TAKEOFF - step; beat += step) {
        const now = boots(beat);
        const next = boots(beat + step);
        for (const foot of [0, 1]) {
          assert.ok(now[foot].y > sole - 0.02, `beat ${beat}: a boot is ${sole - now[foot].y} m into the meter`);
          if (now[foot].y > sole + 2e-3 || next[foot].y > sole + 2e-3) continue;
          down++;
          const slip = Math.hypot(next[foot].x - now[foot].x, next[foot].z - now[foot].z);
          assert.ok(slip < 0.002, `beat ${beat}: boot ${foot} slides ${slip} m${soft ? ' (reduced motion)' : ''}`);
        }
      }
      assert.ok(down > 200, 'it is hardly ever on its feet');
    }
  } finally {
    performer.dispose();
  }
});

test('the BLISS headliner fills a third of the frame in the street, all of it in shot', () => {
  const camera = new THREE.PerspectiveCamera();
  for (const soft of [false, true])
    for (const aspect of [1.6, 4 / 3]) {
      const { pushed, star } = show(soft);
      for (let beat = LANDS; beat <= 14.25; beat += 1 / 16) {
        const { at, scale } = star.turn(beat);
        const path = pushed(beat);
        camera.aspect = aspect;
        lens(camera, route.fov(path));
        route.at(path, camera.position);
        const roll = soft ? 0 : route.roll(path);
        camera.up.set(Math.sin(roll), Math.cos(roll), 0);
        camera.lookAt(route.to(path, new THREE.Vector3()));
        camera.updateProjectionMatrix();
        camera.updateMatrixWorld();
        const feet = at.clone().project(camera);
        const top = at
          .clone()
          .setY(at.y + 1.8 * scale)
          .project(camera);
        const what = `beat ${beat} at ${aspect.toFixed(2)}${soft ? ' (reduced motion)' : ''}`;
        assert.ok(feet.y > -1 && top.y < 1 && Math.abs(feet.x) < 0.5, `${what}: out of shot, from ${feet.y} to ${top.y}`);
        // Four by three keeps the width of the picture, so everything in it is a sixth smaller.
        assert.ok((top.y - feet.y) / 2 > (aspect < 1.6 ? 0.28 : 1 / 3), `${what}: only ${(top.y - feet.y) / 2} of the frame`);
      }
    }
});

test('the BLISS headliner leaps out of the bore under the lens, not through it', async () => {
  const performer = await buildPerformer(false);
  try {
    for (const soft of [false, true]) {
      const { pushed, star } = show(soft);
      const eye = new THREE.Vector3();
      for (let beat = 8; beat < TAKEOFF; beat += 1 / 64) {
        const { at, yaw, scale, act } = star.turn(beat);
        performer.group.position.copy(at);
        performer.group.rotation.set(0, yaw, 0);
        performer.group.scale.setScalar(scale);
        performer.update(cueAt(timeOfBeat(START + beat), soft), act);
        route.at(pushed(beat), eye);
        const { globe, hands } = performer;
        const away = Math.min(globe.center.distanceTo(eye) - globe.radius * scale, hands.left.distanceTo(eye), hands.right.distanceTo(eye));
        assert.ok(away > 1, `beat ${beat}: ${away} m from the lens${soft ? ' (reduced motion)' : ''}`);
      }
    }
  } finally {
    performer.dispose();
  }
});

test('the BLISS headliner leaves the street where its flight into the cascade begins', () => {
  for (const soft of [false, true]) {
    const { star, stage } = show(soft);
    const before = star.place(TAKEOFF - 1e-4, new THREE.Vector3());
    const after = flown(lane, TAKEOFF, new THREE.Vector3());
    assert.ok(before.distanceTo(after) < 0.15, `it jumps ${before.distanceTo(after)} m`);
    let last = stage.stageAt(7);
    for (let beat = 7; beat < 17; beat += 1 / 64) {
      const at = stage.stageAt(beat);
      assert.ok(at <= last + 0.02 && last - at < 2.6, `the stage lurches ${last - at} m at beat ${beat}`);
      last = at;
    }
  }
});
