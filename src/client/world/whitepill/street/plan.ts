import * as THREE from 'three';
import type { Owner } from '../../concert/owner';
import type { Solid } from '../../concert/venue';
import { timeOfBar } from '../score';
import { ON } from './times';

export type StopName = 'race' | 'zero' | 'years' | 'paradise' | 'cup' | 'dominoes' | 'clock';
type Disc = { x: number; z: number; r: number };

/** Where a monument stands. Its own +z looks back at whoever it was put up for. */
export type Frame = { x: number; z: number; yaw: number };

type Stop = {
  name: StopName;
  /** When it looks for a site, and the word it has to be ready for. */
  call: number;
  word: number;
  /** When whoever it is for ought to have come up to it, if that is later: they may well walk on through the line. */
  until?: number;
  /** Metres in front of the owner on that word. */
  away: number;
  /** Radians to the left of where they are looking that it would rather stand, so the street winds. */
  bend?: number;
  /** It is too big to stand just anywhere, but it always starts right in front of their eyes. */
  starts?: true;
  /** Metres across, for the owner's friends to keep clear. */
  wide: number;
  /** What it covers, in its own metres. */
  covers: readonly Disc[];
  /** More ground it only wants the wheat off. */
  clears?: readonly Disc[];
  /** Where it stands for somebody who walks straight on, or who joins the song after it went up. */
  usual: Frame;
  /** Where somebody stands who joins the song at it. */
  from: number;
};

const line = (from: number, to: number, r: number, count: number): Disc[] => Array.from({ length: count }, (_, i) => ({ x: 0, z: from + ((to - from) * i) / (count - 1), r }));
export const GOAL_AWAY = 55;
/** The ground the dominoes run round, and all of the ground inside. */
const LOOP: readonly Disc[] = [
  { x: -5, z: -10, r: 6 },
  { x: 5, z: -10, r: 6.5 },
  { x: -5.5, z: -21, r: 7 },
  { x: 9.5, z: -20, r: 7 },
  { x: 2, z: -27, r: 6.5 },
  { x: 2, z: -17, r: 5 },
];

/** When the owner's body comes in. */
const HERE = timeOfBar(16.5);
export const STOPS: readonly Stop[] = [
  { name: 'race', call: HERE, word: ON.end, away: 16, wide: 19, covers: [-6.6, 6.6].map((x) => ({ x, z: 0, r: 3.6 })), usual: { x: 0, z: -17, yaw: 0 }, from: 16 },
  { name: 'zero', call: ON.zero - 1.05, word: ON.zero, until: ON.jacket, away: 20, bend: 0.4, wide: 10, covers: [{ x: -4.5, z: 0, r: 5.4 }], usual: { x: 0, z: -38, yaw: 0 }, from: 17 },
  { name: 'years', call: ON.stair - 0.9, word: ON.stair, away: 9, bend: 0.4, wide: 11, covers: line(2, -7, 5.4, 2), usual: { x: 0, z: -59, yaw: 0 }, from: 10 },
  { name: 'paradise', call: ON.pope - 1.15, word: ON.pope, away: 17, bend: -0.4, wide: 26, covers: [-14, -5, 5, 14].map((x) => ({ x, z: 0, r: 5 })), clears: [{ x: 0, z: 7, r: 10 }], usual: { x: 0, z: -86, yaw: 0 }, from: 13 },
  { name: 'cup', call: ON.world - 1.5, word: ON.world, away: 14, bend: -0.4, wide: 12, covers: [{ x: 0, z: 0, r: 7 }], usual: { x: 0, z: -116, yaw: 0 }, from: 11 },
  { name: 'dominoes', call: ON.eighty - 0.75, word: ON.eighty, until: ON.years, away: 1.7, starts: true, wide: 24, covers: LOOP, usual: { x: 7, z: -120, yaw: -0.3 }, from: 1.7 },
  { name: 'clock', call: timeOfBar(32.4), word: timeOfBar(33), away: 0, wide: 22, covers: [{ x: 0, z: -34, r: 10 }], usual: { x: 14, z: -134, yaw: -0.1 }, from: 0 },
];
export const stop = (name: StopName) => STOPS.find((s) => s.name === name)!;

