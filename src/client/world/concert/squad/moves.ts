import * as THREE from 'three';
import { FOOT_LOCAL_L, SHIN_LOCAL_L, WORKER_PIVOTS as PIVOT } from '../../character/worker-model';
import { BONE } from '../crowd/droid';
import { ramp } from '../score';

/** How a droid holds itself, joint by joint. Angles in radians, lengths in metres on an office-sized droid. The left hand is the one at -x. */
const JOINTS = {
  /** Hips down, and off to one side. */
  dip: 0,
  shift: 1,
  /** The whole droid off the floor. */
  hop: 2,
  /** The trunk: bent forward, turned, tipped sideways. */
  lean: 3,
  twist: 4,
  tilt: 5,
  headYaw: 6,
  headPitch: 7,
  headRoll: 8,
  /** 0 hanging, -1.57 straight ahead, -3 straight up. */
  liftL: 9,
  /** Out to the side. */
  wideL: 10,
  bendL: 11,
  liftR: 12,
  wideR: 13,
  bendR: 14,
  footUpL: 15,
  footOnL: 16,
  toeL: 17,
  footUpR: 18,
  footOnR: 19,
  toeR: 20,
  /** The whole droid tipped about its middle: forward to lie on the air, and rolled. */
  pitch: 21,
  roll: 22,
  /** Above 1 stretched, below 1 squashed. */
  stretch: 23,
  /** Both legs laid down outwards about the line from hip to foot, and drawn in, until they are crossed. */
  fold: 24,
  /** The whole droid turned about its own length, as a log rolls. */
  turn: 25,
} as const;
type Joint = keyof typeof JOINTS;
const COUNT = Object.keys(JOINTS).length;
const AT_REST: Partial<Record<Joint, number>> = { stretch: 1, wideL: 0.13, wideR: 0.13, liftL: -0.12, liftR: -0.12, bendL: -0.3, bendR: -0.3 };

export class Stance {
  readonly to = new Float32Array(COUNT);
  constructor() {
    this.rest();
  }
  rest() {
    this.to.fill(0);
    return this.set(AT_REST);
  }
  set(joints: Partial<Record<Joint, number>>) {
    for (const name in joints) this.to[JOINTS[name as Joint]] = joints[name as Joint]!;
    return this;
  }
  add(joints: Partial<Record<Joint, number>>) {
    for (const name in joints) this.to[JOINTS[name as Joint]] += joints[name as Joint]!;
    return this;
  }
  get(joint: Joint) {
    return this.to[JOINTS[joint]];
  }
  /** Goes some of the way to another stance, or only the joints named do. */
  blend(other: Stance, k: number, only?: readonly Joint[]) {
    if (k <= 0) return this;
    if (only) for (const name of only) this.to[JOINTS[name]] += (other.to[JOINTS[name]] - this.to[JOINTS[name]]) * k;
    else for (let i = 0; i < COUNT; i++) this.to[i] += (other.to[i] - this.to[i]) * k;
    return this;
  }
}

/** Everything that decides how one friend holds themselves at one instant. */
export type Mood = {
  time: number;
  beat: number;
  kick: number;
  /** How firmly the drums are in, 0 to 1. */
  groove: number;
  /** Who they are, 0 to 1, and which of the squad. */
  dice: number;
  which: number;
  soft: boolean;
  /** Owner sizes a second across the ground, and up. */
  speed: number;
  climb: number;
  /** 0 on their feet, 1 a long way up with nothing under them. */
  aloft: number;
  /** Off the floor by this many owner sizes on an ordinary jump. */
  hop: number;
  /** Where to look, from the front of their own body. */
  gazeYaw: number;
  gazePitch: number;
  /** Where the focus is, the same way. */
  thereYaw: number;
  therePitch: number;
  /** 0 to 1, each worked out from the song and what the owner did. */
  pointing: number;
  waving: number;
  cheering: number;
  /** A landing they feel in their knees. */
  braced: number;
  emote: { what: string; amount: number; since: number } | null;
  pose: 'stand' | 'sit' | 'floor' | 'lie' | 'hang' | 'hold' | 'cling' | 'fly' | 'kneel';
  posed: number;
  /** Feet above hands, for somebody clinging, how far somebody lying down has rolled over, or how low somebody on their knee bows. */
  tip?: number;
};

