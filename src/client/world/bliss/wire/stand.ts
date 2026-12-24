import * as THREE from 'three';
import { footprint, type Owner } from '../../concert/owner';
import type { Cue } from '../score';
import { ramp } from '../score';
import { long, POINTS } from './bend';

/** Where a drawing stands: its middle, and the way it faces, with 0 facing somebody who looks along -z. */
export type Stand = { x: number; z: number; yaw: number };

const print = footprint();
/** Where the owner was at a moment, or as near to it as anybody knows. */
export function whereabouts({ trail }: Owner, time: number, otherwise: Stand): Stand {
  const step = trail.when(time, print) ?? trail.steps[0];
  return step ? { x: step.at.x, z: step.at.z, yaw: step.yaw } : otherwise;
}

/** A stand that puts the drawing's own point (x, z) where somebody is, facing them. */
export function before({ x, z, yaw }: Stand, own: readonly [x: number, z: number]): Stand {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return { x: x - own[0] * c - own[1] * s, z: z + own[0] * s - own[1] * c, yaw };
}

/** From one stand to another, turning the short way. */
export function shift(a: Stand, b: Stand, k: number): Stand {
  const turn = Math.atan2(Math.sin(b.yaw - a.yaw), Math.cos(b.yaw - a.yaw));
  return { x: a.x + (b.x - a.x) * k, z: a.z + (b.z - a.z) * k, yaw: a.yaw + turn * k };
}

const STEP = 1 / 30;
/**
 * A drawing that will not be looked away from. It stays where it was put, `away` metres off, while it is in view, and
 * slides round after somebody who turns their back or walks off. Worked out afresh from their trail each time.
 */
export function attend(owner: Owner, first: Stand, own: readonly [x: number, z: number], since: number, until: number): Stand {
  let stand = before(first, own);
  if (!owner.trail.steps.length) return stand;
  for (let time = since + STEP; time <= until; time += STEP) {
    const { x, z, yaw } = whereabouts(owner, time, first);
    const wanted = before({ x, z, yaw }, own);
    const dx = stand.x - x;
    const dz = stand.z - z;
    const off = Math.abs(Math.atan2(Math.sin(Math.atan2(-dx, -dz) - yaw), Math.cos(Math.atan2(-dx, -dz) - yaw)));
    const far = Math.abs(Math.hypot(dx, dz) - Math.hypot(...own));
    const pull = Math.max(ramp(off, 0.35, 1), ramp(far, 1.5, 4));
    stand = shift(stand, wanted, 1 - Math.exp(-STEP * 9 * pull));
    const face = Math.atan2(x - stand.x, z - stand.z);
    stand = shift(stand, { ...stand, yaw: face }, 1 - Math.exp(-STEP * 5));
  }
  return stand;
}

export const matrixOf = ({ x, z, yaw }: Stand, out: THREE.Matrix4) => out.makeRotationY(yaw).setPosition(x, 0, z);

/** Past this far from the middle, what is left of the wire curls round behind the owner instead of running off. */
const STRAIGHT = 3.5;
const ROUND = 7.2;
/** How far round each end goes before it turns back on itself, in radians, and how much further out it comes back. */
const HALF = 3.5;
const FOLD = 0.9;
/** How close the wire comes to somebody before it bends out of their way. */
const ROOM = 0.42;

/**
 * Takes a drawing out of its own flat space and puts it in the room with somebody: its loose ends run round behind
 * them, it leans to where they are, hops when they jump, and gives way where they walk through it. `nervous` is how high,
 * in metres, the loose ends hump up as they creep.
 */
export function settle(places: Float32Array, stand: Stand, owner: Owner, cue: Cue, nervous: number, attention: number) {
  const c = Math.cos(stand.yaw);
  const s = Math.sin(stand.yaw);
  const { at, size } = owner;
  // The owner in the drawing's own axes.
  const ox = (at.x - stand.x) * c - (at.z - stand.z) * s;
  const oz = (at.x - stand.x) * s + (at.z - stand.z) * c;
  const far = Math.hypot(ox, oz) || 1;
  const lean = (attention * 0.07 * Math.min(1, far / 2)) / far;
  const hops = [...owner.deeds.log].filter(({ kind, time }) => (kind === 'jump' || kind === 'land') && cue.time - time < 1.4);
  for (let i = 0; i < POINTS; i++) {
    let x = places[i * 3];
    let y = places[i * 3 + 1];
    let z = places[i * 3 + 2];
    const over = Math.abs(x) - STRAIGHT;
    if (over > 0) {
      const side = Math.sign(x);
      const laps = over / ROUND / HALF;
      const lap = Math.floor(laps);
      const a = HALF * (lap % 2 ? lap + 1 - laps : laps - lap);
      const r = ROUND + FOLD * (lap + ramp(laps - lap, 0.95, 1));
      x = side * (STRAIGHT + Math.sin(a) * r);
      z += ROUND - Math.cos(a) * r;
      if (nervous) y += nervous * Math.max(0, Math.sin(over * 1.15 - cue.time * 7)) ** 2 * Math.min(1, over / 3);
    }
    x += ox * lean * y * y * 0.5;
    z += oz * lean * y * y * 0.5;
    for (const { kind, time, at: from, strength } of hops) {
      const away = long(x - ((from.x - stand.x) * c - (from.z - stand.z) * s), z - ((from.x - stand.x) * s + (from.z - stand.z) * c));
      const late = cue.time - time - away / 16;
      if (late <= 0) continue;
      const high = kind === 'jump' ? 0.42 : Math.min(0.3, strength * 0.03);
      y += (cue.soft ? 0.3 : 1) * high * Math.exp(-3.4 * late) * Math.abs(Math.sin(late * 9)) * Math.exp(-away * 0.09);
    }
    const dx = x - ox;
    const dz = z - oz;
    const near = long(dx, dz);
    const above = y - at.y;
    if (near < 1.4 && above > -0.2 && above < 1.9 * size) {
      const give = ROOM * size * Math.exp(-((near / 0.75) ** 2)) * ramp(above, -0.2, 0.25);
      const k = near > 1e-3 ? (long(near, give) - near) / near : 0;
      x += dx * k;
      z += dz * k;
    }
    places[i * 3] = stand.x + x * c + z * s;
    places[i * 3 + 1] = y;
    places[i * 3 + 2] = stand.z - x * s + z * c;
  }
}

/** Where along the wire, 0 to 1, somebody's body is against it, or null. */
export function touching(places: Float32Array, { at, size }: Owner): number | null {
  let best = 0.6 * size;
  let where: number | null = null;
  for (let i = 0; i < POINTS; i += 5) {
    const y = places[i * 3 + 1] - at.y;
    if (y < 0.16 * size || y > 1.7 * size) continue;
    const near = long(places[i * 3] - at.x, places[i * 3 + 2] - at.z);
    if (near < best) {
      best = near;
      where = i / (POINTS - 1);
    }
  }
  return where;
}

const point = new THREE.Vector3();
/** Where along the wire somebody is looking, 0 to 1, or null when they look past it. */
export function pointedAt(places: Float32Array, { eye, ahead, size }: Owner): number | null {
  let best = 0.05;
  let where: number | null = null;
  for (let i = 0; i < POINTS; i += 5) {
    point.fromArray(places, i * 3).sub(eye);
    const along = point.dot(ahead);
    if (along < 0.3 * size || along > 26 * size) continue;
    const off = Math.sqrt(Math.max(0, point.lengthSq() - along * along)) / (along + 2 * size);
    if (off < best) {
      best = off;
      where = i / (POINTS - 1);
    }
  }
  return where;
}