/** The valley floor is level this far either side. */
export const LEVEL = 47;
/** The lake the owner came over is behind them, from here on. */
const SHORE = 38;
/** Nobody walks further out than this, so there is always level ground in front of them. Past `shore` they are brought back. */
export const FENCE = { x: 32, shore: SHORE - 3, back: 48 };
const TURNS = [0, 0.2, -0.2, 0.4, -0.4, 0.65, -0.65, 0.95, -0.95, 1.3, -1.3, 1.7, -1.7, 2.2, -2.2, 2.8, -2.8];

const { sin, cos, abs, min, max, hypot } = Math;
/** From a frame's own metres into the world's, and back. */
export const world = ({ x, z, yaw }: Frame, p: THREE.Vector3): THREE.Vector3 => p.set(x + p.x * cos(yaw) + p.z * sin(yaw), p.y, z - p.x * sin(yaw) + p.z * cos(yaw));
export const local = ({ x, z, yaw }: Frame, p: THREE.Vector3): THREE.Vector3 => {
  const [dx, dz] = [p.x - x, p.z - z];
  return p.set(dx * cos(yaw) - dz * sin(yaw), p.y, dx * sin(yaw) + dz * cos(yaw));
};
/** The same for a direction. */
export const turned = (yaw: number, v: THREE.Vector3): THREE.Vector3 => v.set(v.x * cos(yaw) + v.z * sin(yaw), v.y, -v.x * sin(yaw) + v.z * cos(yaw));

const placed = (discs: readonly Disc[], { x, z, yaw }: Frame): Disc[] => discs.map((c) => ({ x: x + c.x * cos(yaw) + c.z * sin(yaw), z: z - c.x * sin(yaw) + c.z * cos(yaw), r: c.r }));
const covered = (name: StopName, frame: Frame) => placed(stop(name).covers, frame);
/** The ball at rest and the 0 in goal, in the goal's own metres. */
const IN_NET: readonly Disc[] = [
  { x: 0, z: -3, r: 5 },
  { x: -10.8, z: 1.6, r: 3 },
];
/** Metres two sites may overlap before the older one makes way. */
const FOLD = 2.5;
const clash = (a: Disc, b: Disc) => max(0, a.r + b.r - hypot(a.x - b.x, a.z - b.z));

/**
 * A site for a monument: straight ahead of somebody's eyes, as far off as they will have come by its word, or the
 * nearest thing to that which is level and not already built on.
 */
export function choose(name: StopName, at: { x: number; z: number }, yaw: number, speed: { x: number; z: number }, built: ReadonlyMap<StopName, Frame>): Frame {
  const { away, word, until = word, call, bend = 0, starts } = stop(name);
  const wait = until - call;
  const old = [...built].filter(([other]) => other !== 'dominoes').map(([other, frame]) => covered(other, frame));
  const them = { x: at.x + speed.x * wait * 0.9, z: at.z + speed.z * wait * 0.9, r: 2.2 };
  const cup = built.get('cup');
  const goalmouth = cup && name === 'dominoes' ? placed(IN_NET, goalFor(cup)) : [];
  let best: Frame = { x: at.x, z: at.z, yaw };
  let least = Infinity;
  for (const turn of TURNS)
    for (const stretch of away ? [1, 1.35] : [1]) {
      const heading = yaw + turn;
      const toward = starts ? yaw : heading;
      const pace = max(0, -speed.x * sin(toward) - speed.z * cos(toward));
      const reach = (away + pace * wait * 0.9) * stretch;
      const frame = { x: at.x - sin(toward) * reach, z: at.z - cos(toward) * reach, yaw: heading };
      let cost = abs(turn - bend) * 3 + (stretch - 1) * 6;
      const discs = covered(name, frame);
      for (const disc of discs) cost += (max(0, abs(disc.x) + disc.r * 0.8 - LEVEL) + max(0, disc.z + disc.r * 0.8 - SHORE)) * 2 + clash(disc, them) * 3;
      for (const other of goalmouth) for (const disc of discs) cost += clash(disc, other) * 0.4;
      // Whatever has had its moment folds away, so a clear site is worth only a glance to the side.
      for (const other of old) if (other.some((mine) => discs.some((disc) => clash(mine, disc) > FOLD))) cost += 0.7;
      if (cost < least) [least, best] = [cost, frame];
    }
  return best;
}

