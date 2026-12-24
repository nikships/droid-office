import * as THREE from 'three';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { glyphGeometry } from '../../glyph3d';
import type { Materials } from './materials';
import { articulate, type Carriage } from '../../concert/performer/body';
import { ease, wrap, type Pose } from '../../concert/performer/pose';

const TAU = Math.PI * 2;
const X = new THREE.Vector3(1, 0, 0);
const DOWN = new THREE.Vector3(0, -1, 0);
const CAPE_CHAINS = 7;
const CAPE_LINKS = [0, 1, 2, 3] as const;
/**
 * The pinch, solved offline against the finger lengths in `performer.py`: both pads flat on a pill
 * `PILL` across that lies along the hand's z, from opposite sides, so neither finger crosses in front of it.
 */
const PILL = 0.022;
const GRIP = {
  pill: [0.0563, -0.1222, 0.027],
  thumb: [1.157, 0.938, -1.109, 0.774, 0.476],
  curl: { index: [0.436, 0.588, 0.536], middle: [0.34, 0.36, 0.24], ring: [0.22, 0.32, 0.2], pinky: [0.1, 0.26, 0.16] },
  spread: { index: -0.035, middle: 0.1, ring: 0.27, pinky: 0.45 },
} as const;
const FINGERS = ['index', 'middle', 'ring', 'pinky'] as const;

/** What moves the cape besides the body: `step` is the seconds between the trail's carriages and `push` how hard the beat hits it. */
export type Wind = { time: number; step: number; beat: number; push: number };

/** The white capsule itself, three times as long as it is wide, with the same rolled lip as the headliner's cap. */
function pillGeometry() {
  const dome = (radius: number, end: 1 | -1) => Array.from({ length: 9 }, (_, i) => ((end > 0 ? i : 8 - i) / 8) * (Math.PI / 2)).map((a) => [Math.cos(a) * radius, end * (3 - radius + Math.sin(a) * radius)]);
  const outline = [...dome(0.955, -1), [0.955, -0.29], [0.94, -0.27], [0.985, -0.27], [1, -0.25], [1, -0.2], ...dome(1, 1)];
  return new THREE.LatheGeometry(
    outline.map(([x, y]) => new THREE.Vector2(Math.max(0, x) * PILL, y * PILL)),
    44,
  ).rotateX(Math.PI / 2);
}

export async function loadRig(materials: Materials) {
  const draco = new DRACOLoader().setDecoderPath('/props/draco/');
  const { scene } = await new GLTFLoader()
    .setDRACOLoader(draco)
    .loadAsync('/whitepill/performer.glb')
    .finally(() => draco.dispose());
  const rig = articulate(scene, materials.byName, FINGERS, { grip: GRIP });
  const { body, bone, at, parts, carriage } = rig;
  for (const part of parts) (part.material as THREE.Material).dispose();
  for (const old of new Set(parts.map((part) => part.skeleton))) old.dispose();

  const glyph = new THREE.Mesh(glyphGeometry(0.063, 0.0016, 3, 0.0004), materials.glyph);
  bone('glyph').add(glyph);

  const pill = new THREE.Mesh(pillGeometry(), materials.pill);
  pill.position.set(...GRIP.pill);
  bone('handR').add(pill);
  function hang(target: THREE.Bone, direction: THREE.Vector3, tilt: THREE.Vector3, least: number, most: number) {
    // `tilt` is how far the loose end is off to each side, as an angle.
    const out = THREE.MathUtils.clamp(tilt.dot(direction), least, most);
    const along = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), direction);
    const sideways = THREE.MathUtils.clamp(tilt.dot(along), -0.6, 0.6);
    const total = direction.clone().multiplyScalar(out).addScaledVector(along, sideways);
    const angle = total.length();
    target.quaternion.setFromAxisAngle(angle > 1e-6 ? new THREE.Vector3().crossVectors(DOWN, total).normalize() : X, angle);
    return Math.max(0, out);
  }

  /** Now, then ever earlier. */
  type Trail = readonly [Carriage, Carriage, Carriage, Carriage, Carriage];
  /** Where a point fixed to the chest was a moment ago, seen from the chest now. */
  const drag = (point: THREE.Vector3, now: Carriage, then: Carriage) => point.clone().applyQuaternion(then.q).add(then.at).sub(now.at).applyQuaternion(now.q.clone().invert()).sub(point);

  // Each link of the cape follows a slightly older chest than the one above it,
  // so a turn or a drop travels down the cloth as a wave.
  function poseCape(trail: Trail, air: number, { time, step, beat, push }: Wind) {
    const [now] = trail;
    const down = DOWN.clone().applyQuaternion(now.q.clone().invert());
    // Flat on its back the cape is a sheet under the headliner instead.
    const lying = ease(-down.z, 0.5, 0.95);
    const turned = now.q.clone().multiply(trail[1].q.clone().invert());
    const omega = (2 * Math.atan2(turned.y, turned.w * Math.sign(turned.w || 1)) * Math.sign(turned.w || 1)) / step;
    const whirl = 1 - Math.exp(-((omega / 7) ** 2));
    for (let i = 0; i < CAPE_CHAINS; i++) {
      const outward = at(`cape1${i}`).clone().setY(0).normalize();
      let above = 0;
      for (const link of CAPE_LINKS) {
        const point = at(`cape${link}${i}`)
          .clone()
          .sub(at('chest'))
          .add(new THREE.Vector3(0, -0.16, 0));
        // Two moments rather than one: cloth remembers a hit a little longer than the body does.
        const lag = drag(point, now, trail[link + 1])
          .add(drag(point, now, trail[Math.min(4, link + 2)]))
          .multiplyScalar(0.55);
        const tilt = lag.clone().multiplyScalar([1.7, 1.25, 1, 0.85][link]);
        if (link === 0) tilt.addScaledVector(down.clone().setY(0), 0.7 * (1 - air));
        const lifted = Math.max(-0.04, lag.y) * [1.9, 1.2, 0.9, 0.7][link];
        const ripple = Math.sin(time * (1.5 + 0.8 * air) - link * 1.05 + i * 0.75);
        const billow = air * ([0.46, 0.14, 0.1, 0.06][link] + 0.13 * ripple) + (1 - air) * 0.03 * ripple;
        // Every beat snaps the shoulders, and the snap runs down to the hem.
        const f = wrap(beat - 0.1 - 0.13 * link, 1);
        const snap = push * [0.1, 0.16, 0.2, 0.24][link] * Math.exp(-3.4 * f) * Math.sin(TAU * f);
        tilt.addScaledVector(outward, lifted + billow + snap + whirl * [0.66, 0.2, 0.08, 0.03][link]);
        tilt.multiplyScalar(1 - lying);
        if (link === 0) tilt.addScaledVector(outward, 0.36 * lying * Math.min(0, outward.z));
        // The cloth may never swing in through the legs.
        above = hang(bone(`cape${link}${i}`), outward, tilt, -0.06 - above - 0.4 * lying, [0.42, 0.22, 0.16, 0.12][link]);
      }
    }
  }

  return {
    body,
    bone,
    at,
    pill,
    carriage,
    /** `late` and `later` are slightly older poses: the chest, head and hands arrive after the hips that throw them. */
    apply(pose: Pose, late: Pose, later: Pose, trail: Trail, wind: Wind) {
      rig.apply(pose, late, later);
      poseCape(trail, pose.air, wind);
    },
    dispose() {
      rig.dispose();
      for (const part of parts) part.geometry.dispose();
      glyph.geometry.dispose();
      pill.geometry.dispose();
    },
  };
}
export type Rig = Awaited<ReturnType<typeof loadRig>>;
