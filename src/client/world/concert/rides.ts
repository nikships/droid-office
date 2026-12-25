import * as THREE from 'three';
import type { Handle } from './act';
import { since, type Deed, type Owner } from './owner';
import type { Cue } from './score';

/**
 * Things a place can put the owner on: a line to grind, zip or slide along, a rope to swing on, a pad that throws them
 * on the kick. What somebody does on one follows from the deed of getting on and the clock, so `update` can ask where
 * they are as freely as `play`, and a seek or a paused frame shows the same thing.
 */

const { clamp } = THREE.MathUtils;
const UP = new THREE.Vector3(0, 1, 0);
/** Seconds after getting off before the same thing takes hold of them again. */
const AGAIN = 0.35;
/** The same for a rope: long enough for whoever let go of it to be past it. */
const PAST = 1;
/** What a hop off adds, in sizes a second. */
const HOP = 6;

/** A smooth line through some points, measured in metres from its start. */
export class Line {
  readonly length: number;
  /** The same line for drawing it, with a `TubeGeometry` say. */
  readonly curve: THREE.Curve<THREE.Vector3>;
  private readonly spots: readonly THREE.Vector3[];
  private readonly gap: number;

  constructor(
    points: readonly THREE.Vector3[],
    readonly closed = false,
  ) {
    const curve = new THREE.CatmullRomCurve3([...points], closed, 'centripetal');
    this.curve = curve;
    const pieces = clamp(points.length * 24, 64, 1200);
    curve.arcLengthDivisions = pieces * 4;
    this.spots = curve.getSpacedPoints(pieces);
    this.length = curve.getLength();
    this.gap = this.length / pieces;
  }

  /** The point so far along. A closed line goes round, an open one stops at its ends. */
  at(along: number, out: THREE.Vector3): THREE.Vector3 {
    const [i, k] = this.piece(along);
    const [a, b, c, d] = this.four(i);
    const [k2, k3] = [k * k, k * k * k];
    return out
      .set(0, 0, 0)
      .addScaledVector(a, 0.5 * (-k3 + 2 * k2 - k))
      .addScaledVector(b, 0.5 * (3 * k3 - 5 * k2 + 2))
      .addScaledVector(c, 0.5 * (-3 * k3 + 4 * k2 + k))
      .addScaledVector(d, 0.5 * (k3 - k2));
  }

  /** The way it goes there, one metre long. */
  way(along: number, out: THREE.Vector3): THREE.Vector3 {
    const [i, k] = this.piece(along);
    const [a, b, c, d] = this.four(i);
    return out
      .set(0, 0, 0)
      .addScaledVector(a, -1.5 * k * k + 2 * k - 0.5)
      .addScaledVector(b, 4.5 * k * k - 5 * k)
      .addScaledVector(c, -4.5 * k * k + 4 * k + 0.5)
      .addScaledVector(d, 1.5 * k * k - k)
      .normalize();
  }

  /** How far along it is nearest to a point. `flat` leaves heights out of it, as a slide does for whoever is above it. */
  nearest(to: THREE.Vector3, flat = false): number {
    const { spots } = this;
    const far = (i: number) => (spots[i].x - to.x) ** 2 + (spots[i].z - to.z) ** 2 + (flat ? 0 : (spots[i].y - to.y) ** 2);
    const last = spots.length - 1;
    const stride = Math.max(1, Math.round(last / 100));
    let best = 0;
    for (let i = stride; i <= last; i += stride) if (far(i) < far(best)) best = i;
    const end = Math.min(last, best + stride);
    for (let i = Math.max(0, best - stride); i <= end; i++) if (far(i) < far(best)) best = i;
    // Between that one and whichever neighbour it leans to.
    let along = best * this.gap;
    let near = far(best);
    for (const next of [best - 1, best + 1]) {
      if (next < 0 || next > last) continue;
      const [a, b] = [spots[best], spots[next]];
      const [x, y, z] = [b.x - a.x, flat ? 0 : b.y - a.y, b.z - a.z];
      const k = clamp(((to.x - a.x) * x + (to.y - a.y) * y + (to.z - a.z) * z) / Math.max(1e-12, x * x + y * y + z * z), 0, 1);
      const away = (a.x + x * k - to.x) ** 2 + (flat ? 0 : (a.y + y * k - to.y) ** 2) + (a.z + z * k - to.z) ** 2;
      if (away >= near) continue;
      near = away;
      along = (best + (next - best) * k) * this.gap;
    }
    return along;
  }