/** Where the goal stands for a ball put down here: as near straight behind it as there is level ground. */
export function goalFor(cup: Frame): Frame {
  const at = (turn: number) => ({ x: cup.x - sin(cup.yaw + turn) * GOAL_AWAY, z: cup.z - cos(cup.yaw + turn) * GOAL_AWAY, yaw: cup.yaw + turn });
  const room = ({ x, z }: Frame) => max(0, abs(x) + 14 - LEVEL) + max(0, z + 14 - SHORE);
  return at(TURNS.reduce((best, turn) => (room(at(turn)) + abs(turn) * 2 < room(at(best)) + abs(best) * 2 ? turn : best)));
}

/** The ground the pitch and its seats want, in the goal's own metres. */
const GROUND = { half: 34, back: -16, near: 77 };
/** The wheat comes off all of it. */
const MOWN: readonly Disc[] = [2, 23, 44, 63].map((z) => ({ x: 0, z, r: 24 }));

export type Site = Frame & {
  name: StopName;
  /** Metres it was put up in front of whoever it was for. */
  reach: number;
  /** When it was chosen, and when something newer needed the ground, if ever. */
  since: number;
  folds: number;
};

/** Whether something stands between a monument and whoever it was put up for. */
function hides(disc: Disc, { x, z, yaw, reach }: Site) {
  const [dx, dz] = [disc.x - x, disc.z - z];
  const along = Math.min(reach, max(0, dx * sin(yaw) + dz * cos(yaw)));
  return hypot(dx - sin(yaw) * along, dz - cos(yaw) * along) < disc.r;
}

/** Every site that has been chosen by now, in order. What the owner has not been here for stands where it usually does. */
export function sites(owner: Owner | null, time: number): Site[] {
  const found: Site[] = [];
  for (const { name, call, usual, from } of STOPS) {
    if (time < call) break;
    const deed = owner?.deeds.log.findLast((d) => d.kind === 'site' && d.what === name);
    if (!deed) found.push({ name, ...usual, reach: from, since: call, folds: Infinity });
    else found.push({ name, x: deed.at.x, z: deed.at.z, yaw: Math.atan2(-deed.toward.x, -deed.toward.z), reach: deed.strength, since: deed.time, folds: Infinity });
  }
  for (const [i, site] of found.entries()) {
    if (site.name === 'dominoes') continue;
    const mine = covered(site.name, site);
    const over = found.slice(i + 1).find((later) => mine.some((m) => hides(m, later) || covered(later.name, later).some((disc) => clash(disc, m) > FOLD)));
    if (over) site.folds = over.since;
  }
  return found;
}

/** When the match is over. The tall years come up through the goal's mouth, so it has to outlast them. */
export const FINAL_WHISTLE = stop('clock').call - 0.7;

/** Where the wheat makes way, newest first, as each site is taken. */
export function clearings(all: readonly Site[], time: number, most: number, first: readonly { x: number; z: number; radius: number }[] = []) {
  const found = [...first];
  for (const site of [...all].reverse()) {
    const open = Math.min(1, Math.max(0, (time - site.since) / 0.5));
    const { covers, clears = [] } = stop(site.name);
    for (const { x, z, r } of placed([...clears, ...covers], site)) if (found.length < most && open > 0) found.push({ x, z, radius: (r + 1) * open });
    if (site.name !== 'cup') continue;
    const played = open * (1 - min(1, max(0, (time - FINAL_WHISTLE) / 0.8)));
    for (const { x, z, r } of placed(MOWN, goalFor(site))) if (found.length < most && played > 0) found.push({ x, z, radius: r * played });
  }
  return found;
}