const ARMS = ['liftL', 'wideL', 'bendL', 'liftR', 'wideR', 'bendR'] as const;
const LEFT = ['liftL', 'wideL', 'bendL'] as const;
const RIGHT = ['liftR', 'wideR', 'bendR'] as const;
const { sin, cos, PI, abs, max, min } = Math;
const pulse = (beat: number, sharp = 2) => (0.5 + 0.5 * cos(2 * PI * beat)) ** sharp;
/** -1 to 1 and back in two beats, resting at either end. */
const step2 = (beat: number) => THREE.MathUtils.clamp(1.7 * sin(PI * beat), -1, 1);

const DANCES: readonly ((s: Stance, b: number, dice: number) => void)[] = [
  // Bounces with one fist in the air, and changes hands every bar.
  (s, b) => {
    const down = pulse(b);
    const side = step2(b / 4 + 0.125) * 0.5 + 0.5;
    const punch = -2.75 + 0.75 * down;
    s.add({ dip: 0.03 + 0.075 * down, lean: 0.05 + 0.07 * down, tilt: 0.06 * sin(PI * b), shift: 0.035 * sin(PI * b), headPitch: 0.16 * down });
    s.set({ liftR: -0.5 + (punch + 0.5) * side, wideR: 0.16 + 0.1 * side, bendR: -1.2 + 0.75 * side - 0.7 * down * side });
    s.set({ liftL: -0.5 + (punch + 0.5) * (1 - side), wideL: 0.16 + 0.1 * (1 - side), bendL: -1.2 + 0.75 * (1 - side) - 0.7 * down * (1 - side) });
  },
  // Steps from side to side with the elbows in, rolling the shoulders.
  (s, b) => {
    const over = step2(b);
    const free = 1 - abs(over);
    s.add({ shift: 0.1 * over, tilt: -0.1 * over, twist: 0.24 * sin(PI * b + 0.5), dip: 0.035 + 0.05 * pulse(b), headRoll: 0.12 * over });
    s.set({ footUpL: 0.09 * max(0, over) ** 1.5, footUpR: 0.09 * max(0, -over) ** 1.5, toeL: 0.3 * max(0, over), toeR: 0.3 * max(0, -over) });
    s.set({ liftL: -0.75 - 0.5 * sin(PI * b), wideL: 0.32 + 0.12 * free, bendL: -1.55 + 0.25 * over, liftR: -0.75 + 0.5 * sin(PI * b), wideR: 0.32 + 0.12 * free, bendR: -1.55 - 0.25 * over });
  },
  // Jumps on every beat with both hands up.
  (s, b, dice) => {
    const p = b - Math.floor(b);
    const crouch = p < 0.28 ? sin((PI * p) / 0.28) : 0;
    const u = p < 0.28 ? 0 : (p - 0.28) / 0.72;
    const air = 4 * u * (1 - u);
    s.add({ hop: (0.17 + 0.08 * dice) * air, dip: 0.02 + 0.13 * crouch, lean: 0.03 + 0.15 * crouch - 0.08 * air, stretch: 0.05 * air - 0.08 * crouch });
    s.set({ footUpL: 0.09 * air, footUpR: 0.07 * air, toeL: 0.5 * air, toeR: 0.55 * air, footOnL: -0.05 * air, footOnR: -0.05 * air });
    s.set({ liftL: -2.65 + 0.5 * crouch, wideL: 0.4 + 0.12 * sin(PI * b), bendL: -0.25 - 0.6 * crouch, liftR: -2.65 + 0.5 * crouch, wideR: 0.4 - 0.12 * sin(PI * b), bendR: -0.25 - 0.6 * crouch });
  },
  // The robot: square elbows that snap to the next shape on the beat.
  (s, b) => {
    const n = Math.floor(b);
    const into = ramp(b - n, 0, 0.16);
    const shape = (k: number) => [0.5, -0.32, -0.5, 0.32][((k % 4) + 4) % 4];
    const up = (k: number) => [1, 0, 0, 1][((k % 4) + 4) % 4];
    const turn = shape(n - 1) + (shape(n) - shape(n - 1)) * into;
    const lift = up(n - 1) + (up(n) - up(n - 1)) * into;
    const settle = Math.exp(-5 * (b - n)) * sin((b - n) * 22) * 0.06;
    s.add({ twist: turn + settle, dip: 0.02 + 0.04 * pulse(b, 4), headYaw: -turn * 1.3, tilt: settle });
    s.set({ liftR: -1.5, wideR: 0.55, bendR: 1.5 - 3 * lift + settle * 3, liftL: -1.5, wideL: 0.55, bendL: -1.5 + 3 * lift - settle * 3 });
    // An elbow turned out swings the forearm up or down instead of in.
    if (lift > 0) s.add({ footUpL: 0.03 * sin(PI * (b - n)) });
  },
];

