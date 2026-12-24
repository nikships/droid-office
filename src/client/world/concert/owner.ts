import * as THREE from 'three';
import type { Body } from './body';
import type { Cue } from './score';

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
  strength: number;
  /** Which one, for an emote. */
  what?: string;
};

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
export type Footprint = { time: number; at: THREE.Vector3; yaw: number; size: number; grounded: boolean };
export const footprint = (): Footprint => ({ time: 0, at: new THREE.Vector3(), yaw: 0, size: 1, grounded: true });

const LONGEST = 2400;
/** How much of the way here comes along into the next place, in seconds. */
const BROUGHT = 6;

/** The way the owner came, frame by frame, so a place can run them back along it and friends can walk in their steps. */
export class Trail {
  readonly steps: Footprint[] = [];

  note({ time, at, yaw, size, grounded }: Footprint) {
    if (this.steps.length && time <= this.steps.at(-1)!.time) return;
    const step = this.steps.length < LONGEST ? footprint() : this.steps.shift()!;
    step.at.copy(at);
    this.steps.push(Object.assign(step, { time, yaw, size, grounded }));
  }
  /** Where they were at a moment, or null for one before they came. */
  when(time: number, out: Footprint): Footprint | null {
    const { steps } = this;
    if (!steps.length || time < steps[0].time) return null;
    let low = 0;
    let high = steps.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (steps[middle].time <= time) low = middle;
      else high = middle - 1;
    }
    const a = steps[low];
    const b = steps[Math.min(low + 1, steps.length - 1)];
    const k = b.time > a.time ? THREE.MathUtils.clamp((time - a.time) / (b.time - a.time), 0, 1) : 0;
    out.at.lerpVectors(a.at, b.at, k);
    return Object.assign(out, { time, yaw: a.yaw + Math.atan2(Math.sin(b.yaw - a.yaw), Math.cos(b.yaw - a.yaw)) * k, size: THREE.MathUtils.lerp(a.size, b.size, k), grounded: a.grounded });
  }
  rewind(time: number) {
    while (this.steps.length && this.steps.at(-1)!.time > time + 1e-3) this.steps.pop();
  }
  /** The last few seconds of another place's trail, in this one's metres. */
  bring(from: Trail, to: THREE.Matrix4, turn: number, scale: number) {
    this.clear();
    const until = from.steps.at(-1)?.time ?? 0;
    for (const step of from.steps) if (step.time > until - BROUGHT) this.steps.push({ ...step, at: step.at.clone().applyMatrix4(to), yaw: step.yaw + turn, size: step.size * scale });
  }
  clear() {
    this.steps.length = 0;
  }
}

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
  /** For `play` and `press` only: launch it, shove it, hold it. Everything else reads the fields above. */
  readonly body: Body;
};

export function newOwner(body: Body): Owner {
  return { here: false, at: new THREE.Vector3(), eye: new THREE.Vector3(), ahead: new THREE.Vector3(0, 0, -1), velocity: new THREE.Vector3(), yaw: 0, pitch: 0, size: 1, grounded: true, deeds: new Deeds(), trail: new Trail(), body };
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