/** Half the width of the street between two monuments. */
export const ROAD = 4.2;
/** The street as far as it has got: from where the owner came in, on from site to site, running out to each as it is taken. */
export function road(all: readonly Site[], time: number) {
  if (!all.length) return [];
  const [{ x, z, yaw, reach, since }] = all;
  const points = [{ x: x + sin(yaw) * (reach + 2), z: z + cos(yaw) * (reach + 2), since }];
  for (const site of all) {
    const from = points.at(-1)!;
    const k = Math.min(1, max(0, (time - site.since) / 0.8));
    const run = 1 - (1 - k) ** 3;
    points.push({ x: from.x + (site.x - from.x) * run, z: from.z + (site.z - from.z) * run, since: site.since });
    if (site.name !== 'dominoes') continue;
    const far = 34 * run;
    points.push({ x: site.x - sin(site.yaw) * far, z: site.z - cos(site.yaw) * far, since: site.since });
  }
  return points;
}

/** Whether a point is on the paving. */
export const paved = (points: readonly { x: number; z: number }[], x: number, z: number) =>
  points.slice(1).some((to, i) => {
    const from = points[i];
    const [ax, az, bx, bz] = [x - from.x, z - from.z, to.x - from.x, to.z - from.z];
    const k = min(1, max(0, (ax * bx + az * bz) / max(0.01, bx * bx + bz * bz)));
    return hypot(ax - bx * k, az - bz * k) < ROAD;
  });

/** Something that stands beside the street: it goes up with the stretch it is on, and folds when a later site needs the ground. */
export type Fitting = Frame & { since: number; folds: number };
/** `spans` is whether flags hang from it across the street. Close to whoever has just come they would hang over what the street leads to. */
export type Lamp = Fitting & { pair: number; spans: boolean };
const LAMP_GAP = 6.5;
const STALL_GAP = 15;
/** How far the lamps and the middle of a stall stand from the middle of the street. */
const VERGE = { lamp: ROAD + 0.35, stall: ROAD + 2.7 };

