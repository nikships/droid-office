import * as THREE from 'three';
import type { Owner } from '../../../concert/owner';
import { CASTLE, markAt, TOP } from '../castle/shape';
import { timeOfBeat } from '../../score';
import { clamp01, mix } from '../../stage/kit';
import { ease } from '../../monuments/motion';
import { ON } from '../times';
import { CAR } from './car';

const { sin, cos, PI, hypot, max, min, atan2 } = Math;
const UP = new THREE.Vector3(0, 1, 0);

/** Off with a squeal as soon as they are in, and on the brakes as soon as it is through the school door. */
const GO = ON.sunlight + 0.03;
const BRAKES = timeOfBeat(230.1);
const [START, STOP] = [1.1, ON.parked - BRAKES];
/** Metres of road from the castle to where it parks, in front of the class. */
export const ROAD = { length: 158, half: 3.4, door: 146, floor: 5 };
const CRUISE = ROAD.length / (ON.parked - GO - START / 2 - STOP / 2);

/** How far along the road the car is. */
export function travel(time: number): number {
  const t = max(0, time - GO);
  if (t < START) return (CRUISE * t * t) / (2 * START);
  const left = max(0, ON.parked - time);
  if (left < STOP) return ROAD.length - (CRUISE * left * left) / (2 * STOP);
  return CRUISE * (t - START / 2);
}
export const speedAt = (time: number) => CRUISE * min(clamp01((time - GO) / START), clamp01((ON.parked - time) / STOP));

/** Where the road stops in the middle of nothing, and goes on. */
export const GAP = [travel(ON.leap), travel(ON.lands)] as const;
/** How steep the ramp is at its end. */
const LIP = 0.36;

/** Heights along the road, and how steep it is there. */
const HILLS: readonly (readonly [u: number, y: number, slope: number])[] = [
  [0, TOP, 0],
  [CASTLE.radius + 3, TOP, -0.1],
  [50, 3.6, 0],
  [GAP[0], 6.6, LIP],
  [GAP[1], 7.4, -LIP],
  [114, 4.2, 0],
  [ROAD.door - 4, ROAD.floor, 0],
  [400, ROAD.floor, 0],
];
function hill(u: number): number {
  let i = 0;
  while (i < HILLS.length - 2 && u >= HILLS[i + 1][0]) i++;
  const [[a, ya, sa], [b, yb, sb]] = [HILLS[i], HILLS[i + 1]];
  const d = b - a;
  const k = clamp01((u - a) / d);
  return (1 + 2 * k) * (1 - k) ** 2 * ya + k * (1 - k) ** 2 * d * sa + k * k * (3 - 2 * k) * yb + k * k * (k - 1) * d * sb;
}
const [BENDS, STRAIGHT] = [30, 138];
/** One bend to the left and one to the right, straight between them for the jump. */
const swerve = (u: number) => -9.5 * sin(2 * PI * clamp01((u - BENDS) / (STRAIGHT - BENDS))) * ease(u, BENDS, 14) * (1 - ease(u, STRAIGHT - 14, 14));

/** Where the car stood when they got in. */
export type From = { x: number; z: number };
/** Metres within which a road that starts anywhere in the castle has become the same road. */
export const JOINS = 52;
export function middle(u: number, from: From, out: THREE.Vector3): THREE.Vector3 {
  const share = 1 - ease(u, 0, JOINS);
  return out.set(swerve(u) + from.x * share, hill(u), -u + from.z * share);
}

