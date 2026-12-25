import * as THREE from 'three';
import { DESKS, type DeskDef, deskSeat, FLOOR } from '../../../../shared/layout';
import { Droids, type Pose, seated } from '../../concert/office/droids';
import type { DeskSpot, OfficeSet } from '../../concert/office/set';
import { gazeAt } from '../../concert/office/shift';
import { type Deed, footprint, lately, type Owner, wrap } from '../../concert/owner';
import { clear, distance, type Solid, type Venue } from '../../concert/venue';
import { syncTaskChairs } from '../../task-chair';
import { ramp } from '../score';
import { mix } from '../stage/kit';
import type { Chase } from './chase';

type Point = { x: number; z: number };
/** Four desks pushed together, and the middle of them. */
export type Table = Point & { desks: readonly DeskDef[] };
export const TABLES: readonly Table[] = Array.from({ length: DESKS.length / 4 }, (_, i) => {
  const desks = DESKS.slice(i * 4, i * 4 + 4);
  return { desks, x: desks.reduce((sum, { x }) => sum + x / 4, 0), z: desks.reduce((sum, { z }) => sum + z / 4, 0) };
});
/** The table with the most of the owner's workers at it. */
export const busiest = (taken: (id: string) => boolean): Table => {
  const at = ({ desks }: Table) => desks.filter(({ id }) => taken(id)).length;
  return TABLES.reduce((best, table) => (at(table) > at(best) ? table : best));
};

/** How many come over on their chairs, how far apart they pull up, and how far from the owner. */
const COMPANY = 5;
const APART = 0.38;
const CLOSE = [1.85, 2.2, 1.6] as const;
/** Clear floor a chair needs round its middle on the way, and where it stops. */
const PASSES = 0.12;
const STOPS = 0.3;
const TABLE_END = 3.05;

const bearing = (from: Point, to: Point) => Math.atan2(from.x - to.x, from.z - to.z);
const off = (from: Point, yaw: number, far: number): Point => ({ x: from.x - Math.sin(yaw) * far, z: from.z - Math.cos(yaw) * far });
const room = (solids: readonly Solid[], { x, z }: Point) => {
  let least = Math.min(x - FLOOR.minX, FLOOR.maxX - x, z - FLOOR.minZ, FLOOR.maxZ - z);
  for (const solid of solids) if (solid.top > 0.3 && (solid.bottom ?? 0) < 1) least = Math.min(least, distance(solid, x, z));
  return least;
};

/** One chair's way over: evenly spaced points on the floor, from its desk to its spot. `waits` is the seconds before it sets off. */
export type Ride = { desk: number; way: readonly THREE.Vector3[]; long: number; waits: number };

/** Whoever sits with a table between them and the owner comes round the end of it. */
function out(def: DeskDef, seat: Point, owner: Point): Point[] {
  const table = TABLES.find(({ desks }) => desks.includes(def));
  const pushed = (far: number) => ({ x: seat.x + Math.sin(def.rotY) * far, z: seat.z + Math.cos(def.rotY) * far });
  if (!table || Math.sign(owner.z - table.z) === Math.sign(seat.z - table.z)) return [seat, pushed(0.45)];
  // Behind the chair of whoever sits next to them.
  const aisle = pushed(0.95);
  const near = Math.abs(owner.x - table.x) < TABLE_END ? seat.x : owner.x;
  const end = table.x + Math.sign(near - table.x) * TABLE_END;
  return [seat, aisle, { x: end, z: aisle.z }, { x: end, z: table.z + Math.sign(owner.z - table.z) * 1.6 }];
}