type Fittings = { lamps: Lamp[]; stalls: Fitting[] };
let laid: { key: string; fittings: Fittings } | null = null;
/** The lamps, in pairs across the street, and the stalls behind them, wherever nothing else stands. */
export function furnish(all: readonly Site[]): Fittings {
  const key = all.map(({ name, x, z, yaw, since }) => `${name},${x},${z},${yaw},${since}`).join();
  if (laid?.key !== key) laid = { key, fittings: fit(all) };
  return laid.fittings;
}
function fit(all: readonly Site[]): Fittings {
  const points = road(all, Infinity);
  const stretches = points.slice(1).map((to, i) => ({ from: points[i], to, since: to.since }));
  const cup = all.find((site) => site.name === 'cup');
  const match = cup && { ground: goalFor(cup), since: cup.since };
  const spot = new THREE.Vector3();
  const played = (x: number, z: number) => {
    if (!match) return false;
    local(match.ground, spot.set(x, 0, z));
    return abs(spot.x) < GROUND.half && spot.z > GROUND.back && spot.z < GROUND.near;
  };
  const discs = all.flatMap((site) => covered(site.name, site).map((disc) => ({ ...disc, since: site.since })));
  /** When its ground is wanted, or null if it never could stand there. */
  const until = (x: number, z: number, r: number, since: number, own: number) => {
    if (abs(x) + r > LEVEL || z + r > SHORE) return null;
    let folds = match && since < match.since && played(x, z) ? match.since : Infinity;
    for (const disc of discs) {
      if (hypot(disc.x - x, disc.z - z) >= disc.r + r) continue;
      if (disc.since <= since) return null;
      folds = min(folds, disc.since);
    }
    for (const [i, { from, to, since: then }] of stretches.entries()) {
      if (i === own) continue;
      const [ax, az, bx, bz] = [x - from.x, z - from.z, to.x - from.x, to.z - from.z];
      const k = min(1, max(0, (ax * bx + az * bz) / max(0.01, bx * bx + bz * bz)));
      if (hypot(ax - bx * k, az - bz * k) >= ROAD + r - 0.2) continue;
      if (then <= since) return null;
      folds = min(folds, then);
    }
    return folds;
  };
  const lamps: Lamp[] = [];
  const stalls: Fitting[] = [];
  let pair = 0;
  for (const [i, { from, to, since }] of stretches.entries()) {
    const [dx, dz] = [to.x - from.x, to.z - from.z];
    const length = hypot(dx, dz);
    if (length < 4) continue;
    const [ux, uz] = [dx / length, dz / length];
    const line = (gap: number, off: number, r: number, add: (fitting: Fitting, n: number, side: number) => void) => {
      const count = Math.floor(length / gap);
      for (let n = 0; n < count; n++)
        for (const side of [-1, 1]) {
          const along = ((n + 0.5) * length) / count;
          const [x, z] = [from.x + ux * along - uz * off * side, from.z + uz * along + ux * off * side];
          const folds = until(x, z, r, since, i);
          // Its front looks across the street.
          if (folds !== null) add({ x, z, yaw: Math.atan2(uz * side, -ux * side), since: (match && since >= match.since && played(x, z) ? max(since, FINAL_WHISTLE + 0.2) : since) + 0.15 + (along / length) * 0.7, folds }, n, side);
        }
    };
    line(LAMP_GAP, VERGE.lamp, 0.9, (fitting, n) => lamps.push({ ...fitting, pair: pair + n, spans: (n + 0.5) * LAMP_GAP > length * 0.45 }));
    pair += Math.floor(length / LAMP_GAP) + 1;
    line(STALL_GAP, VERGE.stall, 2.4, (fitting) => stalls.push(fitting));
  }
  return { lamps, stalls };
}

/** Chooses the sites that are due. For `play`. */
export function survey(owner: Owner, time: number) {
  for (const { name, call } of STOPS) {
    if (time < call || time > call + 0.4) continue;
    if (owner.deeds.log.some((d) => d.kind === 'site' && d.what === name)) continue;
    const built = new Map(sites(owner, call - 1e-3).map((site) => [site.name, site]));
    const { x, z, yaw } = choose(name, owner.at, owner.yaw, owner.velocity, built);
    owner.deeds.note('site', time, new THREE.Vector3(x, 0, z), new THREE.Vector3(-sin(yaw), 0, -cos(yaw)), hypot(x - owner.at.x, z - owner.at.z), name);
  }
}

/** Collects what can be stood on and walked into, given in a monument's own metres. */
export class Rubble {
  readonly solids: Solid[] = [];
  frame: Frame = { x: 0, z: 0, yaw: 0 };
  /** Share of its height a monument still has while it folds into the ground. */
  stands = 1;
  private readonly spot = new THREE.Vector3();

  clear() {
    this.solids.length = 0;
  }
  box(x: number, z: number, halfX: number, halfZ: number, top: number, more: Pick<Solid, 'bottom' | 'yaw' | 'moves' | 'footing'> = {}) {
    if (top * this.stands < 0.02) return;
    world(this.frame, this.spot.set(x, 0, z));
    this.solids.push({ x: this.spot.x, z: this.spot.z, half: [halfX, halfZ], ...more, ...(more.bottom && { bottom: more.bottom * this.stands }), top: top * this.stands, yaw: this.frame.yaw + (more.yaw ?? 0) });
  }
  post(x: number, z: number, radius: number, top: number, more: Pick<Solid, 'bottom' | 'moves' | 'footing'> = {}) {
    if (top * this.stands < 0.02) return;
    world(this.frame, this.spot.set(x, 0, z));
    this.solids.push({ x: this.spot.x, z: this.spot.z, radius, ...more, top: top * this.stands });
  }
}
