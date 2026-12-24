import * as THREE from 'three';
import type { Grip } from './concert/act';
import type { BodyCue } from './concert/body';
import { RELEASE } from './concert/thrown';
import { blend, type HandShape, newShape, SHAPES } from './glove';
import { sampleTrack, tr } from './gun-motion';
import type { HandOffset } from './hand-life';
import { Spring } from './spring';

/** What the owner's hands need to know about a frame of a show. Lengths are in the owner's own sizes. */
export type HandsOn = {
  grip: Grip;
  /** Something real in the place that they are on: midway between the hands from the eyes, right, up and back, on the level. */
  handle: {
    at: THREE.Vector3;
    /** Turned from where the owner looks. */
    yaw: number;
    roll: number;
    apart: number;
    /** A rope for each hand, not a rail across, and the way up it when it leans. */
    upright?: boolean | THREE.Vector3;
    /** A click moves the thing, and the hands with it. */
    works?: boolean;
    /** The one hand that is on it, or 0 for both. */
    only?: 1 | -1 | 0;
  } | null;
  /** What a click just did, and with which hand. */
  did: { kind: 'press' | 'throw'; side: 1 | -1 } | null;
  /** Right, up and back, a second, on the level. */
  speed: THREE.Vector3;
  /** Towards the brightest thing about, the same way. */
  light: THREE.Vector3;
  pitch: number;
  /** Seconds until the ground, as they are falling now. Infinity when they are not. */
  meets: number;
  cues: readonly BodyCue[];
  kick: number;
  /** There is something here that a click would work, so a hand is ready for it. */
  ready?: boolean;
  /** Vertical field of view the place is seen with, in degrees. The hands have their own. */
  lens: number;
};

const { clamp, degToRad, smoothstep } = THREE.MathUtils;
/** `free` is what a show makes of the office's own hands: down, and up again only for a reason. */
const HELD = ['fly', 'fall', 'hang', 'hold', 'steer', 'push'] as const;
const GRIPS = ['free', ...HELD] as const;
/** Grips that are on something, so a jolt moves the owner and hardly the hands. */
const FIRM: ReadonlySet<Grip> = new Set(['hang', 'hold', 'steer', 'push']);
/** How much of looking up and down the hands stay out of, when the place doesn't say where the thing is. */
const LEVEL: Record<(typeof GRIPS)[number], number> = { free: 0, fly: 0.12, fall: 0.2, hang: 0.85, hold: 0.55, steer: 0.55, push: 0.35 };
const HANDS_LENS = 55;
/** From the middle of what a fist is closed round to its wrist, and half the height of a fist. */
const CLOSED = new THREE.Vector3(0, 0.031, 0.047);
const FIST = 0.047;
/** Past an arm's length a hand lets go. */
const ARM = 0.72;

type Pose = { at: THREE.Vector3; turn: THREE.Quaternion };
const turned = new THREE.Euler();
/** `x` is out from the middle, and turns are the right hand's. The left mirrors them. */
function put(out: Pose, side: 1 | -1, x: number, y: number, z: number, pitch: number, yaw: number, tilt: number) {
  out.at.set(side * x, y, z);
  out.turn.setFromEuler(turned.set(pitch, side * yaw, side * tilt));
}

const SPREAD = blend(SHAPES.relaxed, SHAPES.open, 0.75, newShape());
const AFLOAT = blend(SHAPES.relaxed, SHAPES.cup, 0.45, newShape());
const CAUGHT = blend(SHAPES.relaxed, SHAPES.open, 0.55, newShape());
/** Fingers nobody is thinking about. */
const EASY = blend(SHAPES.relaxed, SHAPES.cup, 0.75, newShape());
const AIR = { fly: newShape(), fall: newShape() };
const HOLDS: Record<(typeof GRIPS)[number], HandShape> = { free: EASY, ...AIR, hang: SHAPES.rung, hold: SHAPES.rung, steer: SHAPES.rung, push: SHAPES.flat };

const THROW = 0.62;
const TOSS = {
  x: tr(0, 0, 0.07, -0.01, 'out', 0.13, 0.08, 0.27, 0.16, 'out', THROW, 0),
  y: tr(0, 0, 0.07, 0.21, 'out', 0.12, 0.22, 0.27, 0.0, 'out', THROW, 0),
  z: tr(0, 0, 0.07, 0.1, 'out', 0.13, -0.17, 'out', 0.27, -0.13, THROW, 0),
  pitch: tr(0, 0, 0.07, 1.2, 'out', 0.13, 0.35, 0.27, -0.4, 'out', THROW, 0),
  bend: tr(0, 0, 0.07, 0.5, 'out', 0.14, -0.5, 'out', 0.3, -0.35, THROW, 0),
  tilt: tr(0, 0, 0.07, -0.25, 0.27, 0.3, THROW, 0),
  elbow: tr(0, 0, 0.05, 1, 0.4, 1, THROW, 0),
};

