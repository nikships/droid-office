import * as THREE from 'three';
import { between, MOODS, type Pose } from './ex/moods';
import { buildShape, LENGTH, LINKS, NECK } from './ex/shape';
import { buildVinyl, type Studio } from './ex/vinyl';
import type { Cue } from './score';

/** The ex: a mouse pointer with feelings. It has no face; it acts with its lean, its tip and its tail. */
export type Mood = 'hover' | 'swoon' | 'grab' | 'sulk' | 'dance' | 'wait';
export type Acting = {
  mood: Mood;
  /** Cross-fade out of an earlier mood: 0 is all `was`, 1 is all `mood`. */
  was?: Mood;
  blend?: number;
  /** How big it acts, 0 to 1. */
  energy?: number;
  /** 0 to 1: the press of a click. */
  press?: number;
  /** World points the tail lies along, from its root to its end: an arm round a shoulder. `hold` is how much of it obeys. */
  arm?: { through: readonly THREE.Vector3[]; hold: number };
  /** Bends on top of the mood, in radians: the head sideways (+ is its own right) and forward, the tail sideways. */
  bend?: { arch?: number; bow?: number; sway?: number; stretch?: number };
};
export type Ex = {
  /**
   * One metre long at scale 1, tip at the origin, pointing up and to the left as a pointer does, front facing +z.
   * `grab` and `wait` keep the tip exactly there; the other moods let it drift up to 20 cm, and `sulk` hangs it 40 cm lower.
   */
  group: THREE.Group;
  /** World position of the end of the tail after `update`. */
  tail: THREE.Vector3;
  /** World position of the middle of the head after `update`, for aiming a camera or a gaze. */
  heart: THREE.Vector3;
  /** What the vinyl reflects. Set it to the act's own light before drawing. */
  studio: Studio;
  update(cue: Cue, acting: Acting): void;
  dispose(): void;
};

/** How far the pointer is turned off upright at rest. */
export const TILT = 0.43;
const ANCHOR = 0.3;
const HEAD_LINKS = Math.round(NECK * (LINKS - 1));
const X = new THREE.Vector3(1, 0, 0);
const Y = new THREE.Vector3(0, 1, 0);
const Z = new THREE.Vector3(0, 0, 1);
const GAP = LENGTH / (LINKS - 1);
const { lerp, clamp, smoothstep } = THREE.MathUtils;