/** Seconds between one setting off and the next, how much longer one waits for a clear way, and the room two chairs need. */
const EACH = 0.12;
const PATIENT = 1.2;
const WIDE = 0.58;
const PASS = 3;
/** How high somebody on a chair is. */
const SAT = 1.2;
/** Seconds a chair is under way. */
const rolls = ({ long }: Ride) => THREE.MathUtils.clamp(0.55 + long / 4.6, 0.8, 2);
/** Off with a push, and then it glides. */
const glides = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : (x * x * (3 - 2 * x)) ** 0.72);
/** How far along it is, `ago` seconds after they were called. */
export const under = (ride: Ride, ago: number, hurries = 0) => glides((ago - ride.waits) / (rolls(ride) + hurries));
export const along = ({ way }: Ride, k: number, to: THREE.Vector3) => {
  const at = k * (way.length - 1);
  const n = Math.min(way.length - 2, Math.floor(at));
  return to.lerpVectors(way[n], way[n + 1], at - n);
};
const there = (ride: Ride) => ride.waits + rolls(ride);
/** For somebody who walks off: how far behind them each comes after them, and how far to one side, from left to right. */
const FILE = [
  [2.5, -1.2],
  [1.9, -0.6],
  [2.7, 0],
  [2.05, 0.6],
  [2.65, 1.2],
] as const;
/** Seconds more that takes, by the metre and at most. */
const HURRY = [0.12, 1.7] as const;
/** The place in the file of the nth of them. Whoever waits further left comes after them further left, so nobody has to pass anybody. */
function place(rides: readonly Ride[], n: number, chase: Chase) {
  const beside = ({ way }: Ride) => chase.beside(way.at(-1)!);
  const own = beside(rides[n]);
  const left = rides.reduce((sum, ride, i) => {
    const by = beside(ride) - own;
    return sum + (by < -1e-3 || (by < 1e-3 && i < n) ? 1 : 0);
  }, 0);
  return FILE[left + Math.floor((FILE.length - rides.length) / 2)];
}
/** Seconds more until the nth of them has caught up. */
const hurries = (rides: readonly Ride[], n: number, chase: Chase) => Math.min(HURRY[1], HURRY[0] * chase.further(place(rides, n, chase)[0]));
/** How far each of them is along, `ago` seconds after they were called. */
const covered = (rides: readonly Ride[], n: number, ago: number, chase: Chase) => under(rides[n], ago, hurries(rides, n, chase));
/** Where they all are then, after somebody who may have walked off. */
export function comes(rides: readonly Ride[], ago: number, chase: Chase, venue: Venue, to: readonly THREE.Vector3[]) {
  for (const [n, ride] of rides.entries()) {
    const [back, aside] = place(rides, n, chase);
    const gone = covered(rides, n, ago, chase) * (ride.long + chase.further(back));
    along(ride, Math.min(1, gone / ride.long), to[n]);
    chase.on(to[n], gone - ride.long, aside, venue);
  }
  if (chase.gone) for (let pass = 0; pass < PASS; pass++) apart(rides, chase, venue, to);
}
/** Two chairs that would be in one place make room for each other, each to its own side. */
function apart(rides: readonly Ride[], chase: Chase, venue: Venue, to: readonly THREE.Vector3[]) {
  for (let a = 1; a < rides.length; a++)
    for (let b = 0; b < a; b++) {
      const [one, two] = [to[a], to[b]];
      const [dx, dz] = [one.x - two.x, one.z - two.z];
      const near = Math.hypot(dx, dz);
      if (near >= WIDE) continue;
      const sides = Math.sign(place(rides, a, chase)[1] - place(rides, b, chase)[1]) * (1 - near / WIDE) * WIDE;
      const x = dx + chase.right.x * sides;
      const z = dz + chase.right.z * sides;
      const by = (WIDE - near) / 2 / Math.max(1e-3, Math.hypot(x, z));
      one.set(one.x + x * by, 0, one.z + z * by);
      two.set(two.x - x * by, 0, two.z - z * by);
    }
  for (const at of to.slice(0, rides.length)) {
    const { x, z } = clear(venue, at.x, at.z, 0, SAT, 1);
    at.set(x, 0, z);
  }
}
/** Until the last of them is there. */
export const all = (rides: readonly Ride[]) => rides.reduce((most, ride) => Math.max(most, there(ride)), 0);
const one = new THREE.Vector3();
const two = new THREE.Vector3();
function meets(ride: Ride, other: Ride) {
  // Two who wait side by side are no nearer to each other for setting off.
  const wide = Math.min(WIDE, ride.way[0].distanceTo(other.way[0]) - 0.02);
  for (let ago = 0; ago < Math.max(there(ride), there(other)) + 0.05; ago += 0.05) if (along(ride, under(ride, ago), one).distanceTo(along(other, under(other, ago), two)) < wide) return true;
  return false;
}

