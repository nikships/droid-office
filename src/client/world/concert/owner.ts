import * as THREE from 'three';
import type { Body } from './body';
import type { Cue } from './score';
import type { Thrown } from './thrown';

/** Something the owner did, and the moment of the song they did it. */
export type Deed = {
  /** Counts up from 1, so a deed can seed whatever is random about its effect. */
  id: number;
  /** 'jump', 'land', 'launch', 'step', 'bump', 'press', 'throw' and 'emote' are noted for you. Note your own with any other word. */
  kind: string;
  time: number;
  /** Where the feet were, or whatever place the act gives it. */
  at: THREE.Vector3;
  /** The way they were looking. */
  toward: THREE.Vector3;
  /** Landings and launches: how fast, in the owner's sizes a second. */
  strength: number;
  /** Which one, for an emote. */
  what?: string;
  /** For a throw: all of its way. */
  thrown?: Thrown;
};

/** The most of the owner's workers who come along. */
export const PARTY = 4;
const KEPT = 400;

/**
 * What the owner has done in a place since they came in. Effects are drawn from this and the clock, never from a
 * running total, so a paused frame, a slow frame and a preview all show the same thing.
 */
export class Deeds {
  readonly log: Deed[] = [];
  private made = 0;

  note(kind: string, time: number, at: THREE.Vector3, toward: THREE.Vector3 = AHEAD, strength = 1, what?: string): Deed {
    const deed = { id: ++this.made, kind, time, at: at.clone(), toward: toward.clone(), strength, what };
    if (this.log.length >= KEPT) this.log.shift();
    this.log.push(deed);
    return deed;
  }
  last(kind: string): Deed | undefined {
    return this.log.findLast((deed) => deed.kind === kind);
  }
  all(kind: string): Deed[] {
    return this.log.filter((deed) => deed.kind === kind);
  }
  /** Forgets whatever a step back in time has undone. */
  rewind(time: number) {
    while (this.log.length && this.log.at(-1)!.time > time + 1e-3) this.log.pop();
  }
  clear() {
    this.log.length = 0;
    this.made = 0;
  }
}

/** Where somebody was at one moment of the song. */
export type Footprint = {
  time: number;
  at: THREE.Vector3;
  yaw: number;
  pitch: number;
  size: number;
  grounded: boolean;
  /** In the air for good: flying, falling or on a ride, and not just off the ground for a moment. */
  flying: boolean;
  /** The way they were going, as a yaw. It turns with their feet, and drifts after their eyes only once those have left it behind. */
  way: number;
  /** How far they had gone on their own feet, in owner sizes. */
  path: number;
  /** Height of the last thing they stood on. */
  floor: number;
  /** Counts through their stride. */
  stride: number;
  /** How far whatever they stood on had carried them by then. */
  carried: THREE.Vector3;
};
export const footprint = (): Footprint => ({ time: 0, at: new THREE.Vector3(), yaw: 0, pitch: 0, size: 1, grounded: true, flying: false, way: 0, path: 0, floor: 0, stride: 0, carried: new THREE.Vector3() });
/** What has to be known to leave one. The rest follows from the one before. */
export type Step = Pick<Footprint, 'time' | 'at' | 'yaw' | 'size' | 'grounded'> & { pitch?: number; flying?: boolean; stride?: number; carried?: THREE.Vector3 };

const LONGEST = 2400;
/** How much of the way here comes along into the next place, in seconds. */
const BROUGHT = 6;
/** Metres somebody goes before their way has turned after them, how far they can look round before it does, and how fast. */
const LEASH = 2.4;
const GLANCE = 0.95;
const STROLL = 0.9;
export const wrap = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));

/** The way the owner came, frame by frame, so a place can run them back along it and friends can walk in their steps. */
export class Trail {
  readonly steps: Footprint[] = [];