  private piece(along: number): readonly [number, number] {
    const pieces = this.spots.length - 1;
    const on = this.closed ? THREE.MathUtils.euclideanModulo(along, this.length) : clamp(along, 0, this.length);
    const i = Math.min(pieces - 1, Math.floor(on / this.gap));
    return [i, on / this.gap - i];
  }

  private four(i: number) {
    const { spots, closed } = this;
    const last = spots.length - 1;
    return [spots[i ? i - 1 : closed ? last - 1 : 0], spots[i], spots[i + 1], spots[i + 2 <= last ? i + 2 : closed ? 1 : last]] as const;
  }
}

export type Rail = {
  line: Line;
  /** The name of the deed of getting on, and with '-off' after it of getting off. One of its own for each line. */
  kind: string;
  /** 'grind' stands on it. 'zip' hangs under it by both hands. */
  how: 'grind' | 'zip';
  /** Metres a second it settles to, whatever they come on with. */
  speed: number;
  /** 1 only ever goes along the line and -1 against it. Left out, whichever way they were going. */
  way?: 1 | -1;
  /** How near they have to come, in their own sizes: 0.8 unless given. */
  reach?: number;
};

/** Somebody on a rail right now. */
export type Riding = {
  deed: Deed;
  /** Metres from the start of the line, and which way they go. */
  along: number;
  way: 1 | -1;
  /** Metres a second. */
  speed: number;
  /** An open line has run out. */
  over: boolean;
};

/** How far under the line somebody hangs from it, in sizes. */
const HANGS = 1.72;
/** And how far in front of them the bar is, so they can see their own hands on it. */
const BAR = 0.56;
/** How quickly they come to the speed of the line, each second. */
const TAKES = 1.1;

/** The last time they got on, unless they have got off since. */
export function aboard({ deeds }: Owner, kind: string, time: number): Deed | null {
  for (let i = deeds.log.length - 1; i >= 0; i--) {
    const deed = deeds.log[i];
    if (deed.time > time) continue;
    if (deed.kind === `${kind}-off`) return null;
    if (deed.kind === kind) return deed;
  }
  return null;
}

/** Where they are along it at a moment, or null while they are not on it. For `update`, `grip` and `prompt`. */
export function riding(rail: Rail, owner: Owner, time: number): Riding | null {
  const deed = aboard(owner, rail.kind, time);
  if (!deed) return null;
  const { line } = rail;
  const from = line.nearest(hands(rail, deed.at, owner.size));
  // They got on with a speed, as well as from a place.
  const came = deed.toward.dot(line.way(from, course)) * deed.strength;
  const way = rail.way ?? (came < 0 ? -1 : 1);
  const [start, late] = [Math.max(0.35 * rail.speed, came * way), Math.exp(-TAKES * (time - deed.time))];
  const along = from + way * (rail.speed * (time - deed.time) + ((start - rail.speed) * (1 - late)) / TAKES);
  return { deed, way, along, speed: rail.speed + (start - rail.speed) * late, over: !line.closed && (along > line.length || along < 0) };
}

/** The part of them that has to come near the line: their soles, or their hands over their head. */
const hands = ({ how }: Rail, at: THREE.Vector3, size: number) => (how === 'zip' ? held.copy(at).addScaledVector(UP, HANGS * size) : at);

