import * as THREE from 'three';
import { FLOOR } from '../../../../shared/layout';
import type { Owner } from '../../concert/owner';
import { ease } from '../monuments/motion';
import { BREAK } from '../office/plan';
import type { Performer } from '../performer';
import { type Cue, timeOfBar } from '../score';
import { clamp01, mix, pop } from '../stage/kit';
import { type Skid, skidded, SKIPS, SPINS, STOPPED } from './voyage';

const { sin, cos, abs, atan2, min, PI } = Math;
/** How many times its own size it is once it has hold of the raft, for somebody right up in the bow and somebody at the far end. */
const GIANT = { near: 20, far: 34 } as const;
/**
 * It jumps off the bow as the first crack runs out from its feet, and what comes up over the edge is a giant. It lets the
 * whale over its head and loses its hold when they hit the water. Then it leaps out of the lake under the title, and both
 * its hands come down on the bow and swing the raft round. It digs its heels in for the landing, and is gone before
 * anybody can thank it.
 */
export const HAULS = {
  jumps: BREAK.cracks + 0.1,
  comes: BREAK.parts + 0.05,
  grips: BREAK.parts + 0.6,
  ducks: timeOfBar(11.7),
  up: timeOfBar(12.7),
  slips: SKIPS[0].time,
  leaps: SPINS - 0.95,
  slams: SPINS,
  digs: timeOfBar(15.72),
  leaves: STOPPED + 0.06,
} as const;
const [AIRBORNE, BRINGS, FALLS] = [0.85, 0.75, 0.34];
/** How far above its hold its hands are, in its own heights. */
function leapt(time: number): number {
  const lost = ease(time, HAULS.slips, 0.5);
  const up = clamp01((time - HAULS.leaps) / (HAULS.slams - FALLS - HAULS.leaps));
  const down = clamp01((time - HAULS.slams + FALLS) / FALLS);
  return mix(-0.9 * lost, 0.45, 1 - (1 - up) ** 2) * (1 - down ** 3) * (time < HAULS.slips ? 0 : 1);
}
const { smoothstep } = THREE.MathUtils;
const apart = (at: THREE.Vector3, grip: THREE.Vector3) => Math.hypot(at.x - grip.x, at.z - grip.z);
const size = (at: THREE.Vector3, grip: THREE.Vector3) => mix(GIANT.near, GIANT.far, smoothstep(apart(at, grip), 8, 36));
/** Out of the whale's way, 0 to 1. */
const ducked = (time: number) => ease(time, HAULS.ducks, 0.6) * (1 - ease(time, HAULS.up, 0.9));
/**
 * How far it has got up from being pulled along to standing in the way. It stays flat for whoever is right beside its hands
 * until it goes, or its face would be over their heads, and rides higher for whoever has desks between them and it.
 */
function braced(time: number, at: THREE.Vector3, grip: THREE.Vector3): number {
  const far = apart(at, grip);
  const hauls = 0.45 * smoothstep(far, 12, 28) * (1 - ducked(time)) * (1 - ease(time, HAULS.slips, 0.5));
  return hauls + ease(time, HAULS.digs - 0.25, 0.55) * mix(smoothstep(far, 4, 16), 1, ease(time, HAULS.leaves - 0.25, 0.25));
}

/** The way they are going, as the deck lies. */
const heads = (angle: number) => [-cos(angle), -sin(angle)] as const;
/** Where it has hold of the edge that leads, in the deck's metres: the middle, until it comes down on the side of it where they are. */
function gripped(time: number, angle: number, at: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
  const [x, z] = heads(angle);
  const aside = 0.6 * (at.z * x - at.x * z) * ease(time, HAULS.slams - FALLS, 1);
  const [fromX, fromZ] = [-z * aside, x * aside];
  const rim = (way: number, from: number, half: number) => (abs(way) > 1e-3 ? (half - from * Math.sign(way)) / abs(way) : Infinity);
  const far = min(rim(x, fromX, FLOOR.maxX), rim(z, fromZ, FLOOR.maxZ));
  return out.set(fromX + x * far, 0, fromZ + z * far);
}
const reached = new THREE.Vector3();
/** The giant's face, in the deck's metres. */
export function faceAt(time: number, at: THREE.Vector3, skid: Skid, out: THREE.Vector3): THREE.Vector3 {
  const angle = skidded(time, skid);
  const [x, z] = heads(angle);
  gripped(time, angle, at, reached);
  const scale = size(at, reached);
  return out
    .set(x * 0.42, mix(0.1, 0.42, braced(time, at, reached)) + Math.max(0, leapt(time)), z * 0.42)
    .multiplyScalar(scale)
    .add(reached);
}

