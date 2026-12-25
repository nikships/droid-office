import * as THREE from 'three';
import { EYE_HEIGHT, WALK } from '../../../player';
import type { Self } from '../act';
import { footprint, lately, wrap, type Owner } from '../owner';
import { ramp, type Cue } from '../score';
import { under, type Solid, type Venue } from '../venue';

const { lerp, clamp } = THREE.MathUtils;
/** On somebody of size 1, in metres: soles to hips, soles to ankles, and the two halves of a leg. */
const HIP = 0.835;
export const ANKLE = 0.1;
export const THIGH = 0.385;
export const SHIN = 0.37;
const APART = 0.09;
/** How far the hips come down on to a seat. */
const SEATED = 0.17;
/** How far ahead of the hips a foot comes down, at most. */
const REACH = 0.33;
const TURN = Math.PI * 2;

export type Leg = {
  hip: THREE.Vector3;
  knee: THREE.Vector3;
  ankle: THREE.Vector3;
  /** Midway under the ankle, on the sole. */
  sole: THREE.Vector3;
  /** Toes up, in radians, and the way the foot points, as a yaw is. */
  toes: number;
  yaw: number;
  /** 1 with all of the sole on the ground, 0 a step above it. */
  down: number;
};
const leg = (): Leg => ({ hip: new THREE.Vector3(), knee: new THREE.Vector3(), ankle: new THREE.Vector3(), sole: new THREE.Vector3(), toes: 0, yaw: 0, down: 1 });

/** Where a foot is in the owner's own axes: right, up from the soles, and back. */
type Foot = { x: number; y: number; z: number; toes: number };
const mix = (out: Foot, to: Foot, k: number) => {
  out.x = lerp(out.x, to.x, k);
  out.y = lerp(out.y, to.y, k);
  out.z = lerp(out.z, to.z, k);
  out.toes = lerp(out.toes, to.toes, k);
};

const foot: { y: number; on: Solid | null } = { y: 0, on: null };
/** How the ground slopes round a spot at a height of `y`. Gives back how high it is there. */
export function lie(venue: Venue, x: number, z: number, y: number, size: number, slope: { x: number; z: number }) {
  const near = 0.25 * size;
  const high = (dx: number, dz: number) => under(venue, x + dx, z + dz, y, size, foot).y;
  const middle = high(0, 0);
  // A stair is no slope.
  const steep = (a: number, b: number) => (Math.abs(a - b) < 0.9 * near * 2 && Math.abs(a + b - 2 * middle) < 0.12 * near ? (a - b) / (2 * near) : 0);
  slope.x = steep(high(near, 0), high(-near, 0));
  slope.z = steep(high(0, near), high(0, -near));
  return middle;
}

/** What the owner sees of themselves when they look down, worked out from the way they came and what is under them. */
export class Pose {
  readonly legs: readonly [Leg, Leg] = [leg(), leg()];
  /** Where their soles are, or would be if a seat let them. */
  readonly at = new THREE.Vector3();
  readonly hips = new THREE.Vector3();
  /** What is over the hips, out of the owner's own sight but not out of the light. */
  readonly chest = new THREE.Vector3();
  readonly head = new THREE.Vector3();
  /** The way the hips face. */
  yaw = 0;
  size = 1;
  /** Height of what is under them, how it slopes, and how far above it they are in their own sizes. */
  floor = 0;
  readonly slope = { x: 0, z: 0 };
  up = 0;
  /** 0 to 1, how far they are rolled up in a ball. */
  curled = 0;
  shown = true;
  private readonly step = footprint();
  private readonly to: Foot = { x: 0, y: 0, z: 0, toes: 0 };

