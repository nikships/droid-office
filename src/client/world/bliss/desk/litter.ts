import * as THREE from 'three';
import type { Owner } from '../../concert/owner';
import type { buildBasket } from '../ex/basket';
import { STOCK } from '../ex/drafts';
import { type Cue, ramp } from '../score';
import { BED, BOTTOM, paperAt, STUCK } from './ground';
import { BIN } from './place';
import { backBy, type Tale, was, wayPoints } from './tale';
import { T } from './times';

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const { clamp, lerp } = THREE.MathUtils;
/** Screwed-up pages nobody has buried yet, from the middle of the bin: between whoever lands there and the two keys, and all round. */
const BALLS = [
  { x: -0.85, z: 0.2, size: 0.22 },
  { x: 2.3, z: -0.3, size: 0.36 },
  { x: 0.3, z: 1.6, size: 0.42 },
  { x: 1.7, z: 0.5, size: 0.5 },
  { x: 1.2, z: -1.6, size: 0.34 },
  { x: -1, z: 3, size: 0.46 },
  { x: -0.3, z: -3.2, size: 0.52 },
  { x: 2.9, z: -1.2, size: 0.4 },
  { x: 2.4, z: 2.4, size: 0.56 },
  { x: -1.9, z: -3.5, size: 0.38 },
  { x: STUCK.x - BIN.x - 0.3, z: STUCK.z - BIN.z, size: 0.4 },
];
/** The last of them is not for kicking. */
const LOOSE = BALLS.length - 1;
const PAGES = 34;
const STREAKS = 460;
const SLOWS = 1.7;
const CLEAR = 2.1;
const G = 14;

const dice = (seed: number) => {
  let state = seed;
  return () => {
    state = (state * 16807) % 2147483647;
    return state / 2147483647;
  };
};
/** How high something is that left the ground at `up` metres a second and comes back to it half as hard each time. */
function bounce(age: number, up: number): number {
  let [left, speed] = [age, up];
  for (let i = 0; i < 4; i++) {
    const air = (2 * speed) / G;
    if (left < air) return speed * left - (G / 2) * left * left;
    left -= air;
    speed *= 0.45;
  }
  return 0;
}