const scratch = new Stance();
const other = new Stance();

/** Idling with the music low: weight from foot to foot, a nod, a tap. */
function idle(s: Stance, m: Mood) {
  const b = m.beat - 0.06 * m.dice;
  const slow = sin(m.time * (0.5 + 0.2 * m.dice) + m.dice * 20);
  s.add({ shift: 0.03 * slow, tilt: -0.03 * slow, dip: 0.012 + 0.022 * pulse(b), headPitch: 0.09 * pulse(b + 0.06), headRoll: 0.06 * sin(PI * b * 0.5 + m.dice * 5), twist: 0.07 * sin(m.time * 0.4 + m.dice * 9) });
  s.add({ liftL: 0.05 * slow - 0.1 * m.dice, liftR: -0.05 * slow, bendL: -0.4 * m.dice, bendR: -0.4 * (1 - m.dice) });
  if (m.which % 2) s.set({ toeR: -0.32 * pulse(b, 3) });
}

function dance(s: Stance, m: Mood) {
  // Eight bars of one, a beat to change over, then the next. Nobody starts on the same one.
  const round = (m.beat + m.which * 9) / 32;
  const n = Math.floor(round);
  const change = ramp(round - n, 0, 1 / 32);
  const pick = (k: number) => DANCES[(((k * 3 + m.which) % DANCES.length) + DANCES.length) % DANCES.length];
  const b = m.beat - 0.05 + 0.08 * (m.dice - 0.5);
  pick(n)(s, b, m.dice);
  if (change < 1) {
    pick(n - 1)(other.rest(), b, m.dice);
    s.blend(other, 1 - change);
  }
}

/** Two steps to the beat, so four droids running are four droids in time. */
function run(s: Stance, m: Mood) {
  const hard = ramp(m.speed, 3.4, 6.6);
  const going = min(1, m.speed / 4.6);
  const phase = PI * (m.beat * 2 + (m.which % 2) + 0.12 * m.dice);
  const swing = sin(phase);
  const far = (0.17 + 0.13 * hard) * going;
  s.add({ lean: 0.05 + 0.24 * hard, twist: 0.2 * swing * going, dip: 0.015 + 0.03 * hard, hop: (0.02 + 0.05 * hard) * abs(cos(phase - 0.4)), tilt: 0.04 * swing });
  s.set({ footOnR: far * swing, footUpR: (0.07 + 0.15 * hard) * going * max(0, cos(phase)), toeR: (0.5 + 0.5 * hard) * going * max(0, cos(phase + 0.7)) });
  s.set({ footOnL: -far * swing, footUpL: (0.07 + 0.15 * hard) * going * max(0, -cos(phase)), toeL: (0.5 + 0.5 * hard) * going * max(0, -cos(phase + 0.7)) });
  const arm = (0.5 + 0.5 * hard) * going;
  if (m.which === 1) {
    // One of them always runs like this.
    s.set({ liftL: -0.1 + 1.15 * hard - arm * swing * (1 - hard), liftR: -0.1 + 1.15 * hard + arm * swing * (1 - hard), wideL: 0.14 + 0.14 * hard, wideR: 0.14 + 0.14 * hard, bendL: -0.5 * (1 - hard), bendR: -0.5 * (1 - hard) });
    s.add({ lean: 0.22 * hard });
  } else if (m.which === 3) {
    s.set({ liftL: -0.2 - 2.3 * hard + 0.5 * swing, liftR: -0.2 - 2.3 * hard - 0.5 * swing, wideL: 0.2 + 0.35 * hard, wideR: 0.2 + 0.35 * hard, bendL: -0.6, bendR: -0.6 });
  } else s.set({ liftL: -0.25 + arm * swing, liftR: -0.25 - arm * swing, wideL: 0.14, wideR: 0.14, bendL: -0.55 - 1.05 * hard, bendR: -0.55 - 1.05 * hard });
}