/**
 * Who comes over to somebody at `owner` who looks along `yaw`, and how each chair gets there: in front of them, side by
 * side, with a gap in the middle for what they look at. From either side the first to arrive
 * takes the innermost place, so nobody has to pass anybody. Whoever has no way through, or no room to stop, stays at their desk.
 */
export function gather(crew: readonly number[], owner: Point, yaw: number, solids: readonly Solid[]): Ride[] {
  const coming = crew
    .map((desk) => {
      const def = DESKS[desk];
      const way = out(def, deskSeat(def, 0.9), owner);
      const last = way.at(-1)!;
      const walked = way.reduce((sum, at, i) => sum + (i ? Math.hypot(at.x - way[i - 1].x, at.z - way[i - 1].z) : 0), 0);
      const side = wrap(bearing(owner, last) - yaw);
      return { desk, way, side, far: walked + Math.hypot(last.x - owner.x, last.z - owner.z) + Math.abs(side) * CLOSE[0] };
    })
    .sort((a, b) => a.far - b.far)
    .slice(0, COMPANY);
  return settle(coming, owner, yaw, solids);
}

/** Somebody on their way: how they get near the owner, how far to the left of the owner's view that is, and how far they have to go. */
type Comer = { desk: number; way: readonly Point[]; side: number; far: number };
/** Gives everybody, the nearest first, a place in front of somebody who looks along `yaw`. Whoever finds theirs taken by a wall may try so many more. */
function settle(coming: readonly Comer[], owner: Point, yaw: number, solids: readonly Solid[], tries = 1): Ride[] {
  const lefts = coming.filter(({ side }) => side > 0).length;
  const middle = Math.floor(coming.length / 2) - 0.5;
  const taken = { left: 0, right: 0 };
  const rides: Ride[] = [];
  for (const { desk, way, side } of coming) {
    let to = 0;
    let far: number | undefined;
    for (let n = 0; n < tries && !far; n++) {
      const place = side > 0 ? lefts - 1 - taken.left++ : lefts + taken.right++;
      to = (middle - place) * APART;
      far = CLOSE.find((far) => room(solids, off(owner, yaw + to, far)) > STOPS);
    }
    if (!far) continue;
    const points = [...way];
    // Round the owner and not through them.
    const steps = Math.ceil(Math.abs(side - to) / 0.5);
    for (let n = 1; n < steps; n++) points.push(off(owner, yaw + mix(side, to, n / steps), mix(Math.max(far, 2), far, n / steps)));
    points.push(off(owner, yaw + to, far));
    const curve = new THREE.CatmullRomCurve3(
      points.map(({ x, z }) => new THREE.Vector3(x, 0, z)),
      false,
      'centripetal',
    );
    const spaced = curve.getSpacedPoints(48);
    const long = curve.getLength();
    if (spaced.some((at, n) => (n * long) / 48 > 0.6 && room(solids, at) < PASSES)) continue;
    const ride = { desk, way: spaced, long, waits: (rides.at(-1)?.waits ?? -EACH) + EACH };
    // It sets off as soon as it can go all the way without running into anybody.
    const last = ride.waits + PATIENT;
    while (ride.waits < last && rides.some((other) => meets(ride, other))) ride.waits += 0.05;
    if (ride.waits < last) rides.push(ride);
  }
  return rides;
}