/** Where a sleeve runs to, below the picture, for the right hand. */
export const ELBOW_AT = new THREE.Vector3(0.39, -0.46, -0.17);
const SHOULDER = new THREE.Vector3(0.21, -0.3, 0.08);
/** Metres from the wrist to the elbow, and on to the shoulder. Somebody reaching further is drawn with longer arms. */
export const FOREARM = 0.29;
export const UPPER_ARM = 0.3;
/** The way elbows point, for the right arm: down and out, and flared wide on a bar overhead, or they cross the picture. */
const DOWN = new THREE.Vector3(0.75, -0.66, 0.05);
const FLARED = new THREE.Vector3(1, 0.7, 0.2);

/** Where the elbow goes between a wrist and a shoulder. */
export function bend(wrist: THREE.Vector3, shoulder: THREE.Vector3, pole: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
  limb.subVectors(shoulder, wrist);
  const far = Math.max(1e-4, limb.length());
  limb.divideScalar(far);
  const reach = Math.max(1, far / ((FOREARM + UPPER_ARM) * 0.94));
  const [lower, upper] = [FOREARM * reach, UPPER_ARM * reach];
  const along = clamp((lower * lower - upper * upper + far * far) / (2 * far), -lower, lower);
  out.copy(pole).addScaledVector(limb, -pole.dot(limb)).normalize();
  return out
    .multiplyScalar(Math.sqrt(Math.max(0, lower * lower - along * along)))
    .addScaledVector(limb, along)
    .add(wrist);
}
const limb = new THREE.Vector3();

/** A hand's own pose and how much of it there is. */
type Held = Pose & {
  shape: ReturnType<typeof newShape>;
  weight: number;
  /** How much the other hand has the thing alone. */
  spared: number;
  shoulder: THREE.Vector3;
  pole: THREE.Vector3;
  throwing: number;
};
const newHeld = (): Held => ({ at: new THREE.Vector3(), turn: new THREE.Quaternion(), shape: newShape(), weight: 0, spared: 0, shoulder: SHOULDER.clone(), pole: DOWN.clone(), throwing: -1 });

const pose: Pose = { at: new THREE.Vector3(), turn: new THREE.Quaternion() };
const level = new THREE.Quaternion();
const heading = new THREE.Quaternion();
const X = new THREE.Vector3(1, 0, 0);
const Y = new THREE.Vector3(0, 1, 0);

/**
 * The owner's hands in a show: what they hold on to, what the air does to them, and how they meet the ground. Every
 * pose has a weight on a critically damped spring and the weights add up to one, so no change of grip ever shows a seam.
 */
export class HandGrips {
  readonly right = newHeld();
  readonly left = newHeld();
  /** Where weight has thrown both hands, before the arms catch up. */
  readonly jolt = new THREE.Vector3();
  private readonly weights = Object.fromEntries(GRIPS.map((grip) => [grip, new Spring(150, 24.5)])) as Record<(typeof GRIPS)[number], Spring>;
  private readonly thrown = [new Spring(130, 15), new Spring(130, 15), new Spring(130, 15)];
  private readonly was = new THREE.Vector3();
  private readonly braced = new Spring(260, 32);
  private brace = 0;
  private lean = 0;
  private climb = 0;
  private rush = 0;
  private strain = 0;
  /** How much they are moving to the song, how fast they are running and how far off the ground, eased. */
  private groove = 0;
  private haste = 0;
  private aloft = 0;
  private ready = 0;
  private beat = 0;
  /** How much of them is in the air, on nothing. */
  private airy = 0;
  private near = { at: new THREE.Vector3(), yaw: 0, roll: 0, apart: 0.36, upright: false, up: new THREE.Vector3(0, 1, 0), known: 0, only: 0 };
  private showing = false;

  /** Whether any of it shows, so an office with no show in it pays nothing. */
  get active() {
    return this.showing;
  }