/** On an ordinary jump: knees up and hands up, then feet down for the floor. */
function leap(s: Stance, m: Mood) {
  const rising = ramp(m.climb, -2.5, 2.5);
  s.set({ liftL: -1.1 - 1.4 * rising, wideL: 0.75 - 0.35 * rising, bendL: -0.35, liftR: -1.1 - 1.5 * rising, wideR: 0.75 - 0.3 * rising, bendR: -0.35 });
  s.set({ footUpL: 0.05 + 0.13 * rising, footUpR: 0.03 + 0.07 * rising, footOnL: -0.04 - 0.05 * rising, footOnR: 0.05, toeL: 0.5 * rising, toeR: 0.35 * rising });
  s.add({ lean: 0.12 - 0.18 * rising, stretch: 0.04 });
}

/** A long way up: gliding along with the owner, or spread out on the air and dropping with them. */
function soar(s: Stance, m: Mood) {
  const t = m.time * (0.9 + 0.3 * m.dice) + m.dice * 30;
  const calm = m.soft ? 0.4 : 1;
  const dropping = ramp(-m.climb, 6, 18);
  const going = ramp(m.speed, 2, 8) * (1 - dropping);
  s.set({ liftL: -0.7 - 0.25 * sin(t), wideL: 0.95 + 0.2 * sin(t * 1.3), bendL: -0.4, liftR: -0.7 + 0.25 * sin(t + 1), wideR: 0.95 + 0.2 * sin(t * 1.2 + 2), bendR: -0.4 });
  s.set({ footUpL: 0.2 + 0.05 * sin(t * 1.4), footUpR: 0.14 + 0.05 * sin(t * 1.4 + 2), footOnL: -0.15 + 0.08 * sin(t * 1.1), footOnR: -0.02 - 0.08 * sin(t * 1.1), toeL: 0.7, toeR: 0.7 });
  s.set({ roll: 0.16 * calm * sin(t * 0.7), pitch: 0.12 * calm * sin(t * 0.5 + 1) });
  other.rest().set({ liftL: m.which % 2 ? -2.95 : 0.25, wideL: 0.16, bendL: -0.05, liftR: m.which % 2 ? 0.25 : -2.95, wideR: 0.16, bendR: -0.05 });
  other.set({ footUpL: 0.03 + 0.04 * sin(t * 5), footUpR: 0.03 - 0.04 * sin(t * 5), footOnL: -0.06, footOnR: -0.02, toeL: 1.1, toeR: 1.1, pitch: 1.2, roll: 0.22 * calm * sin(t * 0.8), headPitch: -0.75 });
  s.blend(other, going);
  other.rest().set({ liftL: -2.0 + 0.1 * sin(t * 9), wideL: 1.05 + 0.08 * sin(t * 11), bendL: -0.7, liftR: -2.0 + 0.1 * sin(t * 9.7 + 1), wideR: 1.05 + 0.08 * sin(t * 10.3 + 2), bendR: -0.7 });
  other.set({ footUpL: 0.26 + 0.02 * sin(t * 10), footUpR: 0.24 + 0.02 * sin(t * 9 + 1), footOnL: -0.2, footOnR: -0.17, toeL: 0.6, toeR: 0.6, pitch: 1.25, roll: 0.14 * calm * sin(t * 0.9), headPitch: -0.6 });
  s.blend(other, dropping);
}

/** Aims an arm at something, given its bearing from the front of the body and its height. */
function aim(s: Stance, yaw: number, pitch: number, right: boolean, k: number) {
  const x = sin(yaw) * cos(pitch) * (right ? 1 : -1);
  const wide = Math.asin(THREE.MathUtils.clamp(x, -0.5, 0.95));
  scratch.rest().set(right ? { liftR: Math.atan2(-cos(yaw) * cos(pitch), -sin(pitch)), wideR: wide, bendR: -0.06 } : { liftL: Math.atan2(-cos(yaw) * cos(pitch), -sin(pitch)), wideL: wide, bendL: -0.06 });
  s.blend(scratch, k, right ? RIGHT : LEFT);
}