/** Soles of the feet of somebody who has got so far. A zip swings out sideways if they jumped at it from the side. */
function feet(rail: Rail, { along, deed, way }: Riding, time: number, size: number, out: THREE.Vector3) {
  rail.line.at(along, out);
  if (rail.how === 'grind') return out;
  rail.line.way(along, course).multiplyScalar(way);
  side.crossVectors(course, UP).normalize();
  const age = time - deed.time;
  const across = clamp(deed.toward.dot(side) * deed.strength, -6 * size, 6 * size);
  const swings = (across / 3) * Math.exp(-0.9 * age) * Math.sin(3 * age);
  // And falls behind while it gets going.
  const drag = -0.3 * size * Math.exp(-1.6 * age) * Math.sin(2.6 * age);
  out.addScaledVector(side, swings).addScaledVector(course, drag);
  out.y -= HANGS * size - (swings * swings + drag * drag) / (2 * HANGS * size);
  return out;
}

/**
 * Lets them jump onto a rail, takes them along it, and lets go at its end or when they jump off. Call it from `play`,
 * every frame, and make a sound of what it says.
 */
export function ride(rail: Rail, cue: Cue, owner: Owner): 'on' | 'riding' | 'off' | null {
  const { body, deeds, at, size, velocity } = owner;
  const { line, kind, reach = 0.8 } = rail;
  const { time } = cue;
  let on = riding(rail, owner, time);
  let did: 'on' | 'riding' = 'riding';
  if (!on) {
    // Up onto it is a jump, and so is grabbing it. Nobody walks into a ride by accident.
    if (owner.grounded || body.riding || since(deeds.last(`${kind}-off`), cue) < AGAIN) return null;
    const near = hands(rail, at, size);
    if (near.distanceTo(line.at(line.nearest(near), spot)) > reach * size) return null;
    // On the way up past a rail they are not on it yet.
    if (rail.how === 'grind' && velocity.y > 2.5 * size) return null;
    const speed = velocity.length();
    deeds.note(kind, time, at, course.copy(velocity).divideScalar(Math.max(1e-6, speed)), speed);
    on = riding(rail, owner, time)!;
    did = 'on';
  }
  const hops = did === 'riding' && body.wish.hop;
  if (!on.over && !hops) {
    body.hold(feet(rail, on, time, size, spot));
    return did;
  }
  deeds.note(`${kind}-off`, time, at);
  line.way(on.along, course).multiplyScalar(on.way * on.speed);
  if (hops) body.launch(course.x, Math.max(0, course.y) + HOP * size, course.z);
  else body.launch(course.x, course.y, course.z);
  return 'off';
}

/** What their hands are on, for `grip`: the bar of a zip. On a grind they are out for balance. */
export function holding(rail: Rail, owner: Owner, cue: Cue): Handle | 'fly' | null {
  const on = riding(rail, owner, cue.time);
  if (!on || on.over) return null;
  if (rail.how === 'grind') return 'fly';
  rail.line.way(on.along, course).multiplyScalar(on.way);
  handle.at.copy(owner.at).addScaledVector(UP, HANGS * owner.size);
  handle.at.addScaledVector(course, BAR * owner.size);
  handle.yaw = Math.atan2(-course.x, -course.z);
  return handle;
}
const handle: Handle = { grip: 'hang', at: new THREE.Vector3(), yaw: 0, apart: 0.42 };

export type Rope = {
  /** What it hangs from. */
  top: THREE.Vector3;
  /** Metres of it. */
  length: number;
  kind: string;
  /** How near they have to come, in their own sizes: 1.2 unless given. */
  reach?: number;
};
/** How high over the soles the hands are that hold a rope, and how far in front of and beside the face it runs, in sizes. */
const GRASP = 1.22;
const AHEAD = 0.4;
const BESIDE = 0.1;
/** Share of a swing the air takes each second, and what a pull of the owner's adds, in sizes a second. */
const DAMP = 0.06;
const PULL = 3;
/** The office's gravity is a game's. A rope looks right with the world's. */
const SLOW = 9.8;