  note({ time, at, yaw, pitch = 0, size, grounded, flying = false, stride = 0, carried }: Step) {
    const before = this.steps.at(-1);
    if (before && time <= before.time) return;
    let way = before?.way ?? yaw;
    let path = before?.path ?? 0;
    let floor = grounded ? at.y : (before?.floor ?? at.y);
    if (before) {
      const dx = at.x - before.at.x - ((carried?.x ?? 0) - before.carried.x);
      const dz = at.z - before.at.z - ((carried?.z ?? 0) - before.carried.z);
      const gone = Math.hypot(dx, dz) / size;
      if (gone > 1e-5) way += Math.sin(wrap(Math.atan2(-dx, -dz) - way)) * Math.min(1, gone / LEASH);
      const round = wrap(yaw - way);
      if (Math.abs(round) > GLANCE) way += (round - Math.sign(round) * GLANCE) * (1 - Math.exp(-STROLL * (time - before.time)));
      path += gone;
      // What carried them took the floor with it.
      if (!grounded) floor += (carried?.y ?? 0) - before.carried.y;
    }
    const step = this.steps.length < LONGEST ? footprint() : this.steps.shift()!;
    step.at.copy(at);
    if (carried) step.carried.copy(carried);
    else step.carried.set(0, 0, 0);
    this.steps.push(Object.assign(step, { time, yaw, pitch, size, grounded, flying, way, path, floor, stride }));
  }
  /** The last step at or before a moment, or -1. */
  index(time: number): number {
    const { steps } = this;
    if (!steps.length || time < steps[0].time) return -1;
    let low = 0;
    let high = steps.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (steps[middle].time <= time) low = middle;
      else high = middle - 1;
    }
    return low;
  }
  /** Where they were at a moment, or null for one before they came. */
  when(time: number, out: Footprint): Footprint | null {
    const { steps } = this;
    const low = this.index(time);
    if (low < 0) return null;
    const a = steps[low];
    const b = steps[Math.min(low + 1, steps.length - 1)];
    const k = b.time > a.time ? THREE.MathUtils.clamp((time - a.time) / (b.time - a.time), 0, 1) : 0;
    const { lerp } = THREE.MathUtils;
    out.at.lerpVectors(a.at, b.at, k);
    out.carried.lerpVectors(a.carried, b.carried, k);
    return Object.assign(out, {
      time,
      yaw: a.yaw + wrap(b.yaw - a.yaw) * k,
      pitch: lerp(a.pitch, b.pitch, k),
      way: a.way + wrap(b.way - a.way) * k,
      size: lerp(a.size, b.size, k),
      path: lerp(a.path, b.path, k),
      floor: lerp(a.floor, b.floor, k),
      stride: lerp(a.stride, b.stride, k),
      grounded: a.grounded,
      flying: a.flying,
    });
  }
  /** The same, but somebody who had not come yet stood where they came in. Null only when nobody ever came. */
  seen(time: number, out: Footprint): Footprint | null {
    return this.steps.length ? this.when(Math.max(time, this.steps[0].time), out) : null;
  }
  /** Where they were when they had come this far on their own feet, or null if that was before anybody was watching. */
  along(path: number, out: Footprint): Footprint | null {
    const { steps } = this;
    if (!steps.length || path < steps[0].path) return null;
    let low = 0;
    let high = steps.length - 1;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (steps[middle].path >= path) high = middle;
      else low = middle + 1;
    }
    return this.when(steps[low].time, out);
  }
  rewind(time: number) {
    while (this.steps.length && this.steps.at(-1)!.time > time + 1e-3) this.steps.pop();
  }
  /** The last few seconds of another place's trail, in this one's metres. */
  bring(from: Trail, to: THREE.Matrix4, turn: number, scale: number) {
    this.clear();
    const until = from.steps.at(-1)?.time ?? 0;
    const start = to.elements[13];
    const height = to.elements[5];
    for (const step of from.steps)
      if (step.time > until - BROUGHT)
        this.steps.push({
          ...step,
          at: step.at.clone().applyMatrix4(to),
          carried: step.carried.clone().applyAxisAngle(UP, turn).multiplyScalar(scale),
          yaw: step.yaw + turn,
          way: step.way + turn,
          floor: step.floor * height + start,
          size: step.size * scale,
        });
  }
  clear() {
    this.steps.length = 0;
  }
}