function emote(s: Stance, m: Mood) {
  if (!m.emote) return;
  const { what, amount, since } = m.emote;
  const b = m.beat;
  scratch.rest();
  if (what === 'wave') {
    scratch.set({ liftR: -2.7, wideR: 0.35 + 0.35 * sin(since * 11), bendR: -0.25 });
    s.blend(scratch, amount, RIGHT);
  } else if (what === 'thumbs') {
    const pop = 0.12 * sin(min(since * 5, PI));
    scratch.set({ liftR: -1.35 - pop, wideR: 0.12, bendR: -0.55 });
    s.blend(scratch, amount, RIGHT);
    s.add({ headPitch: amount * 0.14 * max(0, sin(since * 7)) });
  } else if (what === 'clap') {
    const apart = 0.5 - 0.5 * cos(2 * PI * b * 2);
    scratch.set({ liftL: -1.5, wideL: -0.32 + 0.4 * apart, bendL: -0.5, liftR: -1.5, wideR: -0.32 + 0.4 * apart, bendR: -0.5 });
    s.blend(scratch, amount, ARMS);
  } else if (what === 'dance') {
    DANCES[2](scratch, b, m.dice);
    s.blend(scratch, amount);
  } else if (what === 'point') aim(s, m.thereYaw, m.therePitch, m.thereYaw > 0, amount);
  else if (what === 'facepalm') {
    scratch.set({ liftR: -1.75, wideR: -0.18, bendR: -1.75 });
    s.blend(scratch, amount, RIGHT);
    s.add({ headPitch: 0.34 * amount, headRoll: 0.08 * amount * sin(since * 9), lean: 0.1 * amount });
  } else {
    scratch.set({ liftL: -2.6, wideL: 0.4, bendL: -0.2, liftR: -2.6, wideR: 0.4, bendR: -0.2 });
    s.blend(scratch, amount, ARMS);
  }
}

const SEATS: Record<Exclude<Mood['pose'], 'stand' | 'fly'>, (s: Stance, m: Mood) => void> = {
  sit(s, m) {
    const kick = m.dice * 6;
    s.set({
      dip: 0.02,
      footUpL: 0.26,
      footUpR: 0.26,
      footOnL: 0.3 + 0.05 * sin(m.time * 2.2 + kick),
      footOnR: 0.3 - 0.05 * sin(m.time * 2.2 + kick),
      liftL: -0.55,
      liftR: -0.55,
      bendL: -0.75,
      bendR: -0.75,
      wideL: 0.12,
      wideR: 0.12,
      lean: -0.04,
    });
  },
  floor(s, m) {
    const sway = m.soft ? 0 : sin(PI * m.beat * 0.5 + m.dice * 6);
    s.set({
      dip: 0.52,
      fold: 1,
      footOnL: 0.24,
      footOnR: 0.33,
      liftL: -0.5,
      liftR: -0.5,
      wideL: 0.3,
      wideR: 0.3,
      bendL: -0.75,
      bendR: -0.75,
      lean: 0.06 + 0.015 * sway,
      tilt: 0.035 * sway,
      headRoll: 0.04 * sway,
    });
  },
  lie(s, m) {
    const rolling = m.tip !== undefined;
    // On their back with nowhere to be: arms and feet sweep the grass, as in snow.
    const sweep = 0.5 - 0.5 * cos(PI * m.beat * 0.5);
    const wide = rolling ? 0.08 : 0.35 + 1.25 * sweep;
    s.set({ pitch: -PI / 2, turn: m.tip ?? 0, hop: -0.5, liftL: rolling ? -2.95 : -0.05, liftR: rolling ? -2.95 : -0.05, wideL: wide, wideR: wide, bendL: -0.05, bendR: -0.05 });
    s.set({ footOnL: rolling ? 0 : 0.05 * sweep, footOnR: rolling ? 0 : 0.05 - 0.05 * sweep, toeL: 0.4, toeR: 0.4 });
  },
  hang(s, m) {
    const swing = m.soft ? 0.05 : 0.16;
    const t = m.time * 2.3 + m.dice * 4;
    s.set({ liftL: -3.05, liftR: -3.05, wideL: 0.1, wideR: 0.1, bendL: -0.05, bendR: -0.05, pitch: swing * sin(t), roll: 0.06 * sin(t * 0.7), stretch: 1.03 });
    s.set({ footOnL: -0.08 - 0.1 * sin(t - 0.6), footOnR: -0.08 - 0.1 * sin(t - 0.9), footUpL: 0.04, footUpR: 0.02, toeL: 0.7, toeR: 0.7 });
  },
  cling(s, m) {
    const calm = m.soft ? 0.35 : 1;
    const t = m.time + m.dice * 11;
    s.set({ liftL: -2.95, liftR: -2.95, wideL: 0.1, wideR: 0.1, bendL: -0.08, bendR: -0.08, stretch: 1.05, headPitch: -0.7 });
    s.set({ pitch: 1.38 + (m.tip ?? 0) + calm * (0.13 * sin(t * 3.1) + 0.05 * sin(t * 7.7)), roll: 0.2 * calm * sin(t * 2.3) });
    s.set({ footUpL: 0.05 + 0.07 * calm * sin(t * 11), footUpR: 0.05 - 0.07 * calm * sin(t * 11), footOnL: -0.05, footOnR: -0.02, toeL: 1.1, toeR: 1.1 });
  },
  kneel(s, m) {
    const bow = m.tip ?? 0;
    s.set({ dip: 0.27, footOnL: 0.24, footOnR: -0.3, footUpR: 0.07, toeR: 1.25, lean: 0.12 + 0.34 * bow, headPitch: 0.75 * bow });
    s.set({ liftR: -0.75, wideR: -0.28, bendR: -1.75, liftL: -0.55, wideL: 0.1, bendL: -0.7 });
  },
  hold(s, m) {
    s.set({ liftL: -1.3, liftR: -1.3, wideL: 0.05, wideR: 0.05, bendL: -0.45, bendR: -0.45, dip: 0.05 + 0.03 * m.kick, lean: 0.16, footOnL: 0.09, footOnR: -0.12 });
  },
};