/** Everything loose in the bin, which can be kicked, jumps when a key goes down, and goes back up the way it came with everybody else. */
export function buildLitter({ paper, round, page }: ReturnType<typeof buildBasket>) {
  const random = dice(913);
  const group = new THREE.Group();
  const balls = new THREE.InstancedMesh(round, paper, BALLS.length);
  const pages = new THREE.InstancedMesh(page, paper, PAGES);
  const tint = new THREE.Color();
  for (const mesh of [balls, pages]) {
    for (let i = 0; i < mesh.count; i++) mesh.setColorAt(i, tint.set(STOCK[(i * 5 + 2) % STOCK.length]));
    mesh.frustumCulled = false;
    mesh.castShadow = true;
    group.add(mesh);
  }

  /** Lines of light along the way back, that stand still while they are run past. */
  const uniforms = { uHere: { value: 0 }, uLong: { value: 0 }, uGlow: { value: 0 } };
  const shape = new THREE.InstancedBufferGeometry().copy(new THREE.CylinderGeometry(1, 1, 1, 6, 1, true).rotateX(Math.PI / 2) as unknown as THREE.InstancedBufferGeometry);
  const along = new THREE.InstancedBufferAttribute(new Float32Array(STREAKS), 1);
  shape.setAttribute('along', along);
  const streaks = new THREE.InstancedMesh(
    shape,
    new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
      attribute float along; uniform float uHere, uLong; varying float vLit; varying vec3 vTint;
      void main() {
        float off = along - uHere;
        vec4 at = modelMatrix * instanceMatrix * vec4(position.xy, position.z * uLong, 1.0);
        // Bright beside them, and drawn out thin behind and before.
        vLit = smoothstep(46.0, 4.0, abs(off)) * (0.35 + 0.65 * smoothstep(0.5, -0.5, position.z));
        vTint = instanceColor;
        gl_Position = projectionMatrix * viewMatrix * at;
      }`,
      fragmentShader: 'uniform float uGlow; varying float vLit; varying vec3 vTint; void main() { gl_FragColor = vec4(vTint * vLit * uGlow, 1.0); }',
    }),
    STREAKS,
  );
  const LIGHTS = ['#ffffff', '#9fdcff', '#16dcf0', '#ff8a2a', '#b8ff7a', '#ff9fd0'];
  for (let i = 0; i < STREAKS; i++) streaks.setColorAt(i, tint.set(LIGHTS[i % LIGHTS.length]));
  streaks.frustumCulled = false;
  streaks.renderOrder = 12;
  streaks.visible = false;
  group.add(streaks);
  const strewn = Array.from({ length: STREAKS }, () => ({ share: random(), round: random() * Math.PI * 2, far: 1.5 + 8 * random() ** 1.4, thick: 0.012 + 0.03 * random() ** 3 }));
  const leaves = Array.from({ length: Math.max(PAGES, BALLS.length) }, () => ({
    round: random() * Math.PI * 2,
    far: random(),
    up: random(),
    spin: v(random() - 0.5, random() - 0.5, random() - 0.5),
    late: 0.42 * random(),
    lasts: 0.62 + 0.5 * random(),
  }));

  const [at, to, side, over] = [v(0, 0, 0), v(0, 0, 0), v(0, 0, 0), v(0, 0, 0)];
  const [matrix, turn, tilt, size] = [new THREE.Matrix4(), new THREE.Quaternion(), new THREE.Quaternion(), v(1, 1, 1)];
  const euler = new THREE.Euler();
  let laid = '';
  let length = 1;

  /** Along the way back, once for every time it is gone. */
  function lay(owner: Owner) {
    const { key, at: points, gone } = wayPoints(owner);
    if (key === laid) return;
    laid = key;
    length = Math.max(1, gone[gone.length - 1]);
    for (const [i, { share, round: a, far, thick }] of strewn.entries()) {
      const want = share * length;
      const n = clamp(
        gone.findIndex((d) => d >= want),
        1,
        points.length - 1,
      );
      const [from, next] = [points[n - 1], points[n]];
      over.subVectors(next, from);
      if (over.lengthSq() < 1e-6) over.set(1, 0, 0);
      over.normalize();
      side.set(-over.z, 0, over.x).normalize();
      to.crossVectors(side, over);
      at.lerpVectors(from, next, gone[n] > gone[n - 1] ? (want - gone[n - 1]) / (gone[n] - gone[n - 1]) : 0);
      at.y += 1;
      at.addScaledVector(side, Math.cos(a) * far).addScaledVector(to, Math.sin(a) * far);
      streaks.setMatrixAt(i, matrix.compose(at, turn.setFromUnitVectors(Z, over), size.set(thick, thick, 1)));
      along.setX(i, want);
    }
    streaks.instanceMatrix.needsUpdate = along.needsUpdate = true;
  }

  /** Where a kicked ball has got to: its last kick is all there is to know. */
  function ballAt(i: number, owner: Owner, story: Pick<Tale, 'age'>, out: THREE.Vector3): number {
    const { x, z, size: big } = BALLS[i];
    const kick = owner.deeds.log.findLast((deed) => deed.kind === 'kick' && deed.what === String(i) && story.age(deed) >= 0);
    let gone = 0;
    let high = 0;
    if (kick) {
      const age = story.age(kick);
      gone = (kick.strength * (1 - Math.exp(-SLOWS * age))) / SLOWS;
      high = bounce(age, 1.8 + 0.5 * kick.strength);
      out.copy(kick.at).addScaledVector(kick.toward, gone);
    } else out.set(BIN.x + x, 0, BIN.z + z);
    // It comes back off the paper banked up at the wire.
    out.x -= BIN.x;
    out.z -= BIN.z;
    const far = Math.hypot(out.x, out.z);
    if (far > BED.reach) out.multiplyScalar(Math.max(0, 2 * BED.reach - far) / far);
    out.x += BIN.x;
    out.z += BIN.z;
    out.y = paperAt(out.x, out.z) + big * 0.7 + high;
    return gone / big;
  }

  /** The way back for something that leaves later than they do and passes them on it. */
  function stream(i: number, time: number, owner: Owner, out: THREE.Vector3): number {
    const { round: a, far, up, late, lasts } = leaves[i];
    const k = clamp((time - T.z - late) / lasts, 0, 1);
    was(owner, lerp(T.binned, T.looks - 0.2, k * k * (3 - 2 * k)), out);
    const wide = (0.7 + 2.6 * far) * Math.min(1, k * 6);
    out.x += Math.cos(a + k * 3) * wide;
    out.y += 0.9 + (up - 0.35) * 2.6 * Math.min(1, k * 6);
    out.z += Math.sin(a + k * 3) * wide;
    return k;
  }

  return {
    group,
    /** Any ball whoever is in there has just walked into. */
    kicked(owner: Owner, story: Tale): { ball: number; at: THREE.Vector3; way: THREE.Vector3; force: number } | null {
      const speed = Math.hypot(owner.velocity.x, owner.velocity.z);
      if (speed < 0.6) return null;
      for (const [i, { size: big }] of BALLS.slice(0, LOOSE).entries()) {
        ballAt(i, owner, story, at);
        side.subVectors(at, owner.at).setY(0);
        const last = owner.deeds.log.findLast(({ kind, what }) => kind === 'kick' && what === String(i));
        if (side.length() > big + 0.42 || at.y - owner.at.y > 1.7 || (last && story.age(last) < 0.3)) continue;
        side.normalize().addScaledVector(over.copy(owner.velocity).setY(0).divideScalar(speed), 1.4).normalize();
        return { ball: i, at: at.clone(), way: side.clone(), force: Math.min(9, 2.2 + 1.1 * speed) };
      }
      return null;
    },
    show(cue: Cue, owner: Owner, story: Tale) {
      const { time, t, undoing, undone } = story;
      const deep = !undone && time > T.back;
      group.visible = deep;
      if (!deep) return;
      const landed = t - T.binned;
      const hangs = undoing ? ramp(time, T.control, T.z) : 0;
      const goes = undoing ? ramp(time, T.z, T.z + 0.12) : 0;
      for (let i = 0; i < BALLS.length; i++) {
        const { spin, late } = leaves[i];
        const rolled = ballAt(i, owner, story, to);
        if (landed > 0 && i < LOOSE) to.y += bounce(landed, 2.4 + 5 * late);
        // What is right under their nose stays down there.
        to.y += hangs * (0.5 + 2.4 * late) * ramp(Math.hypot(to.x - owner.at.x, to.z - owner.at.z), 1.4, 3);
        let whole = 1;
        if (goes > 0) {
          const k = stream(i, time, owner, at);
          to.lerp(at, goes);
          whole = 1 - ramp(k, 0.86, 1);
        }
        turn.setFromEuler(euler.set(i + rolled * 0.9 + spin.x * hangs * 2, i * 2, rolled * 0.4 + spin.z * 14 * goes * (time - T.z)));
        balls.setMatrixAt(i, matrix.compose(to, turn, size.setScalar(Math.max(0.001, BALLS[i].size * whole))));
      }
      for (let i = 0; i < PAGES; i++) {
        const { round, far, up, spin } = leaves[i];
        // All round them but for the way to the keys, which has to be seen.
        const a = (round / Math.PI - 1) * CLEAR;
        // They go up round whoever comes down on them, and take their time about coming back.
        const age = Math.max(0, landed);
        const high = (1.4 + 3.4 * up) * (1 - Math.exp(-5.5 * age)) - 1.15 * age * (0.7 + 0.6 * far);
        const wide = 0.7 + (1 + 3 * far) * (1 - Math.exp(-3.4 * age));
        const sway = Math.sin(age * 3.1 + i) * 0.28;
        to.set(BOTTOM.x + Math.cos(a) * wide + sway, 0, BOTTOM.z + Math.sin(a) * wide + sway * 0.6);
        const bed = paperAt(to.x, to.z);
        to.y = Math.max(bed + 0.12, bed + high) + hangs * 0.5;
        let whole = ramp(landed, 0, 0.1);
        if (goes > 0) {
          const k = stream(i, time, owner, at);
          to.lerp(at, goes);
          whole = 1 - ramp(k, 0.86, 1);
        }
        const flat = 1 - ramp(high, 0, 0.5);
        turn.setFromEuler(euler.set(lerp(-Math.PI / 2 + 0.7 * Math.sin(age * 4 + i), -Math.PI / 2, flat), a, spin.z * 3 + age * spin.x * 2));
        if (goes > 0) turn.multiply(tilt.setFromEuler(euler.set(spin.x * 16 * (time - T.z), spin.y * 12 * (time - T.z), 0)));
        pages.setMatrixAt(i, matrix.compose(to, turn, size.setScalar(Math.max(0.001, (0.26 + 0.2 * far) * whole))));
      }
      balls.instanceMatrix.needsUpdate = pages.instanceMatrix.needsUpdate = true;

      streaks.visible = undoing;
      if (!undoing) return;
      lay(owner);
      const pace = Math.max(0, backBy(time) - backBy(time - 1 / 60)) * 60;
      uniforms.uHere.value = whereabouts(owner, story);
      uniforms.uLong.value = clamp(pace * 6, 0.05, cue.soft ? 2 : 8);
      uniforms.uGlow.value = (cue.soft ? 0.35 : 1) * ramp(pace, 0.05, 0.8) * 0.9;
    },
    dispose() {
      group.removeFromParent();
      shape.dispose();
      (streaks.material as THREE.Material).dispose();
    },
  };

  /** Metres back along the way they are now. */
  function whereabouts(owner: Owner, story: Tale) {
    const { gone } = wayPoints(owner);
    const n = backBy(story.time) * (gone.length - 1);
    const i = Math.min(gone.length - 2, Math.floor(n));
    return lerp(gone[i], gone[i + 1], n - i);
  }
}
const Z = v(0, 0, 1);
export type Litter = ReturnType<typeof buildLitter>;
