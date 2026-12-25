import { choreograph, MOVES, relaxed, still, STRIDE as LONG_STRIDE, type Beat, type Move as Shared } from '../../concert/performer/moves';
import { blendTree, ease, mirrorArm, mix, reacher, sink, swing, track, wrap, type Arm, type ArmPose, type Pose } from '../../concert/performer/pose';
import { beatAt } from '../score';

export type Move = Shared | 'sit' | 'type' | 'ride' | 'lie' | 'watch' | 'haul' | 'hang' | 'run' | 'twirl' | 'call' | 'bow' | 'plant';

/** Where `type` expects the chair and the keys, at scale 1. The chair's middle is over the origin. */
export const DESK = { seat: 0.36, keys: { y: 0.6, z: 0.4 } } as const;

export const ARM: Arm = { upper: 0.235, fore: 0.208, shoulder: [0.246, 1.125, 0] };
const wristAt = reacher(ARM);
/** The shared moves were drawn on legs this much longer. */
const LEGS = 0.69;
export const STRIDE = LONG_STRIDE * LEGS;
/** The same for `run`, at scale 1: 2.3 m a beat is 5 m/s at 130 BPM. */
export const RUN = 2.3;
/** The hips are wider for their height than those the shared moves were drawn on. */
const WIDER = 0.034;
const BALL = 0.105;

const TAU = Math.PI * 2;
const lean = (x: number, y: number, z: number): [number, number, number] => [x, y, z];

/** The same move on shorter legs. */
function shorten(pose: Pose): Pose {
  for (const key of ['root', 'hips'] as const) pose[key] = lean(...(pose[key].map((x) => x * LEGS) as [number, number, number]));
  for (const [leg, side] of [
    [pose.legL, 1],
    [pose.legR, -1],
  ] as const)
    leg.ball = [leg.ball[0] * LEGS + side * WIDER, leg.ball[1] * LEGS, leg.ball[2] * LEGS];
  return pose;
}

function spin(at: Beat): Pose {
  const p = shorten(MOVES.spin(at));
  p.legL.ball = [0.03, 0, -0.02];
  const [x, z] = [p.legL.ball[0], BALL + p.legL.ball[2]];
  p.root = [x - x * Math.cos(p.yaw) - z * Math.sin(p.yaw), 0, z + x * Math.sin(p.yaw) - z * Math.cos(p.yaw)];
  return p;
}

/** One turn on the left foot that lands on the bar line with its arms flung wide. It winds up from the third beat. */
function twirl(at: Beat): Pose {
  const b = track(at.beat, 4, [
    [0, 2.25],
    [0.3, 2.7],
    [2, 3.2],
    [2.4, 3.65],
    [4, 6.25],
  ]);
  return spin({ ...at, beat: b, energy: 0.3 });
}

