import * as THREE from 'three';
import { footprint, wrap, type Deed, type Owner } from '../../concert/owner';
import { ease } from '../monuments/motion';
import { timeOfBar } from '../score';
import { clamp01 } from '../stage/kit';
import { LEVEL, local, world, type Frame, type Rubble } from './plan';
import { ON } from './times';

const { sin, cos, min, max, hypot, sqrt, PI } = Math;
const { clamp } = THREE.MathUtils;

export const TALLIES = 87;
/** Width and depth of a domino, against its height. */
export const SLAB = { width: 0.5, depth: 0.14 };
/** The last one, as tall as a house and thin enough to step up on. The rings of its 8 are open, that far up, and one of them comes down over the owner. */
export const LAST = { width: 7.6, height: 14, depth: 0.28, ring: { x: -1.72, half: 0.98, long: 1.45 }, rings: [7, 10.2] } as const;
/** Where somebody stands who has walked up to the first one, in the row's own metres. */
export const HOME = { x: 0, z: 1.7 };

/** The last one springs up between the owner and the rest, is struck on the bar, and is down half a bar later. */
export const COMES = timeOfBar(31.75);
export const STRUCK = timeOfBar(32);
/** From the first one's fall to the last one's, somebody who stands under it has this long to see it. */
const FIRST = ON.eighty - 0.1;

/** Out from the owner's hand to the left, across the far end, and back straight at them. */
const WAY = new THREE.CatmullRomCurve3(
  [
    [0, 0],
    [-1.6, -4.5],
    [-5, -11],
    [-7.5, -18.5],
    [-5.2, -26],
    [1.5, -30],
    [7.4, -28.6],
    [10.2, -23.4],
    [8.2, -17.9],
    [4.5, -14.7],
    [2.92, -10.16],
  ].map(([x, z]) => new THREE.Vector3(x, 0, z)),
);
WAY.arcLengthDivisions = 600;
/** The way the last one faces, and falls, for whoever watches the rest. */
const FACES = -0.1;
/** Radians somebody has to be looking away from all that for it to stand up in front of their eyes instead. */
const ASTRAY = 1.05;

/** Everybody but the last: where they stand if the owner does, and how much of the owner's own way they go along with. */
export const ROW = (() => {
  const count = TALLIES - 1;
  const heights = Array.from({ length: count }, (_, i) => 0.7 * 8.6 ** (i / (count - 1)));
  const pitch = (i: number) => 0.28 * heights[i] + 0.15;
  let [along, spent] = [0, 0];
  const stood = heights.map((height, i) => {
    const step = i ? (pitch(i - 1) + pitch(i)) / 2 : 0;
    along += step;
    // A tall one falls for longer, but reaches further: the wave gathers speed.
    spent += step / sqrt(height);
    return { height, along, spent };
  });
  return stood.map(({ height, along: at, spent: by }) => {
    const { x, z } = WAY.getPointAt(at / along);
    return { x, z, height, pull: ease(at / along, 0.12, 0.88), spent: by / spent };
  });
})();

export type Topple = { from: number; time: number };
/** When each one stands up. They run away from the owner's hand, and the fall runs after them. */
export const rises = (i: number) => (i < TALLIES - 1 ? FIRST + (i / TALLIES) * (COMES - 0.3 - FIRST) : COMES);
export const stands = (i: number, time: number) => ease(time, rises(i), i < TALLIES - 1 ? 0.45 : 0.36);
/** Seconds one takes to go over. */
export const falls = (i: number) => 0.3 + 0.03 * ROW[i].height;
/** When one starts to go over. */
export function tips({ from, time }: Topple, i: number) {
  if (i < from) return time + (from - i) * 0.035;
  const share = (ROW[i].spent - ROW[from].spent) / max(1e-6, 1 - ROW[from].spent);
  return max(rises(i) + 0.32, time + max(0.4, STRUCK - 0.2 - time) * share);
}
/** How far over a slab may lean on the next, which leans `next` itself with its front edge `gap` further on, before its head goes through it. */
const rests = (height: number, gap: number, deep: number, next: number) => next + Math.asin(clamp((gap * cos(next) - deep) / height, -0.9, 0.9));
/** How far over each of them is, in radians: it lies down on the next one, and the tallest on the last. */
export function leans(row: readonly Tally[], last: Frame, topple: Topple, time: number): number[] {
  const over = row.map((_, i) => (PI / 2) * clamp01((time - tips(topple, i)) / falls(i)) ** 2);
  let next: { x: number; z: number; deep: number; over: number } = { x: last.x, z: last.z, deep: LAST.depth, over: time < STRUCK ? 0 : comesDown(time) };
  for (let i = row.length - 1; i >= topple.from; i--) {
    const { x, z, height } = row[i];
    const deep = height * SLAB.depth;
    over[i] = min(over[i], max(0, rests(height, hypot(next.x - x, next.z - z) + (next.deep - deep) / 2, next.deep, next.over)));
    next = { x, z, deep, over: over[i] };
  }
  for (let i = 0; i < topple.from; i++) over[i] = min(over[i], 1.05);
  return over;
}
/** The last one rocks when it is struck, and then comes down faster and faster. */
export function comesDown(time: number) {
  const k = clamp01((time - STRUCK) / (ON.fallen - STRUCK));
  const down = time - ON.fallen;
  return (PI / 2) * k ** 2.6 + 0.02 * sin(k * 26) * (1 - k) ** 2 * k * 4 - (down > 0 ? 0.035 * Math.abs(sin(down * 13)) * Math.exp(-7 * down) : 0);
}