/** How everybody who has a way gets from behind somebody's back into their view, where the middle of them then is, and how far they can go on round the owner to either side before one is in a wall. */
export type Round = { rides: Ride[]; faces: number; least: number; most: number };
/** Turned by so many places, if a wall is in the way, and past the owner on so many sides. */
const TURNED = [0, 0.5, -0.5, 1, -1, 1.5, -1.5, 2, -2, 2.5, -2.5];
const SIDES = [0, 1, -1];
const MINDS = 1;
/** Radians to either side in which somebody is well in the picture, and how many of them fill it. */
const IN_VIEW = 0.6;
const FULL = 4;
export function rounds(rides: readonly Ride[], from: readonly THREE.Vector3[], owner: Point, yaw: number, solids: readonly Solid[]): Round {
  let best: Ride[] = [];
  let most = 0;
  for (const turned of TURNED)
    for (const by of SIDES) {
      if (most >= Math.min(FULL, rides.length)) break;
      const to = yaw + turned * APART;
      const coming = rides.map(({ desk }, n) => {
        const near = wrap(bearing(owner, from[n]) - to);
        const side = by && Math.sign(near) !== by ? near + by * Math.PI * 2 : near;
        return { desk, way: [from[n]], side, far: Math.hypot(from[n].x - owner.x, from[n].z - owner.z) + Math.abs(side) * CLOSE[0] };
      });
      coming.sort((a, b) => a.far - b.far);
      const found = settle(coming, owner, to, solids, 3);
      const seen = found.filter(({ way }) => Math.abs(wrap(bearing(owner, way.at(-1)!) - yaw)) < IN_VIEW).length + found.length / 10;
      if (seen > most) [best, most] = [found, seen];
    }
  const ends = best.map(({ way }) => way.at(-1)!);
  const angles = ends.map((end) => wrap(bearing(owner, end) - yaw));
  const goes = (way: number) => {
    let far = 0;
    while (far < MINDS && ends.every((end, n) => room(solids, off(owner, yaw + angles[n] + way * (far + 0.05), Math.hypot(end.x - owner.x, end.z - owner.z))) > STOPS - 0.05)) far += 0.05;
    return way * far;
  };
  return { rides: best, faces: yaw + (best.length ? (Math.min(...angles) + Math.max(...angles)) / 2 : 0), least: goes(-1), most: goes(1) };
}
/** How much quicker than over from their desks they come round, and in how many seconds they notice where somebody looks. */
const NIMBLE = 1.5;
const NOTICES = 0.5;
export const roundIn = ({ rides }: Round) => all(rides) / NIMBLE;
const step = footprint();
/** Takes everybody from where they waited behind somebody round to the front of them, and on with their eyes. */
export function comesRound({ rides, faces, least, most }: Round, all: readonly Ride[], time: number, ago: number, chase: Chase, owner: Owner, venue: Venue, at: readonly THREE.Vector3[]) {
  const { round } = chase;
  if (!round || ago <= 0) return;
  let looks = 0;
  lately(time, NOTICES, (when, weight) => {
    looks += weight * wrap(owner.trail.seen(Math.max(when, round.time), step)!.yaw - faces);
  });
  const turned = THREE.MathUtils.clamp(looks, least, most);
  for (const ride of rides) {
    const to = at[all.findIndex(({ desk }) => desk === ride.desk)];
    const k = under(ride, ago * NIMBLE);
    to.add(along(ride, k, one)).sub(ride.way[0]);
    const [dx, dz] = [to.x - round.at.x, to.z - round.at.z];
    const [sin, cos] = [Math.sin(turned * k), Math.cos(turned * k)];
    to.set(round.at.x + dx * cos + dz * sin, 0, round.at.z - dx * sin + dz * cos);
  }
  for (let pass = 0; pass < PASS; pass++) apart(all, chase, venue, at);
}
/** Seconds somebody stands and looks the same way before anybody comes round, and what counts as that. */
const STANDS = 0.3;
const STILL = { metres: 0.15, turn: 0.2 } as const;

/** Later than any song. */
const NEVER = 1e4;

/** What the crew has to know of the moment. All of it in seconds of the song. */
export type Homecoming = {
  /** The office is in sight, and they turn round. */
  seen: number;
  /** They go back to work. */
  leave: number;
  /** The office has itself back. */
  over: number;
  /** Something to throw both arms up for. */
  cheer: number;
  /** For whoever walks off meanwhile. */
  chase: Chase;
  /** What there is to look at besides the owner, and how much. */
  pill: THREE.Vector3;
  drawn: number;
};