  update(dt: number, t: number, on: HandsOn | null, still: boolean, stride: number, walking: boolean, life: { right: HandOffset; left: HandOffset }) {
    if (!on && !this.showing) return;
    const held = this.firmness();
    let sum = 0;
    for (const grip of GRIPS) sum += Math.abs(this.weights[grip].step(on?.grip === grip ? 1 : 0, dt));
    this.showing = !!on || sum > 1e-3 || this.right.throwing >= 0 || this.left.throwing >= 0;
    const firm = this.firmness();
    this.feel(dt, on, still, firm);
    this.airy = clamp(this.weights.fly.value + this.weights.fall.value, 0, 1);
    // Air opens a hand: loose while they hang in it, spread flat out only by the wind.
    blend(AFLOAT, SPREAD, this.rush, AIR.fly);
    blend(CAUGHT, SHAPES.open, this.rush, AIR.fall);
    if (on?.did?.kind === 'throw') (on.did.side === 1 ? this.right : this.left).throwing = 0;
    for (const [hand, side] of [
      [this.right, 1],
      [this.left, -1],
    ] as const) {
      const spared = this.near.only === -side ? 1 : 0;
      hand.spared = held < 0.02 ? spared : hand.spared + (spared - hand.spared) * (1 - Math.exp(-12 * dt));
      this.settle(hand, side, t, on?.pitch ?? 0, on?.lens ?? HANDS_LENS, firm, stride, walking);
      this.flutter(side === 1 ? life.right : life.left, side, t, still ? 0 : 1 - firm);
      this.toss(hand, side === 1 ? life.right : life.left, dt);
    }
  }

  private firmness() {
    const { hang, hold, steer, push } = this.weights;
    return clamp(hang.value + hold.value + steer.value + push.value, 0, 1);
  }

  /** What the air and the ground do to a pair of arms. */
  private feel(dt: number, on: HandsOn | null, still: boolean, firm: number) {
    const speed = on?.speed;
    const near = (from: number, to: number, rate: number) => from + (to - from) * (1 - Math.exp(-rate * dt));
    const fast = speed?.length() ?? 0;
    this.rush = near(this.rush, still ? 0 : smoothstep(fast, 5, 30), 6);
    this.lean = near(this.lean, clamp((speed?.x ?? 0) / 10, -1, 1), 5);
    this.climb = near(this.climb, clamp((speed?.y ?? 0) / 14, -1, 1), 5);
    if (on?.handle) {
      const { at, yaw, roll, apart, upright = false, only = 0 } = on.handle;
      this.near.at.copy(at);
      Object.assign(this.near, { yaw, roll, apart: only ? 0 : apart, upright: !!upright, only, known: near(this.near.known, 1, 14) });
      this.near.up.copy(upright instanceof THREE.Vector3 ? upright : Y);
    } else if (on && FIRM.has(on.grip)) {
      this.near.known = near(this.near.known, 0, 9);
      this.near.only = 0;
    }
    this.strain = near(this.strain, walking(on), 5);
    this.haste = near(this.haste, still ? 0 : smoothstep(Math.hypot(speed?.x ?? 0, speed?.z ?? 0), 5.5, 7.5), 5);
    this.groove = near(this.groove, still ? 0 : (on?.kick ?? 0) * (1 - 0.8 * this.strain), 1.1);
    this.beat = near(this.beat, still ? 0 : (on?.kick ?? 0), 16);
    this.aloft = near(this.aloft, still || !on || on.meets === Infinity ? 0 : 1, 6);
    this.ready = near(this.ready, on?.ready && on.grip === 'free' ? 1 : 0, 7);

    if (dt > 0 && speed) {
      // What they are really on moves with the body, so nothing throws them off it.
      const give = still ? 0 : 1 - (0.7 + 0.3 * this.near.known) * firm;
      const axes = ['x', 'y', 'z'] as const;
      axes.forEach((axis, i) => {
        // Hands have weight: the body changes speed first. A place that teleports them must not fling the arms off.
        const kicked = clamp(speed[axis] - this.was[axis], -15, 15);
        this.thrown[i].velocity -= kicked * (axis === 'y' ? 0.062 : 0.03) * give;
        this.jolt[axis] = clamp(this.thrown[i].step(0, dt), -0.13, 0.13);
      });
      this.was.copy(speed);
    } else if (!speed) this.jolt.set(0, 0, 0);
    if (on && !still) this.jolt.y -= 0.005 * on.kick * (1 - firm);

    // Arms come up to meet the ground a moment before it arrives, and take it when it does.
    for (const { kind, strength } of on?.cues ?? []) if (kind === 'land') this.brace = Math.max(this.brace, clamp((strength - 5) / 15, 0, 1));
    const hard = clamp((-(speed?.y ?? 0) - 7) / 12, 0, 1);
    const coming = on ? 0.75 * hard * (1 - smoothstep(on.meets, 0.08, 0.34)) : 0;
    this.brace *= Math.exp(-dt * 5.5);
    this.braced.step(still ? 0 : Math.max(this.brace, coming) * (1 - firm), dt);
  }

