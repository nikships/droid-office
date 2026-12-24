import * as THREE from 'three';
import { FLOOR, GLASS_ROOM, LOFT, STAIRS } from '../../../../shared/layout';
import { markFor } from '../desk/ground';
import { SMALL, toOffice, TURNED } from '../desk/place';
import { ramp, timeOfBar } from '../score';

/** The arrow takes the owner by the scruff, swings them up under the open roof and sets them down on their own desk. */
export const LIFT = { up: timeOfBar(3.5), dive: timeOfBar(4.12), land: timeOfBar(5) } as const;
/** The last moment there is still a way to go that somebody could be said to be facing. */
export const HEADED = LIFT.land - 0.2;
/** On a key of their own keyboard, in the metres of the office. */
export const landing = (yaw: number) =>
  markFor(yaw - TURNED)
    .at.clone()
    .applyMatrix4(toOffice);
/** Somebody as it takes hold of them: where they stood, and the way they were looking. */
export type Taken = { at: THREE.Vector3; yaw: number };

const p = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
/**
 * Nobody's head is turned for them, so they are swung round until the desk is in front of them and flown at it the way they look already.
 * All of these go between two of the mullions of the loft, with its glass out. The second row is for whoever is up there already.
 */
const APPROACH = {
  south: [[p(14.25, 4.75, 3.4)], [p(14.25, 4.5, 8.5)]],
  east: [[p(7, 4.9, 8)], [p(10.2, 4.7, 9.4)]],
  west: [[p(15.75, 4.8, 7.1), p(17.1, 5, 9.2)], [p(17, 4.8, 9.6)]],
  north: [[p(12.75, 4.8, 7), p(12.3, 5.2, 10.8), p(14, 5.3, 12.4)], [p(14, 5, 12.4)]],
} as const;
function approach(yaw: number, upstairs: boolean): readonly THREE.Vector3[] {
  const [x, z] = [-Math.sin(yaw), -Math.cos(yaw)];
  const from = Math.abs(x) > Math.abs(z) ? (x > 0 ? 'east' : 'west') : z > 0 ? 'south' : 'north';
  return APPROACH[from][upstairs ? 1 : 0];
}
/** The last of the way is travelled at a steady number of their own heights a second, however small they have become. */
const DIVE = 7.4;
const SHRINK = -Math.log(SMALL);
const SETTLE = 0.3;

/** How tall they are at a moment, against the size they walk about the office. */
export function sizeAt(time: number): number {
  const k = THREE.MathUtils.clamp((time - LIFT.dive) / (LIFT.land - LIFT.dive), 0, 1);
  const eased = k < SETTLE ? (k * k) / (2 * SETTLE) : k - SETTLE / 2;
  return Math.exp((-SHRINK * eased) / (1 - SETTLE / 2));
}

/** The way from wherever they stand: out from under the loft if they are under it, and round no more corners than that. */
function route(from: THREE.Vector3, yaw: number): THREE.CatmullRomCurve3 {
  const points = [from.clone()];
  const upstairs = from.y > LOFT.y - 0.5 && from.x > LOFT.minX - 0.5 && from.z > LOFT.minZ - 0.5;
  const on = approach(yaw, upstairs);
  if (!upstairs) {
    const under = from.y < LOFT.y - 0.3 && from.x > STAIRS.fromX && from.z > LOFT.minZ - 0.6 && from.z < FLOOR.maxZ;
    if (under) {
      const door = from.x > GLASS_ROOM.minX && from.z > GLASS_ROOM.minZ ? (GLASS_ROOM.door.x0 + GLASS_ROOM.door.x1) / 2 : from.x;
      points.push(new THREE.Vector3(door, Math.max(0.35, from.y), LOFT.minZ + 0.2), new THREE.Vector3(door, 1.2, LOFT.minZ - 1.4));
    }
    const last = points[points.length - 1];
    points.push(new THREE.Vector3(THREE.MathUtils.lerp(last.x, on[0].x, 0.5), Math.max(last.y + 2.2, 3.9), THREE.MathUtils.lerp(last.z, on[0].z, 0.6)));
  }
  points.push(...on, landing(yaw));
  const curve = new THREE.CatmullRomCurve3(points, false, 'centripetal');
  curve.arcLengthDivisions = 160;
  return curve;
}

const kept = { at: new THREE.Vector3(NaN), yaw: 0, curve: null as THREE.CatmullRomCurve3 | null };
/** Where somebody it took hold of is now. */
export function carried({ at, yaw }: Taken, time: number, out: THREE.Vector3): THREE.Vector3 {
  if (!kept.curve || !kept.at.equals(at) || kept.yaw !== yaw) {
    kept.curve = route(at, yaw);
    kept.at.copy(at);
    kept.yaw = yaw;
  }
  const length = kept.curve.getLength();
  const dive = Math.min(DIVE, length * 0.75);
  const near = (dive * (sizeAt(time) - SMALL)) / (1 - SMALL);
  const far = (length - dive) * (1 - ramp(time, LIFT.up, LIFT.dive + 0.42));
  return kept.curve.getPointAt(THREE.MathUtils.clamp(1 - (near + far) / length, 0, 1), out);
}
