import * as THREE from 'three';
import { wrap, type Owner } from '../../../concert/owner';
import type { Solid } from '../../../concert/venue';
import { ease } from '../../monuments/motion';
import { beatAt, timeOfBeat } from '../../score';
import { clamp01, mix } from '../../stage/kit';
import { BED, GRAVITY } from '../bed/shape';
import { CLOCK, ON } from '../times';

const { sin, cos, PI, hypot, min, max, exp, abs, ceil } = Math;

/** The night table beside the pillows, as big against the bed as a night table is. */
export const STAND = { x: BED.x + 36.6, z: BED.z - 17, top: 12.4, wide: 8.4, deep: 7.2 };
/** Where they come down on it. */
export const SPOT = new THREE.Vector3(STAND.x, STAND.top, STAND.z);
/** The lampshade over that, open at the top, which is the way in. Heights are over the table. */
export const SHADE = { low: 5.2, high: 8.4, wide: 4.6, narrow: 3 };
/** When they drop through it. */
export const THROUGH = ON.table - 0.4;

/** What lies about on the table, from the middle of it. */
/** The pill lies with its side to them. */
export const PILL = { x: -5.3, z: 4.3, yaw: -0.89, long: 1.35, round: 1.05 };
export const GLASS = { x: 5.8, z: 4.6, round: 1.45, high: 3.9 };
export const BOOK = { x: -5.3, z: -4.5, yaw: -0.25, half: [2.5, 1.85], high: 0.95 } as const;
export const BASE = { x: 6, z: -4.8, round: 1.35, high: 1.6 };

/** Off the mattress on the last throw and down through the lampshade, wherever they were. The way there is slower the nearer it gets, so that the end of it is straight down. */
export function flown(from: THREE.Vector3, to: THREE.Vector3, time: number, out: THREE.Vector3, late = 0): THREE.Vector3 {
  const whole = ON.table - ON.throws[3];
  const t = min(whole, max(0, time - late - ON.throws[3]));
  const up = (to.y - from.y) / whole + (GRAVITY * whole) / 2;
  const share = 1 - (1 - t / whole) ** 2;
  return out.set(mix(from.x, to.x, share), from.y + up * t - (GRAVITY / 2) * t * t, mix(from.z, to.z, share));
}
export const NOWHERE = new THREE.Vector3(BED.x, BED.top + 0.3, BED.z + 12);
/** Where the last throw took them from. */
export const thrownFrom = (owner: Owner) => owner.deeds.last('away')?.at ?? NOWHERE;

/** Metres between them and whoever clocks in for them. */
const APART = 3.4;
/** The way from somebody on the table to a place in the middle of it for the clock: where they look, or as near to that as there is table. */
function facing(at: THREE.Vector3, yaw: number): number {
  const [x, z] = [at.x - STAND.x, at.z - STAND.z];
  for (let turn = 0; turn < PI; turn += 0.12) for (const side of [turn, -turn]) if (hypot(x - sin(yaw + side) * APART, z - cos(yaw + side) * APART) < 3.9) return yaw + side;
  return yaw;
}
export type Desk = { at: THREE.Vector3; yaw: number };
const desk: Desk = { at: new THREE.Vector3(), yaw: 0 };
/** The clock and its droid: in front of them, and round to wherever they turn. */
export function deskAt(owner: Owner, time: number): Desk | null {
  if (time < CLOCK) return null;
  const turns = owner.deeds.all('clock');
  const [last, before] = [turns.at(-1), turns.at(-2) ?? turns.at(-1)];
  const [now, old] = [last, before].map((deed) => {
    const at = deed && deed.time > ON.table ? deed.at : SPOT;
    return { at, yaw: facing(at, deed?.strength ?? 0) };
  });
  const round = ease(time, last?.time ?? 0, 0.6);
  desk.yaw = old.yaw + wrap(now.yaw - old.yaw) * round;
  desk.at.set(mix(old.at.x, now.at.x, round) - sin(desk.yaw) * APART, STAND.top, mix(old.at.z, now.at.z, round) - cos(desk.yaw) * APART);
  return desk;
}
/** Whether they have turned or walked so far that it has to come round again. */
export function strayed({ deeds, at, yaw }: Owner, time: number): boolean {
  const last = deeds.last('clock');
  if (!last) return true;
  if (time - last.time < 0.6) return false;
  return abs(wrap(yaw - last.strength)) > 0.55 || (time > ON.table + 0.2 && hypot(at.x - last.at.x, at.z - last.at.z) > 1.8);
}