  follow(cue: Cue, owner: Owner, venue: Venue, self: Self | null = null) {
    const { trail, body, eye, size } = owner;
    const { at, step } = this;
    const pose = self?.pose ?? 'free';
    this.shown = pose !== 'away' && trail.steps.length > 0;
    if (!this.shown) return;
    this.size = size;
    at.copy(self?.seat ?? owner.at);
    let [vx, vz, turned, ground, aloft] = [0, 0, 0, 0, 0];
    lately(cue.time, 0.14, (time, weight, change) => {
      trail.seen(time, step);
      vx += ((step.at.x - step.carried.x) / step.size) * change;
      vz += ((step.at.z - step.carried.z) / step.size) * change;
      turned += wrap(step.way - owner.yaw) * weight;
      ground += step.grounded ? weight : 0;
      aloft += (step.flying ? 1 : step.grounded ? 0 : ramp((step.at.y - step.floor) / step.size, 1.4, 3.2)) * weight;
    });
    const { stride } = trail.seen(cue.time, step)!;
    // Feet stay where they are planted while the owner looks round. In the air nothing holds them there.
    this.yaw = owner.yaw + clamp(turned, -0.9, 0.9) * lerp(0.2, 1, ground);
    const [s, c] = [Math.sin(this.yaw), Math.cos(this.yaw)];
    const pace = Math.hypot(vx, vz);
    // Which way the ground goes by, in their own axes.
    const [across, back] = pace > 1e-3 ? [(vx * c - vz * s) / pace, (vx * s + vz * c) / pace] : [0, -1];
    const going = ramp(pace, 0.25, 1.6) * ground;
    const hard = ramp(pace, WALK, 7);
    const climb = clamp(owner.velocity.y / size, -20, 20);
    const rising = ramp(climb, -3, 3);
    const riding = body.riding ? 1 : 0;
    const gliding = aloft * (1 - riding) * ramp(pace, 3, 9) * (1 - ramp(-climb, 6, 16));
    this.floor = lie(venue, at.x, at.z, at.y, size, this.slope);
    this.up = Math.max(0, (at.y - this.floor) / size);
    // A low seat has the soles under the floor. They come up to it as the owner goes down.
    const sunk = clamp((this.floor - at.y) / size, 0, 0.5);
    const sitting = pose !== 'sit' ? 0 : sunk > 0 ? ramp(sunk, 0, 0.3) : 1;
    const hanging = pose === 'hang' ? 1 : 0;
    const tall = (eye.y - at.y) / size - EYE_HEIGHT;
    const curled = (this.curled = ramp(-tall, 0.3, 0.6) * (1 - body.sliding));

    // Out of the way of the eyes the further they look down, as a neck does it.
    const behind = 0.07 + 0.09 * ramp(-owner.pitch, 0.3, 1.3);
    this.hips.set(0, clamp(HIP - (0.105 + 0.02 * hard) * going - SEATED * sitting + tall, 0.24, HIP + 0.05), behind);
    // Tucked in between the knees in a roll.
    this.head.set(0, EYE_HEIGHT + tall + 0.03 - 0.2 * curled, -0.24 * curled);

    // A stride takes as long as the body says, and a foot is down for as much of it as it takes the floor to go by.
    const rate = 5 + 1.2 * Math.min(pace, 9);
    const reach = Math.min(REACH, (pace / rate) * (Math.PI / 2)) * going;
    const planted = clamp((2 * reach * rate) / Math.max(0.3, pace), 0.6, Math.PI);
    for (const i of [0, 1] as const) {
      const side = i ? 1 : -1;
      const out = this.to;
      out.x = side * (APART + 0.035 * (1 - going));
      out.y = 0;
      out.z = side * 0.03 * (1 - going) + 0.8 * behind;
      out.toes = 0;
      if (going > 0) {
        const p = THREE.MathUtils.euclideanModulo(stride + (i ? Math.PI : 0), TURN);
        const down = p < planted;
        const q = down ? p / planted : (p - planted) / (TURN - planted);
        const on = down ? 1 - 2 * q : -Math.cos(Math.PI * q);
        const lift = down ? 0 : Math.sin(Math.PI * q) ** 1.3;
        out.x += across * on * reach;
        out.z += back * on * reach;
        out.y += lift * (0.07 + 0.13 * hard) * going;
        out.toes = going * (down ? 0.22 * (1 - ramp(q, 0, 0.25)) - 0.4 * ramp(q, 0.7, 1) : lerp(-0.4 - 0.5 * hard, 0.22, ramp(q, 0.1, 0.95)));
      }
      const air = 1 - ground;
      if (air > 0) {
        // Knees up on the way up, and feet down for the floor.
        mix(out, i ? HIGH : LEAD, air * lerp(0.35, 1, rising));
        const flap = Math.sin(cue.time * (9 + i) + i * 2) * 0.03;
        mix(out, { x: side * 0.2, y: 0.24 + flap, z: 0.2 + 0.1 * i, toes: -0.5 }, air * aloft * (1 - riding));
        mix(out, { x: side * 0.07, y: 0.55 + flap, z: 0.78, toes: -1.2 }, gliding);
      }
      if (riding) {
        const sway = Math.sin(cue.time * 2.3 + i * 0.5);
        mix(out, hanging ? { x: side * 0.09, y: -0.02, z: 0.1 + 0.08 * sway, toes: -0.55 } : { x: side * 0.15, y: 0, z: side * 0.07, toes: 0 }, air);
      }
      if (sitting) mix(out, { x: side * 0.12, y: sunk, z: -0.42, toes: 0.05 }, sitting);
      mix(out, { x: side * 0.13, y: 0.02 + 0.05 * i, z: -0.5 - 0.07 * i, toes: 0.5 }, body.sliding);
      mix(out, { x: side * 0.12, y: 0.08, z: -0.26, toes: 0.2 }, curled);
      this.set(i, out, venue, ground, s, c);
    }
    for (const [p, from] of [
      [this.hips, at],
      [this.head, owner.at],
    ] as const)
      p.set(from.x + (p.x * c + p.z * s) * size, at.y + p.y * size, from.z + (p.z * c - p.x * s) * size);
    this.chest.lerpVectors(this.hips, this.head, 0.54 + 0.06 * curled);
  }

