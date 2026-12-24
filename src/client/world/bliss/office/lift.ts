import * as THREE from 'three';
import { FLOOR, GLASS_ROOM, LOFT, STAIRS } from '../../../../shared/layout';
import { CAPS, KEY_TOP, SMALL, SPACE, toOffice } from '../desk/place';
import { ramp, timeOfBar } from '../score';

/** The arrow takes the owner by the scruff, swings them up under the open roof and sets them down on their own desk. */
export const LIFT = { up: timeOfBar(3.5), dive: timeOfBar(4.12), land: timeOfBar(5) } as const;
/** The last moment there is still a way to go that somebody could be said to be facing. */
export const HEADED = LIFT.land - 0.2;
/** On the space bar of the keyboard, in the metres of the office. */
export const LANDING = new THREE.Vector3(CAPS[SPACE].x + 0.6, KEY_TOP, CAPS[SPACE].z).applyMatrix4(toOffice);

/** Between two of the mullions of the loft, with its glass out, and high enough to see what is coming. */
const OVER = new THREE.Vector3(14.25, 4.75, 3.4);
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
function route(from: THREE.Vector3): THREE.CatmullRomCurve3 {
  const points = [from.clone()];
  const upstairs = from.y > LOFT.y - 0.5 && from.x > LOFT.minX - 0.5 && from.z > LOFT.minZ - 0.5;
  if (upstairs) points.push(new THREE.Vector3((from.x + LANDING.x) / 2, LOFT.y + 1.1, (from.z + LANDING.z) / 2));
  else {
    const under = from.y < LOFT.y - 0.3 && from.x > STAIRS.fromX && from.z > LOFT.minZ - 0.6 && from.z < FLOOR.maxZ;
    if (under) {
      const door = from.x > GLASS_ROOM.minX && from.z > GLASS_ROOM.minZ ? (GLASS_ROOM.door.x0 + GLASS_ROOM.door.x1) / 2 : from.x;
      points.push(new THREE.Vector3(door, Math.max(0.35, from.y), LOFT.minZ + 0.2), new THREE.Vector3(door, 1.2, LOFT.minZ - 1.4));
    }
    const last = points[points.length - 1];
    points.push(new THREE.Vector3(THREE.MathUtils.lerp(last.x, OVER.x, 0.5), Math.max(last.y + 2.2, 3.9), THREE.MathUtils.lerp(last.z, OVER.z, 0.6)), OVER);
  }
  points.push(LANDING);
  const curve = new THREE.CatmullRomCurve3(points, false, 'centripetal');
  curve.arcLengthDivisions = 160;
  return curve;
}

const kept = { from: new THREE.Vector3(NaN), curve: null as THREE.CatmullRomCurve3 | null };
/** Where somebody who was at `from` when it took hold of them is now. */
export function carried(from: THREE.Vector3, time: number, out: THREE.Vector3): THREE.Vector3 {
  if (!kept.curve || !kept.from.equals(from)) {
    kept.curve = route(from);
    kept.from.copy(from);
  }
  const length = kept.curve.getLength();
  const dive = Math.min(DIVE, length * 0.75);
  const near = (dive * (sizeAt(time) - SMALL)) / (1 - SMALL);
  const far = (length - dive) * (1 - ramp(time, LIFT.up, LIFT.dive + 0.42));
  return kept.curve.getPointAt(THREE.MathUtils.clamp(1 - (near + far) / length, 0, 1), out);
}