/** Four beats on planted feet: arms wide, a long point out to its right on the second, to its left on the third, and back. */
function call({ beat, energy, soft }: Beat): Pose {
  const p = still();
  const e = (soft ? 0.6 : 1) * (0.5 + 0.5 * energy);
  const b = wrap(beat, 4);
  const right = ease(b, 0.62, 0.98) * (1 - ease(b, 1.58, 1.96));
  const left = ease(b, 1.62, 1.98) * (1 - ease(b, 3.1, 3.8));
  const side = left - right;
  const out = Math.abs(side);
  const down = sink(beat);
  p.legR = { ball: lean(-0.2, 0, 0.02), yaw: -0.35, heel: 0.5 * right, knee: 0 };
  p.legL = { ball: lean(0.2, 0, 0.02), yaw: 0.35, heel: 0.5 * left, knee: 0 };
  // The hips go the other way, so the body and the arm make one long line.
  p.hips = [-0.085 * side * e, -0.045 - 0.045 * down * e, 0.01];
  p.pelvis = [0.03, -0.18 * side * e, -0.2 * side * e];
  p.spine = [-0.03, 0.1 * side * e, 0.15 * side * e];
  p.chest = [-0.12 * e, 0.3 * side * e, 0.16 * side * e];
  p.neck = [-0.05, 0.14 * side * e, -0.04 * side];
  p.head = [-0.12 + 0.12 * down * e, 0.42 * side * e, -0.14 * side * e];
  const open: ArmPose = { upper: [0.88, 0.3, 0.12], fore: [0.8, 0.58, 0.14], fingers: [0.8, 0.55, 0.1], thumb: [0.1, 0.6, 0.8], curl: 0.08, point: 0, pinch: 0 };
  const far: ArmPose = { upper: [0.95, 0.24, 0.16], fore: [0.95, 0.3, 0.1], fingers: [0.95, 0.3, 0.1], thumb: [0.1, 0.95, 0.2], curl: 0.92, point: 1, pinch: 0 };
  const chest: ArmPose = { ...wristAt([0.06, 1.2, 0.25], [1, -0.35, 0.3]), fingers: [-0.85, 0.4, 0.2], thumb: [-0.1, 0.8, -0.5], curl: 0.9, point: 0, pinch: 0 };
  const arm = (pointing: number, folded: number) => {
    const a = blendTree(blendTree(open, far, pointing), chest, folded);
    // Out and folded are opposite ways, so it swings through the front.
    a.fore[2] += 3 * folded * (1 - folded);
    a.fingers[2] += 3 * folded * (1 - folded);
    return a;
  };
  p.left = arm(left, right);
  p.right = mirrorArm(arm(right, left));
  p.joy = 1 - out;
  return p;
}

/** On the floor with its knees up and its arms round them. The seat is on y = 0 at the origin. */
function sit({ time, beat, energy }: Beat): Pose {
  const p = still();
  const breath = Math.sin(time * 1.1);
  const sway = Math.sin(time * 0.37);
  const nod = sink(beat) * energy * 0.4;
  p.hips = [0, -0.598, 0];
  p.pelvis = [-0.1, 0, 0.015 * sway];
  p.spine = [0.15 + 0.012 * breath, 0.02 * sway, 0];
  p.chest = [0.17 - 0.02 * breath + 0.03 * nod, 0.03 * sway, 0.01 * sway];
  p.neck = [-0.08, 0, 0];
  p.head = [-0.06 + 0.08 * nod, 0.05 * sway, 0.045 * sway];
  p.legL = { ball: [0.118, 0, 0.25], yaw: 0.13, heel: 0, knee: 1 };
  p.legR = { ball: [-0.112, 0, 0.225], yaw: -0.1, heel: 0, knee: 1 };
  const arm: ArmPose = { ...wristAt([0.09, 0.915, 0.37], [1, -0.55, 0.1]), fingers: [-0.86, -0.28, 0.32], thumb: [-0.2, 0.9, 0.3], curl: 0.42, point: 0, pinch: 0 };
  p.left = arm;
  p.right = mirrorArm({ ...arm, ...wristAt([0.075, 0.945, 0.355], [1, -0.5, 0.1]), curl: 0.5 });
  return p;
}

/** On a chair, typing. See `DESK`. */
function type({ time, beat, energy }: Beat): Pose {
  const p = still();
  const breath = Math.sin(time * 1.3);
  const nod = sink(beat) * energy;
  const bar = Math.sin((TAU * beat) / 8);
  p.hips = [0, -0.612 + DESK.seat, 0];
  p.pelvis = [0.03, 0, 0.03 * bar * energy];
  p.spine = [0.03 + 0.01 * breath, 0.03 * bar, -0.03 * bar * energy];
  p.chest = [0.06 - 0.02 * breath + 0.05 * nod, -0.05 * bar, 0];
  p.neck = [0.04, 0, 0];
  p.head = [0.1 + 0.13 * nod, 0.14 * Math.sin((TAU * beat) / 16), 0.06 * bar];
  p.legL = { ball: [0.12, 0, 0.19], yaw: 0.12, heel: 0.35 * nod, knee: 0 };
  p.legR = { ball: [-0.12, 0, 0.16], yaw: -0.12, heel: 0, knee: 0 };
  // Each hand has its own run of sixteenths and its own rests.
  const key = (side: number) => {
    const step = Math.floor(beat * 4) + side * 7;
    const roll = Math.abs(Math.sin(step * 78.233 + side) * 43758.5453) % 1;
    const press = roll > 0.3 ? Math.exp(-5 * wrap(beat * 4, 1)) : 0;
    const at = (n: number) => Math.sin(Math.floor(n) * 12.9898 + side * 5) * 0.035;
    const run = beat + side * 0.5;
    return { press, drift: mix(at(run), at(run + 1), ease(run - Math.floor(run), 0.6, 1)) };
  };
  const arm = (side: number): ArmPose => {
    const { press, drift } = key(side);
    const down = DESK.keys.y + 0.612 - DESK.seat + 0.035 - 0.014 * press;
    return { ...wristAt([0.125 + drift, down, DESK.keys.z - 0.11], [0.9, -0.6, -0.4]), fingers: [-0.16, -0.18 - 0.22 * press, 0.95], thumb: [-0.93, -0.2, 0.2], curl: 0.3 + 0.12 * press, point: 0.2 * press, pinch: 0 };
  };
  p.left = arm(0);
  p.right = mirrorArm(arm(1));
  return p;
}