export type Swinging = {
  deed: Deed;
  /** Soles of the feet. */
  at: THREE.Vector3;
  /** Where the hands have the rope, and the way up it from there. */
  hands: THREE.Vector3;
  up: THREE.Vector3;
};

/** Where a rope has somebody at a moment, or null while they are not on it. */
export function swinging(rope: Rope, owner: Owner, time: number): Swinging | null {
  const deed = aboard(owner, rope.kind, time);
  if (!deed) return null;
  const { size, deeds } = owner;
  const { top } = rope;
  // They keep facing the rope the way they took it, however far it goes.
  aimAt(rope, deed, face);
  side.crossVectors(face, UP);
  const reach = (out: THREE.Vector3) => out.copy(face).multiplyScalar(AHEAD).addScaledVector(side, BESIDE).multiplyScalar(size);
  const grasp = reach(held)
    .add(deed.at)
    .addScaledVector(UP, GRASP * size);
  const long = clamp(top.y - grasp.y, 0.5 * size, rope.length);
  const rate = Math.sqrt((SLOW * size) / long);
  // Sideways a rope is a spring, so every push adds up by itself: how they came on, and each pull since.
  let [x, z] = [0, 0];
  const push = (vx: number, vz: number, age: number) => {
    const share = (Math.exp(-DAMP * age) * Math.sin(rate * age)) / rate;
    x += vx * share;
    z += vz * share;
  };
  const age = time - deed.time;
  push(deed.toward.x * deed.strength, deed.toward.z * deed.strength, age);
  const still = Math.exp(-DAMP * age) * Math.cos(rate * age);
  x += (grasp.x - top.x) * still;
  z += (grasp.z - top.z) * still;
  for (const pull of deeds.log) if (pull.kind === `${rope.kind}-pull` && pull.time >= deed.time && pull.time < time) push(pull.toward.x * pull.strength, pull.toward.z * pull.strength, time - pull.time);
  // However hard they pull, it never goes over the top.
  const out = Math.hypot(x, z);
  const most = 0.82 * long;
  const share = out > 1e-9 ? (most * Math.tanh(out / most)) / out : 1;
  const at = new THREE.Vector3(x * share, 0, z * share);
  at.y = -Math.sqrt(long * long - at.x * at.x - at.z * at.z);
  const up = at.clone().divideScalar(-long);
  const grasped = at.add(top);
  return {
    deed,
    up,
    hands: grasped,
    at: grasped
      .clone()
      .sub(reach(held))
      .addScaledVector(UP, -GRASP * size),
  };
}

/** The level way from somebody taking hold to the rope, or on the way they were going when they are right under it. */
function aimAt({ top }: Rope, { at, toward }: Deed, out: THREE.Vector3) {
  out.set(top.x - at.x, 0, top.z - at.z);
  if (out.lengthSq() < 0.01) out.copy(toward).setY(0);
  return out.lengthSq() < 1e-9 ? out.set(0, 0, -1) : out.normalize();
}