/** The hand of somebody who is glad to see them. */
const waving: Pose = (rig) => {
  seated(rig);
  rig.armR.rotation.set(0, 0, 2.2);
  rig.forearmR.rotation.set(0, 0, 0.6);
};
const LENT = ['#ee6018', '#2f7fd0', '#f0b429', '#3aa676'];
const part = (body: THREE.Object3D, name: string) => body.children.find((child) => child.name === name);
export const headOf = (body: THREE.Object3D) => part(body, 'worker-head')!;
/** How far below its root a seated body is, how much of a hop is left of it up close, and where the name goes. */
const SITS = 0.436;
const CALM = 0.3;
const NAMED = 1.27;
const isWorker = (body: THREE.Object3D) => !!part(body, 'worker-head') && !!part(body, 'worker-arm');
/** The bodies of whoever really works at a desk. */
export const workersAt = ({ seat }: DeskSpot) => seat.children.flatMap(({ children }) => children.filter(isWorker));

/** Whoever is at a desk as the show comes home. They turn round, and the nearest come over on their chairs. An office with nobody in it borrows four. */
export class Crew {
  readonly lent: Droids | null;
  private readonly chairs: (THREE.Object3D | undefined)[];
  private readonly seats: THREE.Object3D[] = [];
  private readonly by = new THREE.Matrix4();
  private readonly turned = new THREE.Matrix4();
  private readonly at = new THREE.Vector3();
  private readonly stood = new THREE.Vector3();
  private readonly rolled = Array.from({ length: COMPANY }, () => new THREE.Vector3());
  private readonly gaze = new THREE.Vector3();
  private readonly angle = new THREE.Euler();
  private readonly eyes = new THREE.Color(1.35, 1.28, 1.1);
  private moved = false;
  /** The rides are worked out once for each time somebody is come to. */
  private plan: { key: string; rides: Ride[] } = { key: '', rides: [] };
  private swing: { key: string; round: Round } = { key: '', round: { rides: [], faces: 0, least: 0, most: 0 } };
  private readonly ends = Array.from({ length: COMPANY }, () => new THREE.Vector3());

  constructor(
    private readonly set: OfficeSet,
    private readonly table: Table,
    empty: boolean,
  ) {
    this.lent = empty ? new Droids(4, waving, LENT) : null;
    this.chairs = set.desks.map(({ group }) => group.children.find((child) => child.type === 'Group' && child.name !== 'workbench'));
    set.room.traverse((node) => {
      if (node instanceof THREE.InstancedMesh && node.parent?.name === 'task-chair-instances') this.seats.push(node);
    });
  }

  /** The desks whose workers turn round, and whether those are the owner's own. */
  private staff() {
    const { desks } = this.set;
    const real = desks.flatMap((desk, i) => (workersAt(desk).length ? [i] : []));
    return { real: real.length > 0, crew: real.length || !this.lent ? real : this.table.desks.map(({ id }) => desks.findIndex(({ def }) => def.id === id)) };
  }
  private coming(crew: readonly number[], called: Deed | undefined): Ride[] {
    if (called) {
      const key = `${called.time} ${crew}`;
      if (this.plan.key !== key) this.plan = { key, rides: gather(crew, called.at, Math.atan2(-called.toward.x, -called.toward.z), this.set.venue.solids ?? []) };
    }
    return this.plan.rides;
  }

  /** Whether somebody they went after has stopped, and stands there looking at neither them nor the pill. */
  missed(time: number, owner: Owner, called: Deed, chase: Chase, pill: THREE.Vector3) {
    const { ends, set } = this;
    chase.follow(time, owner, called);
    if (chase.round || !chase.gone || !owner.trail.when(time - STANDS, step)) return false;
    const { at, yaw } = owner;
    if (Math.hypot(step.at.x - at.x, step.at.z - at.z) > STILL.metres || Math.abs(wrap(step.yaw - yaw)) > STILL.turn) return false;
    const sees = (it: Point) => Math.abs(wrap(bearing(at, it) - yaw)) < IN_VIEW;
    const rides = this.coming(this.staff().crew, called);
    comes(rides, time - called.time, chase, set.venue, ends);
    if (!rides.length || sees(pill) || ends.slice(0, rides.length).some(sees)) return false;
    return TURNED.some((turned) => room(set.venue.solids ?? [], off(at, yaw + turned * APART, CLOSE[0])) > STOPS);
  }