/** How a friend holds themselves right now. */
export function hold(s: Stance, m: Mood) {
  s.rest();
  const moving = ramp(m.speed, 0.5, 2.2);
  idle(s, m);
  if (moving < 1) {
    scratch.rest();
    idle(scratch, m);
    dance(scratch, m);
    s.blend(scratch, m.groove * (m.soft ? 0.45 : 1));
  }
  if (moving > 0) {
    const legs = new Stance();
    run(legs, m);
    s.blend(legs, moving);
  }
  const jumping = ramp(m.hop, 0.03, 0.3);
  if (jumping > 0) {
    leap(scratch.rest(), m);
    s.blend(scratch, jumping);
  }
  if (m.aloft > 0) {
    const up = new Stance();
    soar(up, m);
    s.blend(up, m.aloft);
  }
  if (m.posed > 0 && m.pose !== 'stand') {
    const seat = new Stance();
    if (m.pose === 'fly') soar(seat, m);
    else SEATS[m.pose](seat, m);
    s.blend(seat, m.posed);
  }
  // From here on, only what the arms and head are free to do.
  const busy = m.pose === 'hang' || m.pose === 'hold' || m.pose === 'cling' || m.pose === 'lie' ? m.posed : 0;
  const free = (1 - busy) * (1 - 0.5 * m.aloft);
  if (m.pointing > 0) aim(s, m.thereYaw, m.therePitch, m.thereYaw > 0, m.pointing * free * (1 - moving * 0.7));
  if (m.waving > 0) {
    scratch.rest().set({ liftR: -2.72, wideR: 0.32 + 0.34 * sin(m.time * 10 + m.dice * 9), bendR: -0.3 });
    s.blend(scratch, m.waving * free, RIGHT);
  }
  if (m.cheering > 0) {
    const shake = sin(m.time * 13 + m.dice * 9);
    scratch.rest().set({ liftL: -2.8 + 0.12 * shake, wideL: 0.42, bendL: -0.15, liftR: -2.8 - 0.12 * shake, wideR: 0.42, bendR: -0.15 });
    s.blend(scratch, m.cheering * free, ARMS);
  }
  if (free > 0) emote(s, m.emote ? { ...m, emote: { ...m.emote, amount: m.emote.amount * free } } : m);
  s.add({ dip: 0.2 * m.braced, lean: 0.24 * m.braced, stretch: -0.1 * m.braced, headPitch: 0.12 * m.braced });
  s.add({ headYaw: m.gazeYaw * (1 - 0.4 * m.aloft), headPitch: -m.gazePitch * (1 - m.aloft) });
}