/** Lets them jump onto a rope and swing on it. W pulls, once each way, and jump lets go. Call it from `play`, every frame. */
export function swing(rope: Rope, cue: Cue, owner: Owner): 'on' | 'riding' | 'pull' | 'off' | null {
  const { body, deeds, at, size, velocity } = owner;
  const { kind, top, reach = 1.2 } = rope;
  const { time } = cue;
  let on = swinging(rope, owner, time);
  let did: 'on' | 'riding' | 'pull' = 'riding';
  if (!on) {
    if (owner.grounded || body.riding || since(deeds.last(`${kind}-off`), cue) < PAST) return null;
    const grasp = at.y + GRASP * size;
    if (grasp > top.y - 0.5 * size || grasp < top.y - rope.length || Math.hypot(at.x - top.x, at.z - top.z) > reach * size) return null;
    const speed = velocity.length();
    deeds.note(kind, time, at, course.copy(velocity).divideScalar(Math.max(1e-6, speed)), speed);
    on = swinging(rope, owner, time)!;
    did = 'on';
  } else if (body.wish.hop) {
    deeds.note(`${kind}-off`, time, at);
    body.launch(velocity.x * 1.1, Math.max(0, velocity.y) + 0.8 * HOP * size, velocity.z * 1.1);
    return 'off';
  } else if (body.wish.way.lengthSq() > 0.1) {
    const last = Math.max(deeds.last(`${kind}-pull`)?.time ?? -Infinity, on.deed.time - 1);
    const { way } = body.wish;
    const going = velocity.x * way.x + velocity.z * way.z;
    // A pull only helps going that way and near the bottom, as on any swing. It also gets a hanging rope going.
    const rate = Math.sqrt((SLOW * size) / Math.max(0.5 * size, top.distanceTo(on.hands)));
    const low = velocity.length() > 2.4 * rate * Math.hypot(on.hands.x - top.x, on.hands.z - top.z);
    if (time - last > 2 / rate && low && going > -0.2 * size) {
      deeds.note(`${kind}-pull`, time, at, way, PULL * size);
      did = 'pull';
    }
  }
  body.hold(on.at);
  return did;
}

/** Both hands on a rope, one over the other, for `grip`. */
export function clinging(rope: Rope, owner: Owner, cue: Cue): Handle | null {
  const on = swinging(rope, owner, cue.time);
  if (!on) return null;
  aimAt(rope, on.deed, face);
  return { grip: 'hold', at: on.hands, yaw: Math.atan2(-face.x, -face.z), apart: 0, upright: on.up };
}

export type Pad = {
  at: THREE.Vector3;
  radius: number;
  /** Where it throws them, and how far over the higher end, in metres. */
  to: THREE.Vector3;
  high: number;
  kind: string;
};

/** Throws whoever stands on it, on the next kick, or at once while the drums are out. Call it from `play`. */
export function pad({ at, radius, to, high, kind }: Pad, cue: Cue, owner: Owner): boolean {
  if (!owner.grounded || Math.hypot(owner.at.x - at.x, owner.at.z - at.z) > radius || Math.abs(owner.at.y - at.y) > 0.5 * owner.size) return false;
  if (since(owner.deeds.last(kind), cue) < 0.3 || (cue.driving && cue.phase > 0.2)) return false;
  owner.deeds.note(kind, cue.time, at, UP);
  owner.body.lob(to, high);
  return true;
}

/** How far a pad is out, for drawing it: down a little under somebody's weight, up at once when it throws, and settling. */
export function sprung({ kind, at, radius }: Pad, cue: Cue, owner: Owner): number {
  const age = since(owner.deeds.last(kind), cue);
  const stood = owner.grounded && Math.hypot(owner.at.x - at.x, owner.at.z - at.z) < radius ? -0.25 : 0;
  return age < 1.5 ? Math.exp(-5 * age) * Math.cos(24 * age) + stood * Math.min(1, age) : stood;
}

/**
 * The ground of a slide that follows a line: a trough `wide` metres across, with sides that curl up to `deep`. Beside
 * it, whatever `beside` says. Give it to `venue.ground` with `slick` near 1 and it takes them down by itself.
 */
export function trough(line: Line, wide: number, deep: number, beside: (x: number, z: number, y: number) => number = () => -Infinity) {
  const point = new THREE.Vector3();
  const middle = new THREE.Vector3();
  return (x: number, z: number, y: number): number => {
    const other = beside(x, z, y);
    line.at(line.nearest(point.set(x, y, z), true), middle);
    const out = Math.hypot(x - middle.x, z - middle.z) / (wide / 2);
    if (out > 1) return other;
    const floor = middle.y + deep * out ** 3;
    // Under a slide they stand on whatever is there.
    return y < middle.y - deep ? other : Math.max(other, floor);
  };
}

const spot = new THREE.Vector3();
const held = new THREE.Vector3();
const course = new THREE.Vector3();
const side = new THREE.Vector3();
const face = new THREE.Vector3();