  show(time: number, owner: Owner, called: Deed | undefined, { seen, leave, over, cheer, chase, pill, drawn }: Homecoming) {
    const { set, lent } = this;
    const { lease, desks } = set;
    const { real, crew } = this.staff();
    if (lent) lent.group.visible = !real;
    const rides = this.coming(crew, called);
    chase.follow(Math.min(time, leave), owner, called);
    const { round } = chase;
    let takes = rides.reduce((most, ride, n) => Math.max(most, there(ride) + hurries(rides, n, chase)), 0);
    if (called && round) {
      const key = `${round.time} ${this.plan.key}`;
      if (this.swing.key !== key) {
        comes(rides, NEVER, chase, set.venue, this.ends);
        const from = this.ends.slice(0, rides.length).map((end) => end.clone());
        this.swing = { key, round: rounds(rides, from, round.at, Math.atan2(-round.toward.x, -round.toward.z), set.venue.solids ?? []) };
      }
      takes = Math.max(takes, round.time - called.time + roundIn(this.swing.round));
    }
    // Nothing has weighed much for a while: they float up to whoever looks at the ceiling.
    const floats = (toward: THREE.Vector3) => Math.min(1.4, CLOSE[0] * Math.max(0, toward.y - 0.05));
    let high = called ? floats(called.toward) : 0;
    // They go the way they came, only quicker.
    const back = over - 0.3;
    const ago = called ? Math.min(time - called.time, ((back - time) * takes) / (back - leave)) : -1;
    if (called) comes(rides, ago, chase, set.venue, this.rolled);
    if (called && round) comesRound(this.swing.round, rides, Math.min(time, leave), ago - (round.time - called.time), chase, owner, set.venue, this.rolled);
    if (called && round) high = mix(high, floats(round.toward), ramp(ago, round.time - called.time, round.time - called.time + 0.9));
    this.moved = false;
    for (const mesh of this.seats) lease.set(mesh, 'frustumCulled', false);
    for (const [n, i] of crew.entries()) {
      const desk = desks[i];
      const { def } = desk;
      const nth = rides.findIndex(({ desk }) => desk === i);
      const ride = called && rides[nth];
      const turns = ramp(time, seen + 0.08 * n, seen + 0.08 * n + 0.75) * (1 - ramp(time, over - 0.75, over - 0.1));
      const pulls = called && ride ? called.time + there(ride) + hurries(rides, nth, chase) : NEVER;
      const seat = deskSeat(def, 0.9);
      const { at, stood, by, turned } = this;
      stood.set(seat.x, 0, seat.z);
      const k = ride ? covered(rides, nth, ago, chase) : 0;
      at.copy(ride ? this.rolled[nth] : stood);
      // Clear of the desk before their knees come round.
      const push = 0.3 * turns * (1 - k);
      at.x += Math.sin(def.rotY) * push;
      at.z += Math.cos(def.rotY) * push;
      // Nobody runs over the owner's toes.
      const near = Math.hypot(at.x - owner.at.x, at.z - owner.at.z);
      if (near < 0.95 && near > 1e-3) at.set(owner.at.x + ((at.x - owner.at.x) * 0.95) / near, 0, owner.at.z + ((at.z - owner.at.z) * 0.95) / near);
      const round = wrap(Math.atan2(owner.eye.x - at.x, owner.eye.z - at.z) - (def.rotY + Math.PI));
      const twirl = nth % 3 === 1 ? Math.PI * 2 * ramp(k, 0.08, 0.96) : 0;
      const yaw = round * turns + twirl;
      at.y = high * ramp(k, 0.45, 1) * (1 + 0.05 * Math.sin(time * 1.7 + n * 1.9));
      by.makeTranslation(at)
        .multiply(turned.makeRotationY(yaw))
        .multiply(turned.makeTranslation(-stood.x, 0, -stood.z));
      this.roll(i, at, yaw);
      const shows = (from: number, till: number) => ramp(time, from, from + 0.25) * (1 - ramp(time, till - 0.35, till));
      const up = turns * Math.max(shows(seen + 0.35 + 0.1 * n, called ? called.time + 0.35 : NEVER), shows(pulls - 0.2, pulls + 1.9), shows(cheer + 0.02 * Math.max(0, nth), cheer + 1.3), shows(leave - 0.95 + 0.07 * n, leave + 0.3));
      this.gaze.copy(owner.eye).lerp(pill, drawn);
      if (real) this.greet(desk, by, turns, k, up, time - seen + n, ramp(time, over - 0.6, over));
      else {
        const body = by.multiply(desk.seat.matrixWorld);
        const ducks = 1 - ramp(time, over - 0.5 + 0.06 * n, over - 0.2 + 0.06 * n);
        const { yaw, pitch } = gazeAt(body, this.gaze, 1.25);
        body.scale(at.setScalar(Math.max(1e-3, ducks)));
        lent!.place(n, body, { yaw: yaw * turns, pitch: mix(0.2, pitch, turns) + 0.03 * Math.sin(time * 7 + n * 2) * up, roll: 0.09 * Math.sin(time * 5 + n) * up }, 1, this.eyes);
      }
    }
    if (lent) lent.count = real ? 0 : crew.length;
    if (this.moved) syncTaskChairs();
  }
  /** The empty chairs of a borrowed crew, too, roll along under them. */
  private roll(i: number, { x, y, z }: THREE.Vector3, yaw: number) {
    const chair = this.chairs[i];
    if (!chair) return;
    const { lease, desks } = this.set;
    const { def } = desks[i];
    const [dx, dz, sin, cos] = [x - def.x, z - def.z, Math.sin(def.rotY), Math.cos(def.rotY)];
    lease.set(chair.position, 'x', dx * cos - dz * sin);
    lease.set(chair.position, 'y', chair.position.y + y);
    lease.set(chair.position, 'z', dx * sin + dz * cos);
    lease.set(chair.rotation, 'y', chair.rotation.y + yaw);
    this.moved = true;
  }
  private greet(desk: DeskSpot, by: THREE.Matrix4, turns: number, k: number, up: number, ago: number, own: number) {
    const { lease } = this.set;
    const { angle } = this;
    lease.carry(desk.seat, by);
    for (const body of workersAt(desk)) {
      // What they are working on can wait. Their name is a small plate over their head when they are this near.
      const [name, ...cards] = body.parent!.children.filter((child) => child instanceof THREE.Sprite).sort((a, b) => a.position.y - b.position.y);
      for (const { material } of cards) lease.set(material, 'opacity', material.opacity * own);
      if (name) {
        lease.set(name.material, 'opacity', mix(name.material.opacity, 0.85, k));
        lease.copy(name.scale, this.at.copy(name.scale).multiplyScalar(mix(1, 0.32, k)));
        lease.set(name.position, 'y', mix(name.position.y, NAMED + (body.position.y + SITS) * CALM, k));
      }
      // Whoever has finished hops with joy, and not over the others' heads.
      lease.set(body.position, 'y', mix(body.position.y, (body.position.y + SITS) * CALM - SITS, turns));
      const head = headOf(body).rotation;
      const upper = part(body, 'worker-arm')!;
      const arm = upper.rotation;
      const { yaw, pitch } = gazeAt(body.matrixWorld, this.gaze, 1.25);
      lease.copy(head, angle.set(mix(head.x, pitch, turns), mix(head.y, yaw, turns), mix(head.z, 0.08 * Math.sin(ago * 5) * up, turns)));
      if (up <= 0) continue;
      lease.copy(arm, angle.set(arm.x * (1 - up), arm.y, mix(arm.z, 2.2, up)));
      // The hand goes to and fro over the elbow.
      const forearm = part(upper, 'worker-forearm')?.rotation;
      if (forearm) lease.copy(forearm, angle.set(forearm.x * (1 - up), forearm.y, mix(forearm.z, 0.45 + 0.5 * Math.sin(ago * 12), up)));
    }
  }
  /** The chairs are drawn from a list of their own, which has to hear that they are back. */
  drawn() {
    if (this.moved) syncTaskChairs();
    this.moved = false;
  }
}