/** Once the last one is down the rest have nothing to lean on, and go into the ground one after another, or they would lie in front of the clock. */
export const sinks = (i: number, time: number) => ease(time, ON.fallen + 0.1 + ((TALLIES - 1 - i) / TALLIES) * 0.5, 0.6);

/** One of them, in the row's own metres, `yaw` turned so that it goes over along its own -z. */
export type Tally = Frame & { height: number };
type Asked = { site: Frame; owner: Owner; time: number; spared: Deed | undefined };
const [then, sooner] = [footprint(), footprint()];
const spot = new THREE.Vector3();
/** Where the owner looked, at a moment, to be going to be `lead` seconds after it, in the row's own metres. Null if they were never here. */
function bound({ site, owner, time }: Asked, when: number, lead: number, out: THREE.Vector3) {
  const at = min(time, when);
  const here = owner.trail.seen(at, then);
  const before = owner.trail.seen(at - 0.25, sooner);
  if (!here || !before) return null;
  return local(site, out.copy(here.at).addScaledVector(spot.subVectors(here.at, before.at), lead / 0.25)).setY(0);
}
/** The same, against where they were expected. */
const strays = (asked: Asked, when: number, out: THREE.Vector3) => {
  if (!bound(asked, when, 0.9, out)) return out.set(0, 0, 0);
  return out.set(out.x - HOME.x, 0, out.z - HOME.z);
};
/** The furthest the row bends after them, before its dominoes stand too far apart to reach each other. */
const BENDS = 17;
const off = new THREE.Vector3();

/** Everybody but the last, each put down for good where it belongs the moment it stands up. */
export function rowAt(asked: Asked, last: Frame): Tally[] {
  const { site } = asked;
  const found = ROW.map(({ x, z, height, pull }, i): Tally => {
    strays(asked, rises(i), off).clampLength(0, BENDS).multiplyScalar(pull);
    world(site, off.set(x + off.x, 0, z + off.z));
    local(site, off.setX(clamp(off.x, 5 - LEVEL, LEVEL - 5)));
    return { x: off.x, z: off.z, yaw: 0, height };
  });
  for (const [i, one] of found.entries()) {
    const next = found[i + 1] ?? last;
    one.yaw = Math.atan2(one.x - next.x, one.z - next.z);
  }
  return found;
}

/** Once it is plain where the owner will be, the last one makes for them, and it is on its way before it is over their head. */
const AIMS = STRUCK + 0.4;
/** How far from the middle of a ring somebody may stand and still not be touched. */
const SPARE = { x: LAST.ring.half - 0.55, z: LAST.ring.long - 0.65 };
/** The middle of the last one's foot. It faces along its own +z, and falls that way, so that the owner is in a ring of its 8 wherever they are by then. */
export function lastAt(asked: Asked, yaw = FACES): Frame {
  const { site, owner, time, spared } = asked;
  strays(asked, COMES, off);
  const [s, c] = [sin(yaw), cos(yaw)];
  const across: number = LAST.ring.x;
  const out = LAST.rings[1] + LAST.depth / 2;
  const at: Frame = { x: HOME.x + off.x - c * across - s * out, z: HOME.z + off.z + s * across - c * out, yaw };
  const sure = spared ? 1 : ease(time, AIMS, 0.42);
  if (sure <= 0 || !bound(asked, AIMS, 0.5, off)) return at;
  const { z: away } = local(at, off);
  const ring = LAST.rings[away > (LAST.rings[0] + LAST.rings[1]) / 2 + LAST.depth / 2 ? 1 : 0] + LAST.depth / 2;
  local(at, local(site, off.copy(spared?.at ?? owner.at)));
  const slide = off.set(off.x - clamp(off.x, across - SPARE.x, across + SPARE.x), 0, off.z - clamp(off.z, ring - SPARE.z, ring + SPARE.z)).multiplyScalar(sure);
  world(at, slide);
  return { x: slide.x, z: slide.z, yaw };
}
/** Which way it faces: where the rest of them come from, or wherever somebody looks who has turned their back on them, if there is level ground for it. */
export function faces(asked: Asked): number {
  const { site, owner, time } = asked;
  const seen = owner.trail.seen(min(time, COMES), then);
  const look = seen ? wrap(seen.yaw - site.yaw) : 0;
  if (Math.abs(look - FACES) < ASTRAY) return FACES;
  const foot = lastAt({ ...asked, time: min(time, COMES), spared: undefined }, look);
  const { x } = world(site, off.set(foot.x, 0, foot.z));
  return Math.abs(x) < LEVEL - 4 ? look : FACES;
}