/** The headliner on the voyage: life size in the bow until the floor breaks, and from then on what pulls the raft and what stops it. */
export function buildFigurehead(performer: Performer, bow: THREE.Vector3) {
  const { group } = performer;
  const bones = ['handL', 'middle0L', 'handR', 'middle0R'].map((name) => group.getObjectByName(name)!);
  const [grip, held, one, other, spare] = Array.from({ length: 5 }, () => new THREE.Vector3());
  const palm = (hand: THREE.Object3D, knuckle: THREE.Object3D, out: THREE.Vector3) => hand.getWorldPosition(out).lerp(knuckle.getWorldPosition(spare), 0.75);
  return {
    /** Its face at any time, in the deck's metres. */
    face: (time: number, at: THREE.Vector3, skid: Skid, out: THREE.Vector3) => (time < HAULS.comes ? out.copy(bow).setY(1.6) : faceAt(time, at, skid, out)),
    /** `under` is where the piece of floor at a spot has got to. */
    show(cue: Cue, owner: Owner, skid: Skid, under: ((x: number, z: number) => THREE.Matrix4) | null) {
      const { time } = cue;
      if (time < HAULS.comes) {
        const since = time - HAULS.jumps;
        const k = clamp01(since / AIRBORNE);
        group.position.copy(bow);
        if (under) group.position.applyMatrix4(under(bow.x, bow.z));
        group.position.x -= 9 * k;
        if (since > 0) group.position.y += 7 * since - 17 * since * since;
        group.rotation.set(0, PI / 2, 0);
        group.scale.setScalar(1);
        performer.update(cue, { move: 'jump', was: 'groove', blend: ease(time, HAULS.jumps - 0.2, 0.25), energy: 0.8, gaze: owner.eye });
        return;
      }
      const angle = skidded(time, skid);
      const [wx, wz] = heads(angle);
      gripped(time, angle, owner.at, grip);
      const scale = size(owner.at, grip);
      const up = braced(time, owner.at, grip);
      grip.addScaledVector(spare.set(wx, 0, wz), -1.1);
      if (under) grip.applyMatrix4(under(grip.x, grip.z));
      const gone = time - HAULS.leaves;
      const come = pop(clamp01((time - HAULS.comes) / BRINGS));
      group.scale.setScalar(scale);
      group.rotation.set(0, atan2(-wx, -wz), 0);
      group.position.set(0, 0, 0);
      performer.update(cue, gone > 0 ? { move: 'soar', was: 'brace', blend: ease(time, HAULS.leaves, 0.3), energy: 0.8, gaze: owner.eye } : { move: 'brace', was: 'tow', blend: up, energy: 0.75, gaze: owner.eye });
      group.updateMatrixWorld(true);
      palm(bones[0], bones[1], one);
      palm(bones[2], bones[3], other);
      held.addVectors(one, other).multiplyScalar(0.5);
      group.position.copy(grip).sub(held);
      group.position.y += scale * (0.02 + mix(-1.5, 0, come) - 0.34 * ducked(time) + leapt(time));
      // Up, and away over the street.
      if (gone > 0) group.position.addScaledVector(spare.set(wx * 0.4, 1, wz * 0.4), 190 * gone * gone);
      group.updateMatrixWorld(true);
    },
  };
}
