import * as THREE from 'three';
import { BALCONY, BALCONY_DOOR, FLOOR, LOFT, STAIRS } from '../../../../shared/layout';
import { route } from '../../../../shared/nav';
import type { Deed, Owner } from '../../concert/owner';
import type { Venue } from '../../concert/venue';
import { clamp01 } from '../../whitepill/stage/kit';
import { timeOfBar } from '../score';

/** The way home for whoever lets the door do the walking: in from the balcony, up the stairs of the loft, to where their own desk is in front of them. */
const WAY = new THREE.CatmullRomCurve3(
  (
    [
      [-3.4, 0, 13.85],
      [-3.1, 0, 12.75],
      [-1.5, 0, 12.1],
      [2.9, 0, 12.1],
      [6, 1.5, 12.1],
      [9, 3, 12.1],
      [11.4, 3, 12.1],
      [13.2, 3, 12.15],
    ] as const
  ).map((at) => new THREE.Vector3(...at)),
  false,
  'centripetal',
);
/** It sets off gently and stops gently: shares of the time either takes. */
const [OFF, STOP] = [0.2, 0.3];
const START = timeOfBar(93);
const LASTS = 4.7;

type Way = { curve: THREE.Curve<THREE.Vector3>; from: number; lasts: number };
const FIRST: Way = { curve: WAY, from: START, lasts: LASTS };
/** The foot of the stairs, and the rest of the way from there. */
const FOOT = [1.9, 12.1] as const;
const CLIMB = WAY.points.slice(3);
/** In through the door, for whoever went back out on the balcony. */
const INSIDE = [new THREE.Vector3(BALCONY_DOOR.u, 0, BALCONY.minZ + 0.4), new THREE.Vector3(BALCONY_DOOR.u + 0.3, 0, FLOOR.maxZ - 0.8)] as const;
/** Metres a second they are carried at, and at most when there is not much time left. */
const [EASY, BRISK] = [5, 6.5];
/** When they had better be there, and when it is no use any more: the grass on their desk is nearly up. */
const DUE = 175.2;
const LATE = 176.6;

/** The way to their own desk from anywhere in the office, or undefined if it would take too long. */
export function wayFrom(at: THREE.Vector3, time: number): Way | undefined {
  const points = [at.clone()];
  const climbing = at.x > STAIRS.fromX && at.z > STAIRS.minZ - 0.1 && at.y > 0.05;
  if (at.y > LOFT.y - 0.3) points.push(CLIMB[CLIMB.length - 1]);
  else if (climbing) points.push(...CLIMB.filter(({ x }) => x > at.x + 0.3));
  else {
    if (at.z > FLOOR.maxZ - 0.2) points.push(...INSIDE);
    const { x, z } = points[points.length - 1];
    for (const [px, pz] of route([x, z], [...FOOT]).slice(1)) points.push(new THREE.Vector3(px, 0, pz));
    points.push(...CLIMB);
  }
  const curve = new THREE.CatmullRomCurve3(
    points.filter((point, i) => !i || point.distanceTo(points[i - 1]) > 0.2),
    false,
    'centripetal',
  );
  const length = curve.getLength();
  if (time + length / BRISK > LATE) return undefined;
  return { curve, from: time, lasts: Math.max(1.2, length / BRISK, Math.min(length / EASY, DUE - time)) };
}
const found = new WeakMap<Deed, Way | undefined>();
/** The one they are on: the first, another from wherever their keys came to rest, or none while they walk by themselves. */
function taken({ deeds }: Owner) {
  const last = deeds.log.findLast(({ kind }) => kind === 'walks' || kind === 'rests');
  if (!last) return FIRST;
  if (last.kind === 'walks') return undefined;
  if (!found.has(last)) found.set(last, wayFrom(last.at, last.time));
  return found.get(last);
}
const along = ({ curve, from, lasts }: Way, time: number, out: THREE.Vector3) => curve.getPointAt(eased(clamp01((time - from) / lasts)), out);

/** Share of the way behind them after a share of the time. */
function eased(k: number) {
  const top = 1 / (1 - (OFF + STOP) / 2);
  if (k < OFF) return (top * k * k) / (2 * OFF);
  if (k < 1 - STOP) return top * (k - OFF / 2);
  return 1 - (top * (1 - k) ** 2) / (2 * STOP);
}

export const wayIn = {
  /** They face the desks as they come in, and their own desk when they get there. */
  yaw: 0,
  at: (time: number, out: THREE.Vector3) => along(FIRST, time, out),
  /** What carries them, or undefined once they walk by themselves or have arrived. */
  drift(time: number, owner: Owner): Venue['drift'] {
    const way = taken(owner);
    if (!way || time <= way.from || time >= way.from + way.lasts) return undefined;
    along(way, time + 0.01, ahead)
      .sub(along(way, time - 0.01, behind))
      .divideScalar(0.02);
    // Whatever they brush against on the way must not leave them standing beside it.
    if (way !== FIRST) ahead.addScaledVector(along(way, time, behind).sub(owner.at).clampLength(0, 1.5), 2.5);
    return ahead.setY(0);
  },
};
/** Metres from the middle of somebody to whatever they lean against. */
const ROOM = 0.35;
/** The show ends in the office, so for as long as it lasts nobody gets over the railing of the balcony. */
export function indoors(at: THREE.Vector3) {
  const { minX, maxX } = at.z > FLOOR.maxZ ? BALCONY : FLOOR;
  at.x = THREE.MathUtils.clamp(at.x, minX + ROOM, maxX - ROOM);
  at.y = Math.max(0, at.y);
  at.z = THREE.MathUtils.clamp(at.z, FLOOR.minZ + ROOM, BALCONY.maxZ - ROOM);
}
const ahead = new THREE.Vector3();
const behind = new THREE.Vector3();

/**
 * The balcony stands out in the open, so the country outside the windows goes all the way round it, and hides the
 * street. The pane in its door goes, or nobody could come in by it.
 */
export function openBalcony(panes: THREE.Group) {
  const pane = panes.children.find(({ position }) => position.x === BALCONY_DOOR.u && position.z > 0) as THREE.Mesh;
  const country = new THREE.Mesh(new THREE.SphereGeometry(1, 64, 40), pane.material);
  country.position.set(0, 0, 2);
  country.scale.set(32, 16, 17);
  country.renderOrder = -10;
  pane.removeFromParent();
  panes.add(country);
}