/** Astride whatever is under it, with the seat on y = 0 at the origin: one hand on the rope, the other thrown at the sky. */
function ride({ beat, energy, soft }: Beat): Pose {
  const p = still();
  const e = (soft ? 0.35 : 1) * (0.35 + 0.65 * energy);
  const buck = swing(beat);
  const whip = swing(beat - 0.12);
  const drop = sink(beat);
  p.root = [0, 0.05 * e * (1 - drop), 0.02 * e * buck];
  p.hips = [0, -0.598, 0];
  p.pelvis = [-0.12 + 0.2 * e * buck, 0.1 * e * Math.sin(Math.PI * beat * 0.5), 0.08 * e * whip];
  p.spine = [0.1 - 0.2 * e * whip, 0, -0.06 * e * buck];
  p.chest = [0.02 - 0.24 * e * whip, 0.16 * e, -0.1 * e * whip];
  p.neck = [0.02, -0.06 * e, 0];
  p.head = [-0.05 + 0.26 * e * swing(beat - 0.22), -0.1 * e, 0.1 * e * whip];
  const leg = (side: 1 | -1) => ({ ball: lean(side * (0.31 + 0.05 * e * drop), -0.24 + 0.09 * e * (1 - drop), 0.04 - 0.12 * e * buck), yaw: side * 0.75, heel: -0.25 - 0.3 * e * drop, knee: 0.35 });
  p.legL = leg(1);
  p.legR = leg(-1);
  p.left = { ...wristAt([0.05, 0.83, 0.31], [1, 0.1, -0.2]), fingers: [-0.5, -0.45, 0.75], thumb: [-0.35, 0.9, 0.2], curl: 0.95, point: 0, pinch: 0 };
  const swirl = Math.PI * beat;
  p.right = mirrorArm({
    upper: [0.8, 0.62 + 0.12 * whip * e, -0.12],
    fore: [0.42 + 0.35 * e * Math.sin(swirl), 0.86, 0.35 * e * Math.cos(swirl)],
    fingers: [0.3 + 0.5 * e * Math.sin(swirl - 0.5), 0.85, 0.5 * e * Math.cos(swirl - 0.5)],
    thumb: [-0.8, 0.2, 0.4],
    curl: 0.35,
    point: 0,
    pinch: 0,
  });
  p.joy = 1;
  return p;
}