  private settle(hand: Held, side: 1 | -1, t: number, pitch: number, lens: number, firm: number, stride: number, walking: boolean) {
    let total = 0;
    const mix = (share: number, shape: HandShape) => {
      if (share >= 1) {
        hand.at.copy(pose.at);
        hand.turn.copy(pose.turn);
        blend(shape, shape, 0, hand.shape);
      } else {
        hand.at.lerp(pose.at, share);
        hand.turn.slerp(pose.turn, share);
        blend(hand.shape, shape, share, hand.shape);
      }
    };
    // What a hand lets go of, because it is out of reach or the other hand has it, it doesn't hold at all.
    let spare = 0;
    for (const grip of HELD) {
      let weight = clamp(this.weights[grip].value, 0, 1);
      if (weight < 1e-3) continue;
      this.strike(grip, side, t, stride, walking);
      this.place(grip, side, pitch, lens);
      if (FIRM.has(grip)) {
        const kept = weight * (1 - hand.spared) * (1 - smoothstep(pose.at.length(), ARM, ARM + 0.25));
        spare += weight - kept;
        weight = kept;
      }
      total += weight;
      if (weight > 0) mix(weight / total, HOLDS[grip]);
    }
    const free = clamp(this.weights.free.value + spare, 0, 1);
    if (free > 1e-3) {
      this.strike('free', side, t, stride, walking);
      total += free;
      mix(free / total, HOLDS.free);
    }
    total = Math.min(1, total);
    const brace = clamp(this.braced.value, 0, 1);
    if (brace > 1e-3) {
      put(pose, side, 0.27, -0.13 - 0.05 * this.brace, -0.47, 0.72, -0.12, -0.3);
      total = 1 - (1 - total) * (1 - brace);
      mix(brace / total, SHAPES.open);
    }
    hand.weight = total;
    // Shoulders stay where they are while the head looks up and down. Hands that are on nothing go with the head.
    level.setFromAxisAngle(X, -pitch * (0.45 + 0.55 * firm));
    hand.shoulder.copy(SHOULDER).applyQuaternion(level);
    hand.shoulder.x *= side;
    hand.pole
      .copy(DOWN)
      .lerp(FLARED, clamp(this.weights.hang.value + 0.5 * this.weights.fall.value, 0, 1))
      .applyQuaternion(level);
    hand.pole.x *= side;
  }

  /** Puts an arm's elbow where it goes for a wrist, and says where its shoulder is. */
  elbow(side: 1 | -1, wrist: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
    const { shoulder, pole } = side === 1 ? this.right : this.left;
    bend(wrist, shoulder, pole, out);
    return shoulder;
  }