export async function buildEx(_soft: boolean): Promise<Ex> {
  const group = new THREE.Group();
  const body = new THREE.Group();
  body.rotation.z = TILT;
  group.add(body);
  const shape = await buildShape();
  const vinyl = buildVinyl();
  const bones = Array.from({ length: LINKS }, (_, i) => {
    const bone = new THREE.Bone();
    bone.position.y = -i * GAP;
    bone.matrixAutoUpdate = false;
    body.add(bone);
    return bone;
  });
  const skeleton = new THREE.Skeleton(
    bones,
    bones.map((_, i) => new THREE.Matrix4().makeTranslation(0, i * GAP, 0)),
  );
  const parts = [
    [shape.cushion, vinyl.white],
    [shape.bumper, vinyl.ink],
    [shape.valve, vinyl.white],
  ] as const;
  for (const [geometry, material] of parts) {
    const mesh = new THREE.SkinnedMesh(geometry, material);
    mesh.frustumCulled = false;
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.bind(skeleton, new THREE.Matrix4());
    body.add(mesh);
  }

  const tail = new THREE.Vector3();
  const heart = new THREE.Vector3();
  const at = bones.map(() => new THREE.Vector3());
  const turn = bones.map(() => new THREE.Quaternion());
  const girth = new Float32Array(LINKS);
  const q = new THREE.Quaternion();
  const half = new THREE.Vector3();
  const size = new THREE.Vector3();
  const axis = new THREE.Vector3();
  const down = new THREE.Vector3();
  const toBody = new THREE.Matrix4();
  const curve = new THREE.CatmullRomCurve3([], false, 'centripetal');

  function lay(through: readonly THREE.Vector3[], hold: number) {
    if (hold <= 0 || !through.length) return;
    toBody.copy(body.matrixWorld).invert();
    const root = at[HEAD_LINKS];
    curve.points = [root.clone(), root.clone().addScaledVector(down.set(0, -1, 0).applyQuaternion(turn[HEAD_LINKS]), 0.09), ...through.map((p) => p.clone().applyMatrix4(toBody))];
    curve.updateArcLengths();
    // Fixed frames carried along the curve, so the arm doesn't roll over where it changes direction.
    const facing = Z.clone().applyQuaternion(turn[HEAD_LINKS]);
    const basis = new THREE.Matrix4();
    for (let i = HEAD_LINKS + 1; i < LINKS; i++) {
      const k = (i - HEAD_LINKS) / (LINKS - 1 - HEAD_LINKS);
      const ahead = curve.getTangentAt(k);
      facing.addScaledVector(ahead, -facing.dot(ahead)).normalize();
      const up = ahead.clone().negate();
      basis.makeBasis(new THREE.Vector3().crossVectors(up, facing), up, facing);
      const eased = hold * smoothstep(k, 0, 0.25);
      at[i].lerp(curve.getPointAt(k), hold);
      turn[i].slerp(q.setFromRotationMatrix(basis), eased);
    }
  }

  return {
    group,
    tail,
    heart,
    studio: vinyl.studio,
    update(cue, { mood, was, blend = 1, energy = 0.7, press = 0, arm, bend }) {
      const e = energy * (cue.soft ? 0.35 : 1);
      const eased = blend * blend * (3 - 2 * blend);
      // The end of the tail is about half a beat behind the head, so every move runs down it like a whip.
      const poses: Pose[] = [];
      const late = (u: number) => {
        const lag = 0.09 * Math.round(Math.max(0, (u - 0.3) / 0.7) * 6);
        const slot = Math.round(lag / 0.09);
        return (poses[slot] ??= was && eased < 1 ? between(MOODS[was](cue.beat - lag, e), MOODS[mood](cue.beat - lag, e), eased) : MOODS[mood](cue.beat - lag, e));
      };
      const now = late(0);
      const squash = now.stretch * (bend?.stretch ?? 1) * (1 - 0.2 * press);
      const anchor = ANCHOR * (LINKS - 1);
      const start = Math.round(anchor);
      turn[start]
        .setFromAxisAngle(Y, now.turn)
        .multiply(q.setFromAxisAngle(Z, now.lean))
        .multiply(q.setFromAxisAngle(X, now.nod + 0.3 * press));
      at[start].set(0, 0, 0);
      const joint = (i: number) => {
        const u = (i + 0.5) / (LINKS - 1);
        const pose = late(u);
        const inHead = 1 / (NECK * (LINKS - 1));
        const inTail = 1 / ((1 - NECK) * (LINKS - 1));
        const k = clamp((u - NECK) / (1 - NECK), 0, 1);
        const end = smoothstep(k, 0.05, 0.75);
        const nape = Math.sin(Math.PI * clamp(k / 0.42, 0, 1)) * 3.74;
        const waving = pose.wave * (cue.soft ? 0.4 : 1) * Math.sin((pose.phase - k * 0.85) * Math.PI * 2);
        const side = u < NECK ? (pose.arch + (bend?.arch ?? 0)) * inHead : (pose.sway + (bend?.sway ?? 0) + waving * 2.4 * k + pose.neck * nape + pose.curl * end * 1.7) * inTail;
        const fore = u < NECK ? (pose.bow + (bend?.bow ?? 0)) * inHead : (pose.kick + pose.hook * end * 1.7) * inTail;
        return { side, fore, twist: pose.twist / (LINKS - 1), gap: GAP * squash * (u < NECK ? 1 : pose.reach) };
      };
      const walk = (i: number, next: number) => {
        const sign = next > i ? 1 : -1;
        const j = joint(Math.min(i, next));
        const angle = Math.hypot(j.side, j.fore);
        turn[next].copy(turn[i]);
        if (angle > 1e-7) turn[next].multiply(q.setFromAxisAngle(axis.set(-j.fore / angle, 0, j.side / angle), sign * angle));
        turn[next].multiply(q.setFromAxisAngle(Y, sign * j.twist));
        q.copy(turn[i]).slerp(turn[next], 0.5);
        at[next].copy(at[i]).add(half.set(0, -sign * j.gap, 0).applyQuaternion(q));
      };
      for (let i = start; i < LINKS - 1; i++) walk(i, i + 1);
      for (let i = start; i > 0; i--) walk(i, i - 1);
      const tip = at[0].clone();
      tip.x -= now.x;
      tip.y -= now.y;
      tip.z -= now.z;
      for (const p of at) p.sub(tip);

      group.updateWorldMatrix(true, false);
      body.updateWorldMatrix(false, false);
      if (arm) lay(arm.through, arm.hold);
      for (let i = 0; i < LINKS; i++) {
        const u = i / (LINKS - 1);
        const head = 1 - smoothstep(u, NECK - 0.04, NECK + 0.12);
        // A click lands on the tip and the bulge runs down the body.
        const bulge = press * 0.16 * Math.exp(-(((u - 0.28) / 0.24) ** 2));
        girth[i] = squash ** -0.5 * (1 + bulge);
        const air = lerp(1, now.puff, head);
        size.set(girth[i] * (1 + 0.05 * (1 - air)), squash, girth[i] * air);
        bones[i].matrix.compose(at[i], turn[i], size);
        bones[i].matrixWorldNeedsUpdate = true;
      }
      body.updateMatrixWorld(true);
      body.localToWorld(tail.copy(at[LINKS - 1]));
      body.localToWorld(heart.copy(at[start]));
    },
    dispose() {
      for (const [geometry] of parts) geometry.dispose();
      vinyl.white.dispose();
      vinyl.ink.dispose();
      skeleton.dispose();
      group.clear();
    },
  };
}