/** Leaning back on a rope that something strong has the other end of. Both hands are in front of the chest; `touch` puts them on it. */
function haul({ beat, energy }: Beat): Pose {
  const p = still();
  const tug = sink(beat) * energy;
  p.hips = [0, -0.17 - 0.03 * tug, -0.2 - 0.05 * tug];
  p.pelvis = [0.1, 0.12, 0];
  p.spine = [-0.12 - 0.08 * tug, 0, 0];
  p.chest = [-0.2 - 0.12 * tug, -0.12, 0];
  p.head = [0.18, 0, 0.05];
  p.legL = { ball: [0.15, 0, 0.2], yaw: 0.25, heel: -0.12, knee: 0 };
  p.legR = { ball: [-0.17, 0, -0.16], yaw: -0.55, heel: 0, knee: 0 };
  const arm: ArmPose = { ...wristAt([0.07, 1.0, 0.36], [1, -0.4, 0]), fingers: [-0.4, 0, 0.9], thumb: [-0.3, 0.95, 0], curl: 0.95, point: 0, pinch: 0 };
  p.left = arm;
  p.right = mirrorArm({ ...arm, ...wristAt([0.06, 0.96, 0.24], [1, -0.4, 0]) });
  return p;
}

/** Off the ground by both hands, its feet kicking under it. The bar is 1.66 over the origin and a little behind the globe, with a hand 0.38 to each side; `touch` closes them on it. */
function hang({ beat, energy, soft }: Beat): Pose {
  const p = still();
  const e = (soft ? 0.4 : 1) * energy;
  const kick = Math.sin(Math.PI * beat);
  const sway = Math.sin((Math.PI * beat) / 2);
  p.hips = [0, 0.09, 0];
  p.pelvis = [0.1, 0.1 * sway * e, 0.12 * sway * e];
  p.spine = [-0.04, 0, -0.05 * sway * e];
  p.chest = [-0.06, 0, -0.04 * sway * e];
  p.head = [0.08 + 0.1 * sink(beat) * e, 0, 0.08 * sway * e];
  const leg = (side: 1 | -1) => ({ ball: lean(side * 0.12, 0.055 + 0.05 * Math.max(0, -side * kick) * e, -0.1 + side * 0.13 * kick * e), yaw: side * 0.12, heel: 1 + 0.3 * Math.max(0, -side * kick) * e, knee: 0 });
  p.legL = leg(1);
  p.legR = leg(-1);
  const arm: ArmPose = { upper: [0.32, 0.9, -0.3], fore: [0.2, 0.93, -0.3], fingers: [0, 0.8, -0.6], thumb: [-0.95, 0.1, 0.2], curl: 0.95, point: 0, pinch: 0 };
  p.left = arm;
  p.right = mirrorArm(arm);
  p.air = 0.6;
  p.joy = 0.6;
  return p;
}

/** Flat on its back along z with the globe towards -z, its back on y = 0 and its middle over the origin. */
function flat(): Pose {
  const p = still();
  p.root = [0, 0.18, 0.86];
  p.pitch = -Math.PI / 2;
  p.neck = [0.12, 0, 0];
  p.head = [0.17, 0, 0];
  p.attend = 0;
  p.legL = { ball: [0.13, 0.005, -0.12], yaw: 0.42, heel: 0.35, knee: 0 };
  p.legR = { ball: [-0.12, 0.005, -0.12], yaw: -0.34, heel: 0.4, knee: 0 };
  return p;
}

function sleep({ time }: Beat): Pose {
  const p = flat();
  const breath = Math.sin(time * 1.05);
  p.chest = [-0.02 - 0.02 * breath, 0, 0.03];
  p.head = [0.17, 0.2, 0.1];
  p.left = { ...structuredClone(relaxed), upper: [0.5, -0.86, -0.12], fore: [0.32, -0.94, -0.1], fingers: [0.25, -0.95, -0.12], curl: 0.35 };
  p.right = mirrorArm({ ...wristAt([0.02, 0.95, 0.225 + 0.008 * breath], [0.9, -0.2, 0.3]), fingers: [-0.95, -0.05, 0.02], thumb: [-0.25, 0.95, 0.05], curl: 0.2, point: 0, pinch: 0 });
  return p;
}