/** What can be stood on and walked into of them. `gone` is the one that has just bowled the owner over. */
export function heap(row: readonly Tally[], over: readonly number[], last: Frame, topple: Topple, time: number, gone: number, out: Rubble) {
  for (const [i, { x, z, yaw, height }] of row.entries()) {
    const tipped = time - tips(topple, i);
    if (tipped < 0) out.box(x, z, (height * SLAB.width) / 2, (height * SLAB.depth) / 2, height * stands(i, time), { yaw });
    // Lying on one another they are a flight of steps, up to the tallest.
    // All of them stop being steps at once: one that sinks before the next would squeeze whoever is on it out to the side.
    if (tipped < falls(i) || i < topple.from || i === gone || time > ON.fallen + 0.1) continue;
    const head = height * (sin(over[i]) - 0.12);
    out.box(x - sin(yaw) * head, z - cos(yaw) * head, (height * SLAB.width) / 2, height * 0.14, height * (cos(over[i]) + SLAB.depth) * ease(tipped, falls(i), 0.3), { yaw });
  }
  if (time < COMES) return;
  const plate = (left: number, right: number, from: number, to: number) => {
    const [mx, mz] = [(left + right) / 2, (from + to) / 2 + LAST.depth / 2];
    const [s, c] = [sin(last.yaw), cos(last.yaw)];
    out.box(last.x + mx * c + mz * s, last.z - mx * s + mz * c, (right - left) / 2, (to - from) / 2, LAST.depth, { yaw: last.yaw });
  };
  const { ring, rings, width, height, depth } = LAST;
  if (time < STRUCK + 0.25) out.box(last.x, last.z, width / 2, depth / 2, height * stands(TALLIES - 1, time), { yaw: last.yaw });
  if (time < ON.fallen) return;
  const [left, right] = [ring.x - ring.half, ring.x + ring.half];
  plate(-width / 2, left, 0, height);
  plate(right, width / 2, 0, height);
  plate(left, right, 0, rings[0] - ring.long);
  plate(left, right, rings[0] + ring.long, rings[1] - ring.long);
  plate(left, right, rings[1] + ring.long, height);
}

/** The one that is about to land on somebody at `at`, in the row's own metres, or -1. */
export const lands = (row: readonly Tally[], topple: Topple, time: number, at: { x: number; y: number; z: number }) =>
  row.findIndex(({ x, z, yaw, height }, i) => {
    const tipped = time - tips(topple, i);
    if (i < topple.from || tipped < falls(i) * 0.7 || tipped > falls(i) || height < 1.2) return false;
    const [dx, dz] = [at.x - x, at.z - z];
    const [across, out] = [dx * cos(yaw) - dz * sin(yaw), -(dx * sin(yaw) + dz * cos(yaw))];
    return Math.abs(across) < height * 0.25 + 0.35 && out > 0 && out < height + 0.3 && at.y < height * 0.6;
  });

/** How near somebody is to one of them, for a hand or a shoulder: the first within `reach`, or -1. */
export const reached = (row: readonly Tally[], time: number, at: { x: number; z: number }, reach: number) =>
  row.findIndex(({ x, z, yaw, height }, i) => {
    if (stands(i, time) < 0.6) return false;
    const [dx, dz] = [at.x - x, at.z - z];
    return hypot(max(0, Math.abs(dx * cos(yaw) - dz * sin(yaw)) - height * 0.25), max(0, Math.abs(dx * sin(yaw) + dz * cos(yaw)) - height * 0.07)) < reach;
  });