  /** Where a grip has the right hand, and the mirror of it for the left, on a head that looks level. */
  private strike(grip: (typeof GRIPS)[number], side: 1 | -1, t: number, stride: number, walking: boolean) {
    const { lean, climb, rush, strain } = this;
    if (grip === 'free') {
      const { haste, groove, aloft, beat } = this;
      const ready = side === 1 ? this.ready : 0.25 * this.ready;
      // Arms swing against the legs, and pump when they run.
      const swing = Math.sin(stride) * side * strain;
      const drift = Math.sin(t * 0.9 + side) * (1 - strain);
      // Reasons to be up here: the song, a jump, the air going by, a fast run, something to press.
      const up = groove * (0.1 + 0.05 * beat) + 0.075 * aloft + 0.05 * rush + 0.02 * haste + 0.075 * ready + swing * (0.012 + 0.05 * haste);
      put(
        pose,
        side,
        0.262 + 0.03 * aloft - 0.03 * groove - 0.045 * haste * (0.5 + 0.5 * swing) - 0.03 * ready,
        -0.222 + up + 0.004 * drift - 0.007 * side,
        -0.455 - swing * (0.03 + 0.05 * haste) - 0.03 * ready,
        0.12 + 0.5 * haste + 0.35 * groove + 0.2 * aloft + 0.06 * swing - 0.05 * beat,
        0.2 + 0.12 * haste,
        -0.95 + 0.55 * aloft + 0.5 * ready + 0.25 * groove + 0.04 * drift,
      );
    } else if (grip === 'fly') {
      const beat = Math.sin(t * 1.35 + side * 0.4);
      // Wings: the arms bank with the turn, ride up in a dive and sweep back as it gets faster.
      // With no wind to lie on they tread it, a little lower and never both the same.
      const calm = 1 - rush;
      const tread = calm * Math.sin(t * 1.1 + side * 1.3);
      put(
        pose,
        side,
        0.315 + 0.025 * rush - 0.02 * calm + 0.02 * tread,
        -0.125 - side * lean * 0.08 - 0.05 * climb + 0.012 * beat - calm * (0.055 + 0.012 * side) + 0.022 * calm * Math.cos(t * 1.1 + side * 1.3),
        -0.5 + 0.05 * rush + 0.03 * calm * (1 + side * 0.4),
        0.34 - 0.3 * climb + calm * (0.18 + 0.16 * Math.cos(t * 1.1 + side * 0.6)),
        0.1 - 0.15 * rush + 0.14 * tread,
        0.16 - side * lean * 0.5 + 0.05 * beat - calm * (0.5 + 0.12 * side) + 0.16 * tread,
      );
    } else if (grip === 'fall') {
      const swim = Math.sin(t * 2.6 + side * 1.1);
      put(
        pose,
        side,
        0.345 + 0.018 * swim,
        0.02 + 0.03 * rush - side * lean * 0.07 + 0.03 * Math.sin(t * 3.3 + side * 2),
        -0.46 + 0.012 * side,
        0.62 + 0.25 * rush + 0.16 * swim,
        -0.5 - side * lean * 0.2 + 0.1 * Math.sin(t * 1.9 + side),
        -0.32 - side * lean * 0.3 - 0.12 * swim,
      );
    } else if (grip === 'hang') put(pose, side, 0.272, 0.284, -0.57, 1.3, 0.3, 0.12);
    else if (grip === 'hold' && this.near.upright) put(pose, side, 0.24, -0.12, -0.45, 0.4, 0.12, -1.3);
    else if (grip === 'hold') put(pose, side, 0.18, -0.145, -0.47, 0.12, 0.1, -0.1);
    else if (grip === 'steer') {
      // Ten to two on a wheel, and round with it.
      const round = 0.72 + side * clamp(lean * 1.1 + this.near.roll * this.near.known, -1.2, 1.2);
      const [r, high] = [0.185, Math.PI / 2 - round];
      put(pose, side, r * Math.cos(high), -0.235 + r * Math.sin(high) * 0.85, -0.46 - 0.05 * Math.sin(high), 0.5, 0.12, -1.25 + 0.75 * Math.sin(high));
    } else {
      const heave = Math.sin(stride) * side * (walking ? 1 : 0);
      put(pose, side, 0.205, -0.125 - 0.012 * strain, -0.57 + 0.035 * heave - 0.02 * strain, 1.28, 0.08, -0.12);
    }
  }

  /** From a level head to wherever the owner looks, and onto the real thing when the place says where that is. */
  private place(grip: (typeof GRIPS)[number], side: 1 | -1, pitch: number, lens: number) {
    let known = FIRM.has(grip) ? this.near.known : 0;
    let { yaw } = this.near;
    if (grip === 'hang') {
      // A bar overhead is the same from both sides, and looking along it would put an arm across the eyes.
      if (Math.cos(yaw) < 0) yaw += Math.PI;
      known *= 1 - smoothstep(Math.abs(Math.sin(yaw)), 0.45, 0.85);
    }
    const own = LEVEL[grip] * (1 - known);
    level.setFromAxisAngle(X, -pitch * own);
    real.copy(pose.at);
    aimed.copy(pose.turn);
    pose.at.applyQuaternion(level);
    pose.turn.premultiply(level);
    if (known < 1e-3) return;
    const { at, apart, up } = this.near;
    const upright = grip === 'hold' && this.near.upright;
    const seen = Math.tan(degToRad(HANDS_LENS / 2)) / Math.tan(degToRad(lens / 2));
    heading.setFromAxisAngle(Y, yaw);
    if (grip === 'steer') real.set(real.x, real.y + 0.235, 0).multiplyScalar(apart / 0.37);
    else real.set((side * apart) / 2, 0, 0);
    if (upright && apart < 0.15) real.set(0, 0, 0);
    real.applyQuaternion(heading);
    aimed.premultiply(heading);
    if (upright) {
      // Round the rope itself, whichever way it leans, with the thumbs up.
      along.copy(X).applyQuaternion(aimed);
      aimed.premultiply(level.setFromUnitVectors(along, palm.copy(up).multiplyScalar(-side)));
      if (apart < 0.15) real.addScaledVector(up, side * FIST);
    }
    // The wrist sits this far back from what the palm is on.
    if (grip === 'push') real.add(palm.set(0, 0, 0.05).applyQuaternion(heading));
    else real.add(palm.copy(CLOSED).applyQuaternion(aimed));
    level.setFromAxisAngle(X, -pitch);
    real.add(at).applyQuaternion(level);
    real.x *= seen;
    real.y *= seen;
    pose.at.lerp(real, known);
    pose.turn.slerp(aimed.premultiply(level), known);
  }