/** The knob on the end of the lamp's cord hangs by their right hand. */
export const CORD = { round: 1.4, knob: 1.12, top: 5.6 };
export function knobAt(desk: Desk, out: THREE.Vector3): THREE.Vector3 {
  const angle = desk.yaw - 0.52;
  return out.set(STAND.x - sin(angle) * CORD.round, STAND.top + CORD.knob, STAND.z - cos(angle) * CORD.round);
}

/** From here on the light stays out. */
const LATE = timeOfBeat(259.6);
export type Lamp = {
  lit: boolean;
  /** When it goes out for good. */
  gone: number;
  /** When the droid claps its hands for it, or null if it does not have to. */
  claps: number | null;
};
/** The owner can pull the cord. Too early, and the droid claps the light on again. Otherwise it is out, and if nobody pulls, the droid claps it out. */
export function lampAt({ deeds }: Owner, time: number): Lamp {
  const pulls = deeds.all('cord');
  const early = pulls.findLast((pull) => pull.time < LATE);
  const last = pulls.find((pull) => pull.time >= LATE && pull.time < ON.cord);
  const again = early ? timeOfBeat(ceil(2 * beatAt(early.time) + 0.9) / 2) : 0;
  const gone = last?.time ?? ON.cord;
  return { lit: time < gone && time >= again, gone, claps: early && time < again + 0.2 ? again : last ? null : ON.cord };
}

/** How hard the table was landed on, and how far that still throws up what lies on it, `late` seconds further away. */
export function jolt({ deeds }: Owner, time: number, late = 0): number {
  const stamp = deeds.last('stamp');
  if (!stamp) return 0;
  const age = time - stamp.time - late;
  return age < 0 ? 0 : clamp01(stamp.strength / 24) * exp(-6.5 * age) * abs(sin(age * 13));
}

const lies = ({ x, z }: { x: number; z: number }, high: number) => ({ x: STAND.x + x, z: STAND.z + z, top: STAND.top + high });
const [worker, clock]: Solid[] = [
  { x: 0, z: 0, radius: 1.15, top: STAND.top + 2.4 },
  { x: 0, z: 0, radius: 0.8, top: STAND.top + 2.4 },
];
const solids: Solid[] = [
  { ...lies(PILL, 2 * PILL.round), half: [PILL.long + PILL.round * 0.8, PILL.round * 0.8], yaw: PILL.yaw, bounce: 0.9 },
  { ...lies(GLASS, GLASS.high), radius: GLASS.round, footing: 'glass' },
  { ...lies(BOOK, BOOK.high), half: BOOK.half, yaw: BOOK.yaw },
  { ...lies(BASE, BASE.high), radius: BASE.round },
  worker,
  clock,
];
/** What can be bumped into, climbed and bounced on. */
export function furniture({ at, yaw }: Desk): Solid[] {
  Object.assign(worker, { x: at.x, z: at.z });
  Object.assign(clock, { x: at.x + cos(yaw) * 1.15, z: at.z - sin(yaw) * 1.15 });
  return solids;
}

/** How far over the place given for them somebody who sits has their hips. */
export const HIPS = 0.5;
/** Where each of their friends sits: two on the pill, one on the book, one by the glass. */
export const PERCHES = [
  { x: PILL.x - 0.75, y: 2 * PILL.round, z: PILL.z - 0.92, sits: true },
  { x: BOOK.x + 0.4, y: BOOK.high, z: BOOK.z + 0.9, sits: true },
  { x: PILL.x + 0.75, y: 2 * PILL.round, z: PILL.z + 0.92, sits: true },
  { x: GLASS.x - 2.4, y: 0, z: GLASS.z + 0.9, sits: false },
].map(({ x, y, z, sits }) => ({ at: new THREE.Vector3(STAND.x + x, STAND.top + y - (sits ? HIPS : 0), STAND.z + z), sits }));

export const onStand = (x: number, z: number, room = 0) => abs(x - STAND.x) < STAND.wide + room && abs(z - STAND.z) < STAND.deep + room;
