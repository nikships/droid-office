import * as THREE from 'three';
import { reflections } from '../../whitepill/stage/kit';
import { lens, look, release, type MakeAct } from '../act';
import type { Performance } from '../performer';
import { library, STAMPED, TOPS } from '../pinball/library';
import { FLIP, JACKPOT, LAUNCH, PLAYER, rolled } from '../pinball/path';
import { table } from '../pinball/table';
import { flight, type Key } from '../saver/flight';
import { atmosphere, firmament, type Air } from '../saver/gloss';
import { barAt, ramp } from '../score';

const START = 37;

const NOON: Air = { zenith: '#0a3fc4', azure: '#2b7bee', haze: '#a4dcff', nadir: '#1a55d2', sun: '#fff1d0', sunAt: [-0.27, 1, -0.24], fog: 1 / 700, box: 1 };
const DUSK: Air = { zenith: '#07164f', azure: '#1a48ad', haze: '#66b2e6', nadir: '#0b2563', sun: '#ffe9b0', sunAt: [0.42, 0.34, 0.85], fog: 1 / 760, box: 0.5 };

/** In the reading room, then up through the eye of the dome. */
const KEYS: readonly Key[] = [
  { beat: -1, at: [3.6, 9.4, 6.6], to: [-0.2, 3.7, -1.2], fov: 70, roll: -0.03 },
  { beat: 0.4, at: [2.6, 7.2, 6.4], to: [-0.1, 2, -0.5], fov: 62, roll: -0.02 },
  { beat: 1.8, at: [1.3, 2.9, 4.9], to: [0, 1.2, 0.2], fov: 48 },
  { beat: 3, at: [0.6, 1.6, 3.2], to: [0, 0.86, 0.35], fov: 42 },
  { beat: 4.08, at: [0.5, 1.4, 2.7], to: [-0.02, 0.76, 0.45], fov: 40 },
  { beat: 5.2, at: [0.2, 1.7, 4.4], to: [0, 1.5, 0.3], fov: 56 },
  { beat: 6.4, at: [0, 6.4, 6.2], to: [0, 1.5, 0], fov: 72 },
  { beat: 7.4, at: [0, 14.5, 5], to: [0, 4.6, -0.5], fov: 78 },
  { beat: 8, at: [0, 21, 3], to: [0, 8, -0.8], fov: 78, roll: 0.04 },
  { beat: 8.6, at: [0, 36, 0.8], to: [0, 0, -0.4], fov: 74, roll: 0.1 },
  { beat: 9.4, at: [0, 68, -12], to: [0, 0, 6], fov: 66, roll: 0.1 },
];
/** The bar line on which the camera goes down behind the flippers. */
const UNDER = 12;
const SEAT = new THREE.Vector3(0, 0, 0);
const ONTOP = new THREE.Vector3(-0.16, TOPS.y, TOPS.z - 0.1);

/** The stamp: on the desk, up, down on the page, and back where it was. */
function held(beat: number, out: THREE.Vector3): THREE.Vector3 {
  const { smoothstep, lerp } = THREE.MathUtils;
  const there = smoothstep(beat, 3.3, 3.8) * (1 - smoothstep(beat, 4.5, 4.95));
  const up = beat < 3.8 ? smoothstep(beat, 3.3, 3.75) : beat < STAMPED.page ? 1 - ((beat - 3.8) / (STAMPED.page - 3.8)) ** 3 : beat < 4.45 ? 0 : Math.sin(Math.PI * Math.min(1, (beat - 4.45) / 0.5)) * 0.4;
  return out.set(lerp(-0.36, -0.13, there), TOPS.y + 0.012 + 0.3 * up, lerp(TOPS.z + 0.1, TOPS.z - 0.06, there));
}