const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
export type Frame = { at: THREE.Vector3; ahead: THREE.Vector3; up: THREE.Vector3; right: THREE.Vector3 };
export const frame = (): Frame => ({ at: new THREE.Vector3(), ahead: new THREE.Vector3(), up: new THREE.Vector3(), right: new THREE.Vector3() });
/** The road somewhere along it, leaning into its bends. */
export function roadAt(u: number, from: From, out: Frame): Frame {
  middle(u - 0.6, from, a);
  middle(u + 0.6, from, b);
  out.ahead.subVectors(b, a).normalize();
  middle(u - 7, from, a);
  middle(u, from, c);
  middle(u + 7, from, b);
  const turn = atan2(b.x - c.x, c.z - b.z) - atan2(c.x - a.x, a.z - c.z);
  const lean = THREE.MathUtils.clamp(turn * 1.5, -0.5, 0.5) * ease(u, 6, 16) * (1 - ease(u, ROAD.door - 12, 8));
  out.right.crossVectors(out.ahead, UP).normalize();
  out.up.crossVectors(out.right, out.ahead).normalize();
  out.up.multiplyScalar(cos(lean)).addScaledVector(out.right, sin(lean)).normalize();
  out.right.crossVectors(out.ahead, out.up).normalize();
  out.at.copy(c);
  return out;
}

/** Metres on the flat from a point to the middle of the road, as far as it lies over the castle. */
export function beside(from: From, x: number, z: number): number {
  let near = Infinity;
  for (let u = 0; u < JOINS; u += 2) {
    middle(u, from, a);
    near = min(near, hypot(a.x - x, a.z - z));
  }
  return near;
}
let crossed: { x: number; z: number; angle: number } | null = null;
/** Which way out of the castle the road goes, as an angle round it, 0 to -z. */
export function wayOut(from: From): number {
  if (crossed?.x === from.x && crossed.z === from.z) return crossed.angle;
  let u = 0;
  do middle((u += 0.5), from, a);
  while (hypot(a.x, a.z) < CASTLE.radius && u < JOINS);
  crossed = { ...from, angle: atan2(a.x, -a.z) };
  return crossed.angle;
}

/** Which side of them it stops on: 1 is their right as they face down the road. The one with more castle. */
export const kerbside = (owner: Owner) => (markAt(owner, ON.drive - 0.55).x > 0 ? -1 : 1);
const INSIDE = CASTLE.radius - 3.4;
/** Where the car comes to a stop for them: with its back seat beside wherever they are, and inside the wall. */
export function kerb(owner: Owner): From {
  const x = THREE.MathUtils.clamp(owner.at.x + kerbside(owner) * 2.7, -INSIDE + 5, INSIDE - 5);
  const most = Math.sqrt(INSIDE * INSIDE - x * x);
  return { x, z: THREE.MathUtils.clamp(owner.at.z + CAR.seat, -most, most) };
}
/** Where the car stood, once they are in it, or null. */
export function boarded(owner: Owner): From | null {
  const deed = owner.deeds.last('aboard');
  return deed ? { x: deed.at.x, z: deed.at.z } : null;
}

export type Pose = Frame & { u: number };
const pose: Pose = { ...frame(), u: 0 };
/** The car, over the wall in two hops and round in front of them, and then wherever the road is. */
export function carAt(owner: Owner, time: number, floor: number): Pose {
  const from = boarded(owner) ?? kerb(owner);
  pose.u = travel(time);
  roadAt(pose.u, from, pose);
  if (time >= ON.aboard) return pose;
  const k = clamp01((time - ON.drive + 0.55) / (ON.aboard - 0.12 - ON.drive + 0.55));
  const left = (1 - k) ** 2;
  const side = kerbside(owner);
  const spin = 2.4 * left * side;
  pose.at.set(from.x + 34 * side * left * sin(0.5 + left), floor + 0, from.z + 40 * left);
  // One long hop that clears the wall, and a short one.
  pose.at.y += k < 0.55 ? mix(-6, 0, k / 0.55) + 36 * (k / 0.55) * (1 - k / 0.55) : 5 * ((k - 0.55) / 0.3) * max(0, 1 - (k - 0.55) / 0.3);
  pose.ahead.set(-sin(spin), 0, -cos(spin));
  pose.up.copy(UP);
  pose.right.crossVectors(pose.ahead, UP).normalize();
  return pose;
}