  /** Loose cloth and loose fingers in the wind. */
  private flutter(o: HandOffset, side: 1 | -1, t: number, loose: number) {
    const seed = side * 1.7;
    const idle = loose * this.airy;
    if (idle > 1e-3) {
      const wave = (at: number) => idle * (0.5 + 0.5 * Math.sin(t * 1.7 + seed + at));
      o.c0 += 0.1 * wave(0);
      o.c1 += 0.14 * wave(0.7) - 0.04 * idle;
      o.c2 += 0.2 * wave(1.4) - 0.04 * idle;
      o.c3 += 0.24 * wave(2.1) - 0.06 * idle;
      o.thumb += 0.08 * wave(3);
    }
    const k = loose * this.rush;
    if (k < 1e-3) return;
    const gust = 0.65 + 0.35 * Math.sin(t * 2.3 + seed);
    const shiver = (rate: number, at: number) => Math.sin(t * rate + at + seed) * k * gust;
    o.c0 += 0.13 * shiver(47, 0) - 0.05 * k;
    o.c1 += 0.16 * shiver(43, 1.1) - 0.05 * k;
    o.c2 += 0.2 * shiver(51, 2.3) - 0.04 * k;
    o.c3 += 0.27 * shiver(56, 3.2) - 0.04 * k;
    o.thumb += 0.1 * shiver(39, 0.7);
    o.bend += 0.045 * shiver(33, 0.4) + 0.09 * Math.sin(t * 5.1 + seed) * k;
    o.swing += 0.03 * shiver(29, 1.9);
    o.y += 0.0035 * shiver(37, 0.2);
    o.x += 0.0025 * shiver(41, 2.6);
  }

  private toss(hand: Held, o: HandOffset, dt: number) {
    if (hand.throwing < 0) return;
    hand.throwing += dt;
    if (hand.throwing >= THROW) return void (hand.throwing = -1);
    for (const [channel, keys] of Object.entries(TOSS) as [keyof typeof TOSS, (typeof TOSS)['x']][]) o[channel] += sampleTrack(keys, hand.throwing, false);
  }

  /** How much of the hand a throw has: the grip gives it up and takes it back. */
  private busy({ throwing }: Held) {
    return throwing < 0 ? 0 : smoothstep(throwing, 0, 0.05) * (1 - smoothstep(throwing, 0.32, THROW));
  }

  /** Moves a hand from where it would be in the office. `taken` is the share something else has of it: a press, an emote. */
  apply(side: 1 | -1, group: THREE.Object3D, taken: number) {
    const hand = side === 1 ? this.right : this.left;
    const k = hand.weight * (1 - Math.max(taken, this.busy(hand)));
    if (k > 1e-3) {
      group.position.lerp(hand.at, k);
      group.quaternion.slerp(hand.turn, k);
    }
    group.position.add(this.jolt);
    return hand.weight;
  }

  shape(side: 1 | -1, base: HandShape, taken: number, out: ReturnType<typeof newShape>): HandShape {
    const hand = side === 1 ? this.right : this.left;
    if (hand.throwing >= 0 && hand.throwing < 0.42) return hand.throwing < RELEASE ? SHAPES.pinch : SHAPES.open;
    const k = hand.weight * (1 - taken);
    return k > 1e-3 ? blend(base, hand.shape, k, out) : base;
  }
}
const walking = (on: HandsOn | null) => (on ? clamp(Math.hypot(on.speed.x, on.speed.z) / 3, 0, 1) : 0);
const real = new THREE.Vector3();
const palm = new THREE.Vector3();
const along = new THREE.Vector3();
const aimed = new THREE.Quaternion();