export const accept: MakeAct = (kit) => {
  const { soft, host } = kit;
  const scene = new THREE.Scene();
  const air = atmosphere(NOON, soft);
  const sky = firmament(host.renderer, air);
  const room = library(air);
  const park = table(air);
  const route = flight(KEYS);
  scene.add(room.group, park.group, park.ball, sky.mesh);
  const env = reflections(host.renderer, { sky: '#4f86dc', horizon: '#dcebff', ground: '#6f8fc0', key: '#ffffff' });
  scene.environment = env.texture;
  const key = new THREE.DirectionalLight('#fff1d6', 2.4);
  const fill = new THREE.HemisphereLight('#cfe2ff', '#8aa0c8', 1);
  scene.add(key, fill);
  const grade = look({ bloom: 0.5, bloomThreshold: 1.05, vignette: 0.26, saturation: 1.08 });
  const beatOf = (time: number) => (barAt(time) - START) * 4;

  const stamp = new THREE.Vector3();
  const reading = new THREE.Vector3();
  const at = new THREE.Vector3();
  const to = new THREE.Vector3();
  const step = new THREE.Vector3();
  const near = new THREE.Vector3();
  const aim = new THREE.Matrix4();
  const up = new THREE.Vector3();
  const above = new THREE.Quaternion();
  const behind = new THREE.Quaternion();
  const eye = new THREE.Vector3();

  /** The ball's way with its corners taken off. */
  const smooth = (beat: number, out: THREE.Vector3) => {
    out.set(0, 0, 0);
    for (let i = -5; i <= 5; i++) out.add(rolled(THREE.MathUtils.clamp(beat + i * 0.11, LAUNCH + 1, FLIP), step));
    return out.divideScalar(11);
  };
  const climbing = (beat: number, out: THREE.Vector3) => route.at(beat, out);
  const chasing = (beat: number, out: THREE.Vector3) => {
    smooth(beat, near);
    out.set(near.x * 0.55, near.y * 0.75 + 13 + 11 * ramp(beat, 11.15, 11.6), near.z - 29);
    return out;
  };
  const watched = (beat: number, out: THREE.Vector3) => {
    smooth(beat, out);
    out.lerp(rolled(Math.min(beat, FLIP), step), 0.35);
    out.lerp(step.set(0, 14, 176), 0.2);
    // Low enough that the ball rides above the captions, with the player and the score over it.
    const flat = Math.hypot(out.x - at.x, out.z - at.z);
    out.y = THREE.MathUtils.lerp(out.y, at.y - (0.24 + 0.14 * ramp(beat, 9.5, 9.95) * (1 - ramp(beat, 10.1, 10.6)) + 0.12 * ramp(beat, 11.15, 11.6)) * flat, ramp(beat, 9.4, 10.3));
    return out;
  };

  return {
    id: 'accept',
    scene,
    look: grade,
    update(cue) {
      const beat = beatOf(cue.time);
      air.set(NOON, DUSK, ramp(beat, STAMPED.all, 8));
      if (air.even) air.even.value = 0.75 * ramp(beat, STAMPED.page, STAMPED.all) - 0.5 * ramp(beat, 13.4, 14.4);
      const outside = beat >= LAUNCH + 0.42;
      room.group.visible = beat < 9.2;
      park.group.visible = outside;
      sky.uniforms.uStars.value = ramp(beat, 8, 9) * 0.5;
      held(beat, stamp);
      room.update(beat, cue.kick, stamp);
      park.update(beat, cue.kick, 38 * ramp(beat, 13.5, JACKPOT + 0.15));

      scene.add(kit.performer.group);
      const { group } = kit.performer;
      group.visible = true;
      let act: Performance;
      if (beat < 8.9) {
        const hop = ramp(beat, 5.15, STAMPED.all);
        group.scale.setScalar(1);
        group.rotation.set(0, 0, 0);
        group.position.lerpVectors(SEAT, ONTOP, hop);
        group.position.y += 4 * hop * (1 - hop) * 0.5;
        // One finger down the lines of code, then the stamp.
        const line = Math.max(0, beat + 1) * 1.6;
        const across = line % 1;
        reading.set(-0.05 - 0.17 * across, TOPS.y + 0.05, TOPS.z + 0.05 - 0.02 * Math.floor(line));
        const grip = ramp(beat, 2.8, 3.25);
        reading.lerp(step.copy(stamp).setY(stamp.y + 0.23), grip);
        act =
          beat < STAMPED.all
            ? { move: hop > 0 ? 'jump' : 'type', was: 'type', blend: hop, energy: 0.25, sing: true, gaze: to.set(-0.05, 0.4, 1.0), touch: { hand: 'right', at: reading, amount: 1 - ramp(beat, 4.85, 5.15), point: 1 - grip } }
            : beat < 7
              ? { move: 'present', was: 'jump', blend: ramp(beat, STAMPED.all, 5.9), energy: 1 }
              : { move: 'jump', was: 'present', blend: ramp(beat, 7, 7.3), energy: 1 };
        key.position.set(-8, 30, -4);
        key.color.set('#fff1d6');
        key.intensity = 3 * (1 - 0.7 * ramp(beat, STAMPED.all, 7.6));
        fill.color.set('#cfe2ff');
        fill.groundColor.set(beat < STAMPED.all ? '#9fb0cc' : '#7fd07a');
        fill.intensity = 1.5;
      } else {
        group.rotation.set(0, Math.PI, 0);
        const won = ramp(beat, 13.5, JACKPOT + 0.15);
        // The better the ball, the bigger the player.
        group.scale.setScalar(PLAYER.scale * (1 + 0.95 * won));
        group.position.copy(PLAYER.at).multiply(step.set(1, 1 + 0.55 * won, 1 + 0.12 * won));
        const press = ramp(beat, 12.3, 12.85) * (1 - ramp(beat, 13.35, 13.7));
        act = { move: won > 0 ? 'jump' : 'groove', was: 'groove', blend: won, energy: 1, gaze: rolled(Math.min(beat, JACKPOT), to), sun: 0.6, touch: { hand: 'right', at: park.button, amount: press } };
        key.position.set(-40, 90, 40);
        key.color.set('#e6f0ff');
        key.intensity = 2.4;
        fill.color.set('#a9ccff');
        fill.groundColor.set('#d8e6a0');
        fill.intensity = 1.5 + 0.6 * cue.kick;
      }
      kit.performer.update(cue, act);
    },
    camera(cue, camera) {
      const beat = beatOf(cue.time);
      const over = ramp(beat, 8.5, 9.9);
      lens(camera, THREE.MathUtils.lerp(route.fov(Math.min(beat, 9.4)), 62, over));
      camera.near = beat < 8 ? 0.05 : 0.5;
      climbing(Math.min(beat, 9.4), eye);
      route.to(Math.min(beat, 9.4), to);
      const roll = soft ? 0 : route.roll(Math.min(beat, 9.4));
      above.setFromRotationMatrix(aim.lookAt(eye, to, up.set(Math.sin(roll), Math.cos(roll), beat > 8 ? -0.6 : 0).normalize()));
      if (beat >= UNDER) {
        // Low behind the flippers from the bar line: the ball comes at the lens, and is struck on the word.
        lens(camera, 58);
        eye.set(7, 12.5, 166.5);
        const gone = ramp(beat, FLIP + 0.06, FLIP + 0.42);
        rolled(beat, near);
        if (gone > 0) {
          // Struck, it takes the camera with it, up the ramp and over the roofs.
          at.subVectors(near, rolled(beat - 0.16, step))
            .setY(0)
            .normalize();
          eye.lerp(
            at
              .multiplyScalar(-(soft ? 60 : 24))
              .add(near)
              .add(step.set(0, soft ? 20 : 7, 0)),
            gone,
          );
        }
        to.copy(near).lerp(step.set(0, 8, 90), gone > 0 ? 0.04 : 0.04 + 0.3 * (1 - ramp(beat, 12.3, 12.9)));
        to.y += 1.5 * (1 - gone);
        above.setFromRotationMatrix(aim.lookAt(eye, to, up.set(0, 1, 0)));
        if (beat >= JACKPOT) {
          lens(camera, 54);
          eye.set(44, 48, -66).lerp(step.set(50, 60, -84), ramp(beat, JACKPOT, JACKPOT + 2.4));
          above.setFromRotationMatrix(aim.lookAt(eye, to.set(-15, 24, 90), up.set(0, 1, 0)));
        }
      } else if (over > 0) {
        chasing(Math.max(beat, 9), at);
        watched(Math.max(beat, 9), to);
        behind.setFromRotationMatrix(aim.lookAt(at, to, up.set(0, 1, 0)));
        eye.lerp(at, over);
        // Round the library on the way down, not through it.
        const clear = 17 * ramp(-eye.y, -46, -32) * ramp(beat, 9, 9.4);
        const far = Math.hypot(eye.x, eye.z);
        if (far < clear) {
          const a = far > 0.01 ? Math.atan2(eye.x, eye.z) : 0;
          eye.set(Math.sin(a) * clear, eye.y, Math.cos(a) * clear);
        }
        above.slerp(behind, over);
      }
      camera.position.copy(eye);
      // The stamp, the stamps, and every hit after them.
      const jolt = soft || beat >= JACKPOT || beat < STAMPED.page ? 0 : beat < STAMPED.all ? Math.exp(-9 * (beat - STAMPED.page)) * 0.012 : beat > 10 ? Math.exp(-7 * ((beat * 2) % 1) * 0.5) * 0.35 : 0;
      camera.position.y -= jolt;
      camera.quaternion.copy(above);
    },
    dispose() {
      scene.remove(kit.performer.group);
      env.dispose();
      sky.dispose();
      release(scene);
    },
  };
};