/** Awake on its back, hands behind the globe, one knee up and its foot keeping time. */
function lie({ time, beat, energy }: Beat): Pose {
  const p = flat();
  const breath = Math.sin(time * 1.05);
  const tap = sink(beat) * energy;
  p.chest = [-0.03 - 0.02 * breath, 0, 0];
  p.head = [0.18, 0.08 * Math.sin(time * 0.3), 0.06 * Math.sin(time * 0.43)];
  p.legR = { ball: [-0.12, 0.17, -0.25], yaw: 0, heel: Math.PI / 2 - 0.22 * tap, knee: 0 };
  p.legL = { ball: [0.12, 0.005, -0.12], yaw: 0.3 + 0.16 * tap, heel: 0.35, knee: 0 };
  const arm: ArmPose = { ...wristAt([0.27, 1.37, -0.08], [1, 0.15, -0.12]), fingers: [-0.55, 0.75, -0.2], thumb: [0, 0.3, 0.95], curl: 0.15, point: 0, pinch: 0 };
  p.left = arm;
  p.right = mirrorArm(arm);
  return p;
}

/** On its belly, chin in its hands, looking at something small in front of it, and its feet in the air keep time. It lies along z with the globe towards +z, on y = 0 and with its middle over the origin. */
function watch({ time, beat, energy }: Beat): Pose {
  const p = still();
  const breath = Math.sin(time * 1.05);
  const sway = Math.sin((TAU * beat) / 8);
  p.root = [0, 0.19, -0.86];
  p.pitch = Math.PI / 2;
  p.spine = [-0.2, 0, 0.03 * sway];
  p.chest = [-0.24 - 0.015 * breath, 0, 0.04 * sway];
  p.neck = [-0.34, 0, 0];
  p.head = [-0.42 + 0.05 * sink(beat) * energy, 0, 0.09 * sway];
  const leg = (late: number) => {
    const up = 1.3 + 0.5 * energy * Math.sin(Math.PI * beat + late);
    return { y: 0.3 - 0.27 * Math.cos(up), z: -0.27 * Math.sin(up), heel: up };
  };
  const [l, r] = [leg(0), leg(Math.PI)];
  p.legL = { ball: [0.12, l.y, l.z], yaw: 0.06, heel: l.heel, knee: 0 };
  p.legR = { ball: [-0.12, r.y, r.z], yaw: -0.06, heel: r.heel, knee: 0 };
  // Elbows on the ground, and the heels of the hands under the globe.
  const arm: ArmPose = { upper: [0.12, -0.45, 0.88], fore: [-0.3, 0.86, 0.42], fingers: [0.25, 0.9, 0.3], thumb: [-0.5, 0.5, 0.7], curl: 0.25, point: 0, pinch: 0 };
  p.left = arm;
  p.right = mirrorArm(arm);
  p.wide = 0.5;
  p.joy = 0.3;
  return p;
}

/**
 * Flat out, in place: a foot lands on every beat and on every half beat, with both off the ground in between.
 * A planted foot moves back at exactly `RUN`, 2.3 m a beat, so carry the group forwards along +z at that speed. To run
 * slower or faster, run the clock by the ground covered: one beat of it for every 2.3 m. The lean and the bounce are in the move.
 */