const HIPS = new THREE.Vector3(0, PIVOT.thighL.y, PIVOT.thighL.z);
const MIDDLE = new THREE.Vector3(0, 0.8, 0);
const EYES = new THREE.Vector3(0, PIVOT.eyeL.y, PIVOT.eyeL.z);
const THIGH = SHIN_LOCAL_L.length();
const SHIN = FOOT_LOCAL_L.length();
const THIGH_REST = Math.atan2(-SHIN_LOCAL_L.z, -SHIN_LOCAL_L.y);
const SHIN_REST = Math.atan2(-FOOT_LOCAL_L.z, -FOOT_LOCAL_L.y);
const euler = new THREE.Euler();
const palm = new THREE.Vector3();
const turning = new THREE.Matrix4();
const root = new THREE.Matrix4();
const trunk = new THREE.Matrix4();
const limb = new THREE.Matrix4();
const joint = new THREE.Matrix4();
const leg = new THREE.Matrix4();
const UP = new THREE.Vector3(0, 1, 0);
const along = new THREE.Vector3();
const lying = new THREE.Quaternion();
const inward = new THREE.Quaternion();

/** Turns a part about its own joint, on top of whatever it hangs from. */
function about(out: THREE.Matrix4, parent: THREE.Matrix4, pivot: THREE.Vector3, x: number, y: number, z: number, order: THREE.EulerOrder = 'YXZ', tall = 1) {
  turning.makeRotationFromEuler(euler.set(x, y, z, order));
  if (tall !== 1) turning.scale(scale.set(1, tall, 1));
  const e = turning.elements;
  e[12] = pivot.x - (e[0] * pivot.x + e[4] * pivot.y + e[8] * pivot.z);
  e[13] = pivot.y - (e[1] * pivot.x + e[5] * pivot.y + e[9] * pivot.z);
  e[14] = pivot.z - (e[2] * pivot.x + e[6] * pivot.y + e[10] * pivot.z);
  return out.multiplyMatrices(parent, turning);
}
const scale = new THREE.Vector3();

export const BONES = 14;
/** Three rows of four numbers for each bone. */
export const ROWS = 3;
function write(out: Float32Array, who: number, bone: number, { elements: e }: THREE.Matrix4) {
  const at = (who * BONES + bone) * ROWS * 4;
  for (let row = 0; row < 3; row++) for (let column = 0; column < 4; column++) out[at + row * 4 + column] = e[column * 4 + row];
}

/** Where the hands of somebody clinging are from where they are: up, and ahead. */
export const CLING = { up: 0.85, on: 0.87 } as const;
const PALMS = [
  [BONE.foreL, PIVOT.forearmL],
  [BONE.foreR, PIVOT.forearmR],
] as const;
/** Moves a droid whose bones are worked out so that its hands are at `to`, and says how far that was. */
export function pin(out: Float32Array, who: number, to: THREE.Vector3, k: number, moved: THREE.Vector3): THREE.Vector3 {
  moved.set(0, 0, 0);
  for (const [bone, { x, y, z }] of PALMS) {
    const at = (who * BONES + bone) * ROWS * 4;
    const row = (n: number) => out[at + n * 4] * x + out[at + n * 4 + 1] * (y - 0.3) + out[at + n * 4 + 2] * z + out[at + n * 4 + 3];
    moved.add(palm.set(row(0), row(1), row(2)));
  }
  moved.multiplyScalar(-0.5).add(to).multiplyScalar(k);
  for (let bone = 0; bone < BONES; bone++) for (let n = 0; n < 3; n++) out[(who * BONES + bone) * ROWS * 4 + n * 4 + 3] += moved.getComponent(n);
  return moved;
}