const TAPS = 8;
/**
 * A moving average over the last `seconds` of the song, heaviest in the middle. `sample` is called with moments and
 * weights that sum to 1, and with how fast each weight is changing. Whatever jumps in the history slides through it,
 * so this is how something that may not remember anything still never pops.
 */
export function lately(time: number, seconds: number, sample: (time: number, weight: number, change: number) => void) {
  const every = seconds / TAPS;
  const first = Math.floor(time / every);
  for (let i = 0; i < TAPS; i++) {
    const at = (first - i) * every;
    const x = ((time - at) / seconds) * Math.PI * 2;
    sample(at, (1 - Math.cos(x)) / TAPS, (Math.sin(x) * Math.PI * 2) / seconds / TAPS);
  }
}

/** One of the owner's own workers, come along to the show. */
export type Friend = {
  /** Null for a stranger, who fills in when the office is empty. */
  name: string | null;
  color: string;
  /** The soles of the feet. */
  readonly at: THREE.Vector3;
  /** The way they face, as the owner's yaw is. */
  yaw: number;
  size: number;
  /** 0 not here, 1 all here. */
  present: number;
  /** Below 1 the owner sees through them, for as long as they can't get out of the way. */
  solid: number;
};

/** The owner as one place sees them, in that place's own metres. */
export type Owner = {
  /** False while the place is only seen through a seam and the body is still, or already, in another. */
  here: boolean;
  /** The soles of the feet. */
  readonly at: THREE.Vector3;
  readonly eye: THREE.Vector3;
  /** Unit vector along their gaze. */
  readonly ahead: THREE.Vector3;
  readonly velocity: THREE.Vector3;
  yaw: number;
  pitch: number;
  /** 1 is as tall as in the office. */
  size: number;
  grounded: boolean;
  readonly deeds: Deeds;
  /** The way they came. Written while they are here. */
  readonly trail: Trail;
  /** The workers who came along, where this place has them right now. The director moves them before it asks a place to pose. */
  friends: readonly Friend[];
  /** For `play` and `press` only: launch it, shove it, hold it. Everything else reads the fields above. */
  readonly body: Body;
};

export function newOwner(body: Body): Owner {
  return {
    here: false,
    at: new THREE.Vector3(),
    eye: new THREE.Vector3(),
    ahead: new THREE.Vector3(0, 0, -1),
    velocity: new THREE.Vector3(),
    yaw: 0,
    pitch: 0,
    size: 1,
    grounded: true,
    deeds: new Deeds(),
    trail: new Trail(),
    friends: [],
    body,
  };
}

/** Yaw from one point to another, with -z as 0. */
export const bearing = (from: THREE.Vector3, to: THREE.Vector3) => Math.atan2(from.x - to.x, from.z - to.z);

/** Where the body is, seen from a place it maps into with `to`, a turn and a scale. */
export function watch(owner: Owner, body: Body, to: THREE.Matrix4 | null = null, turn = 0, scale = 1) {
  owner.at.copy(body.pos);
  body.eye(owner.eye);
  owner.velocity.copy(body.velocity);
  owner.yaw = body.yaw + turn;
  owner.pitch = body.pitch;
  owner.size = body.size * scale;
  owner.grounded = body.grounded;
  owner.ahead.set(-Math.sin(owner.yaw) * Math.cos(body.pitch), Math.sin(body.pitch), -Math.cos(owner.yaw) * Math.cos(body.pitch));
  if (!to) return;
  owner.at.applyMatrix4(to);
  owner.eye.applyMatrix4(to);
  owner.velocity.applyAxisAngle(UP, turn).multiplyScalar(scale);
}
const UP = new THREE.Vector3(0, 1, 0);
const AHEAD = new THREE.Vector3(0, 0, -1);

/** Seconds since a deed, or Infinity if it never happened. */
export const since = (deed: Deed | undefined, cue: Pick<Cue, 'time'>) => (deed ? cue.time - deed.time : Infinity);