function run({ beat, energy, soft }: Beat): Pose {
  const p = still();
  const e = (soft ? 0.5 : 1) * (0.55 + 0.45 * energy);
  /** The share of its cycle a foot is down for. Under a half, or there is no flight. */
  const down = 0.22;
  const front = 0.14;
  const back = front - down * RUN;
  const leg = (at: number, side: 1 | -1) => {
    const c = wrap(at, 1);
    const ball = (y: number, z: number) => lean(side * 0.075, y, z);
    if (c < down) return { ball: ball(0, front - c * RUN), yaw: side * 0.05, heel: mix(0.16, 0.04, ease(c, 0, 0.07)) + 0.98 * ease(c, 0.08, down), knee: 0 };
    const f = (c - down) / (1 - down);
    // Leaves and meets the ground at the ground's own speed. In between it folds up behind and drives through.
    const speed = -RUN * (1 - down);
    const h = f * f * (3 - 2 * f);
    const z = back + (front - back) * h + speed * (f * (1 - f) * (1 - f) - f * f * (1 - f));
    const lift = (f / 0.42) ** 1.26 * ((1 - f) / 0.58) ** 1.74;
    return { ball: ball(0.36 * lift, z), yaw: side * 0.05, heel: mix(1.02 + 0.5 * ease(f, 0, 0.3), 0.16, ease(f, 0.36, 0.94)), knee: 0 };
  };
  p.legR = leg(beat, -1);
  p.legL = leg(beat + 0.5, 1);

  // Sinks on to each foot and is thrown off it. The two arcs meet at the same speed.
  const step = wrap(beat, 0.5) / 0.5;
  const on = down / 0.5;
  const sinking = step < on ? -Math.sin((Math.PI * step) / on) : (Math.sin((Math.PI * (step - on)) / (1 - on)) * (1 - on)) / on;
  const k = Math.cos(TAU * (beat - 0.03));
  const s = Math.sin(TAU * beat);
  p.hips = [-0.012 * s, -0.045 + 0.036 * e * sinking, 0.03];
  p.pelvis = [0.23, 0.2 * k * e, -0.05 * s];
  p.spine = [0.13, -0.16 * k * e, 0.04 * s];
  p.chest = [0.1 - 0.03 * sinking * e, -0.26 * k * e, 0.03 * s];
  p.neck = [-0.15, 0.1 * k * e, 0];
  p.head = [-0.2 + 0.05 * sinking * e, 0.1 * k * e, -0.02 * s];
  const arm = (forth: number): ArmPose => {
    const swung = mix(-0.2, 1.05 * forth - 0.2, e);
    const bent = swung + 1.62 + 0.2 * forth;
    return {
      upper: [0.3, -Math.cos(swung), Math.sin(swung)],
      fore: [mix(0.06, -0.16, 0.5 + 0.5 * forth), -Math.cos(bent), Math.sin(bent)],
      fingers: [-0.1, -Math.cos(bent + 0.12), Math.sin(bent + 0.12)],
      thumb: [-0.35, 0.75, 0.3],
      curl: 0.92,
      point: 0,
      pinch: 0,
    };
  };
  p.left = arm(k);
  p.right = mirrorArm(arm(-k));
  p.air = 0.4;
  return p;
}

/** On both knees, its weight on its heels. `fold` is how far the back comes down in front of it: 1 has the chest over the ground. */
function knees({ time, beat, energy }: Beat, fold: number): Pose {
  const p = still();
  const breath = Math.sin(time * 1.1);
  const nod = sink(beat) * energy;
  p.hips = [0, mix(-0.46, -0.5, fold), mix(-0.02, 0.05, fold)];
  p.pelvis = [mix(0.42, 1, fold), 0, 0];
  p.spine = [mix(0.26, 0.34, fold) + 0.01 * breath, 0, 0];
  p.chest = [mix(0.2, 0.24, fold) - 0.02 * breath + 0.02 * nod, 0, 0];
  p.neck = [mix(0.05, -0.3, fold), 0, 0];
  p.head = [mix(0.1, -0.2, fold) + 0.03 * nod, 0, 0.03 * breath];
  const leg = (side: 1 | -1) => ({ ball: lean(side * 0.17, 0, -0.14), yaw: side * 0.4, heel: 1.25, knee: 0 });
  p.legL = leg(1);
  p.legR = leg(-1);
  // Held out along the ground in front. What they hold is `touch`'s.
  const arm: ArmPose = { upper: [0.45, 0.55, 0.7], fore: [0.05, 0.75, 0.65], fingers: [-0.05, 0.97, 0.25], thumb: [-0.95, 0.1, 0.2], curl: 0.2, point: 0, pinch: 0 };
  p.left = arm;
  p.right = mirrorArm(arm);
  p.wide = 0.4;
  // It looks at what it has in its hands, so the globe stays where whoever stages this expects it.
  p.attend = 0;
  return p;
}

const shared = Object.fromEntries(Object.entries(MOVES).map(([name, move]) => [name, (at: Beat) => shorten(move(at))])) as Record<Shared, (at: Beat) => Pose>;
export const STAGED: Record<Move, (at: Beat) => Pose> = { ...shared, spin, sit, type, ride, sleep, lie, watch, haul, hang, run, twirl, call, bow: (at) => knees(at, 1), plant: (at) => knees(at, 0) };
export const poseAt = choreograph(STAGED, beatAt);