/** Where every part of a droid ends up, standing at `at` facing `yaw`, which counts as the owner's does. */
export function bones(s: Stance, at: THREE.Vector3, yaw: number, size: number, blink: number, spin: number, out: Float32Array, who: number) {
  const dip = s.get('dip');
  const stretch = s.get('stretch');
  root.makeRotationY(yaw + PI).scale(scale.setScalar(size));
  root.setPosition(at.x, at.y + s.get('hop') * size, at.z);
  about(root, root, MIDDLE, s.get('pitch'), 0, s.get('roll'));
  if (s.get('turn')) about(root, root, MIDDLE, 0, s.get('turn'), 0);
  if (stretch !== 1) {
    const wide = 1 / Math.sqrt(stretch);
    root.scale(scale.set(wide, stretch, wide));
  }
  const shift = s.get('shift');
  joint.makeTranslation(shift, -dip, 0);
  limb.multiplyMatrices(root, joint);

  about(trunk, limb, HIPS, s.get('lean'), s.get('twist'), s.get('tilt'));
  write(out, who, BONE.body, trunk);
  write(out, who, BONE.rotor, about(joint, trunk, PIVOT.rotor, 0, 0, spin));
  const looking = THREE.MathUtils.clamp(s.get('headYaw') - s.get('twist'), -1.25, 1.25);
  about(joint, trunk, PIVOT.neck, THREE.MathUtils.clamp(s.get('headPitch') - s.get('lean') * 0.7, -0.75, 0.5), looking, s.get('headRoll') - s.get('tilt') * 0.6);
  write(out, who, BONE.head, joint);
  write(out, who, BONE.eye, about(joint, joint, EYES, 0, 0, 0, 'YXZ', 0.08 + 0.92 * blink));

  const hips = limb.clone();
  const fold = s.get('fold');
  for (const side of [-1, 1] as const) {
    const right = side > 0;
    const arm = right ? BONE.armR : BONE.armL;
    const lift = s.get(right ? 'liftR' : 'liftL');
    // Office arms are short, so reaching ones stretch.
    about(joint, trunk, right ? PIVOT.armR : PIVOT.armL, lift, 0, side * s.get(right ? 'wideR' : 'wideL'), 'XYZ', 1 + 0.4 * ramp(-lift, 1, 2.6));
    write(out, who, arm, joint);
    write(out, who, right ? BONE.foreR : BONE.foreL, about(joint, joint, right ? PIVOT.forearmR : PIVOT.forearmL, s.get(right ? 'bendR' : 'bendL'), 0, 0));

    const thigh = right ? PIVOT.thighR : PIVOT.thighL;
    const foot = right ? PIVOT.footR : PIVOT.footL;
    const up = s.get(right ? 'footUpR' : 'footUpL');
    const on = s.get(right ? 'footOnR' : 'footOnL');
    const dy = foot.y - thigh.y + dip + up;
    const dz = foot.z - thigh.z + on;
    const reach = THREE.MathUtils.clamp(Math.hypot(dy, dz), abs(THIGH - SHIN) + 0.001, THIGH + SHIN - 0.0005);
    const knee = Math.acos(THREE.MathUtils.clamp((reach * reach - THIGH * THIGH - SHIN * SHIN) / (2 * THIGH * SHIN), -1, 1));
    const hip = Math.atan2(-dz, -dy) - Math.atan2(SHIN * sin(knee), THIGH + SHIN * cos(knee)) - THIGH_REST;
    const shin = knee + THIGH_REST - SHIN_REST;
    const over = Math.atan2(shift, reach);
    let from = hips;
    if (fold) {
      lying.setFromAxisAngle(along.set(0, dy, dz).normalize(), -side * 1.35 * fold).premultiply(inward.setFromAxisAngle(UP, -side * 0.42 * fold));
      const { x, y, z } = euler.setFromQuaternion(lying, 'YXZ');
      from = about(leg, hips, thigh, x, y, z);
    }
    about(joint, from, thigh, hip, 0, -over, 'ZYX');
    write(out, who, right ? BONE.thighR : BONE.thighL, joint);
    about(joint, joint, right ? PIVOT.shinR : PIVOT.shinL, shin, 0, 0);
    write(out, who, right ? BONE.shinR : BONE.shinL, joint);
    about(joint, joint, foot, -hip - shin + s.get(right ? 'toeR' : 'toeL'), 0, 0);
    write(out, who, right ? BONE.footR : BONE.footL, joint);
  }
}