  private set(i: 0 | 1, to: Foot, venue: Venue, ground: number, s: number, c: number) {
    const { at, size } = this;
    const own = this.legs[i];
    const side = i ? 1 : -1;
    const place = (out: THREE.Vector3, x: number, y: number, z: number) => out.set(at.x + (x * c + z * s) * size, at.y + y * size, at.z + (z * c - x * s) * size);
    place(own.sole, to.x, to.y, to.z);
    if (ground > 0) {
      // Each foot on its own stair.
      const { y } = under(venue, own.sole.x, own.sole.z, at.y, size, foot);
      if (Math.abs(y - at.y) < 0.32 * size) own.sole.y += (y - at.y) * ground;
    }
    const { hips } = this;
    place(own.hip, hips.x + side * APART, hips.y, hips.z);
    own.toes = to.toes;
    own.yaw = this.yaw - side * 0.14;
    own.down = 1 - ramp(to.y, 0, 0.25);
    // The ankle stays over the ball of the foot as the heel comes up.
    const tipped = Math.min(0, to.toes);
    own.ankle.copy(own.sole);
    own.ankle.y += (ANKLE * Math.cos(tipped) - 0.12 * Math.sin(tipped)) * size;
    const line = reach.subVectors(own.ankle, own.hip);
    const far = line.length();
    const most = (THIGH + SHIN - 0.002) * size;
    const long = clamp(far, 0.2 * size, most);
    line.divideScalar(Math.max(1e-9 * size, far));
    if (long !== far) {
      own.sole.sub(own.ankle);
      own.ankle.copy(own.hip).addScaledVector(line, long);
      own.sole.add(own.ankle);
    }
    const along = (long * long + (THIGH * THIGH - SHIN * SHIN) * size * size) / (2 * long);
    const bent = Math.sqrt(Math.max(0, (THIGH * size) ** 2 - along * along));
    // Knees go forward and a little out, and up where the foot is out in front.
    const fore = knees.set(-s + side * 0.16 * c, 0.02 + Math.max(0, -line.x * s - line.z * c), -c - side * 0.16 * s);
    fore.addScaledVector(line, -fore.dot(line));
    if (fore.lengthSq() < 1e-6) fore.set(0, 1, 0).addScaledVector(line, -line.y);
    own.knee.copy(own.hip).addScaledVector(line, along).addScaledVector(fore.normalize(), bent);
  }
}
const LEAD: Foot = { x: -0.1, y: 0.2, z: -0.12, toes: -0.15 };
const HIGH: Foot = { x: 0.11, y: 0.13, z: 0.17, toes: -0.6 };
const reach = new THREE.Vector3();
const knees = new THREE.Vector3();
