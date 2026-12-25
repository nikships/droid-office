import { blendTree, ease, mirror, mirrorArm, mix, reacher, sink, strike, swing, track, wrap, type ArmPose, type Pose, type V3 } from './pose';

export type Move = 'idle' | 'groove' | 'point' | 'spin' | 'jump' | 'float' | 'present' | 'reach' | 'sleep' | 'walk' | 'kneel' | 'crouch' | 'stomp' | 'conduct' | 'hoist' | 'carry' | 'cup' | 'raise' | 'offer' | 'soar' | 'skim';
/** Metres a body with legs this long travels per beat of `walk` for its feet to stay put on the ground. */
export const STRIDE = 0.75;

const TAU = Math.PI * 2;
const wristAt = reacher({ upper: 0.2543, fore: 0.225, shoulder: [0.19, 1.306, 0] });
/** How far in front of the hips the ball of a foot stands at rest. */
const BALL = 0.0978;

export type Beat = { time: number; beat: number; energy: number; soft: boolean };

export const relaxed: ArmPose = { upper: [0.24, -0.96, 0.02], fore: [0.1, -0.94, 0.3], fingers: [0.02, -0.95, 0.3], thumb: [-0.3, -0.1, 0.95], curl: 0.22, point: 0, pinch: 0 };
const akimbo: ArmPose = { ...wristAt([0.185, 1.03, 0.05], [1, 0.05, -0.6]), fingers: [-0.62, -0.62, 0.48], thumb: [0.1, 0.35, -0.95], curl: 0.3, point: 0, pinch: 0 };

export const still = (): Pose => ({
  root: [0, 0, 0],
  yaw: 0,
  pitch: 0,
  roll: 0,
  hips: [0, -0.005, 0],
  pelvis: [0, 0, 0],
  spine: [0, 0, 0],
  chest: [0, 0, 0],
  neck: [0, 0, 0],
  head: [0, 0, 0],
  left: { ...relaxed },
  right: mirrorArm(relaxed),
  legL: { ball: [0.105, 0, 0], yaw: 0.14, heel: 0, knee: 0 },
  legR: { ball: [-0.105, 0, 0], yaw: -0.14, heel: 0, knee: 0 },
  air: 0,
  joy: 0,
  wide: 0,
  lids: 0,
  attend: 1,
});

function idle({ time, beat, energy }: Beat): Pose {
  const p = still();
  const breath = Math.sin(time * 1.5);
  const shift = Math.sin(time * 0.42);
  const nod = sink(beat) * energy;
  p.hips = [0.036 * shift, -0.012 * nod, 0];
  p.pelvis = [0, 0.06 * shift, -0.075 * shift];
  p.spine = [0.01 * breath, 0, 0.06 * shift];
  p.chest = [-0.04 - 0.02 * breath + 0.03 * nod, -0.07 * shift, 0.045 * shift];
  p.neck = [0.02, 0, -0.02 * shift];
  p.head = [0.02 + 0.09 * nod, 0.05 * Math.sin(time * 0.31), 0.05 * Math.sin(time * 0.53 + 1)];
  p.left.upper = [0.25 + 0.015 * breath, -0.96, 0.02];
  p.right.upper = [-0.25 - 0.015 * breath, -0.96, 0.02];
  p.legR.heel = 0.18 * ease(shift, 0.2, 0.9);
  p.legL.heel = 0.18 * ease(-shift, 0.2, 0.9);
  return p;
}

// Four beats: step right, touch, step left, touch. A foot never moves while it carries weight.
const STEP = [
  [0, 1],
  [2.5, 1],
  [2.98, 0],
  [3.5, 0],
  [3.97, 1],
] as const;
const LIFT = [
  [0, 0],
  [2.5, 0],
  [2.76, 1],
  [2.99, 0],
  [3.48, 0],
  [3.74, 1],
  [3.98, 0],
] as const;
const ROLL = [
  [0, 0],
  [1.9, 0],
  [2.5, 1],
  [2.95, 0.75],
  [3.5, 0.75],
  [3.95, 0],
] as const;

function groove({ beat, energy }: Beat): Pose {
  const p = still();
  const e = 0.3 + 0.7 * energy;
  const down = sink(beat);
  const wide = 0.225 * mix(0.6, 1, energy);
  const close = -0.02;
  const foot = (at: number) => mix(-close, wide, track(at, 4, STEP));
  p.legR = { ball: [-foot(beat), 0.075 * e * track(beat, 4, LIFT), 0.02 * track(beat, 4, LIFT)], yaw: -0.26, heel: 0.5 * track(beat, 4, ROLL), knee: 0 };
  p.legL = { ball: [foot(beat + 2), 0.075 * e * track(beat + 2, 4, LIFT), 0.02 * track(beat + 2, 4, LIFT)], yaw: 0.26, heel: 0.5 * track(beat + 2, 4, ROLL), knee: 0 };

  // Weight arrives over the standing foot, then the hip keeps going and pops on the touch.
  const side = -Math.tanh(1.9 * Math.cos((Math.PI * (beat - 0.42)) / 2)) / Math.tanh(1.9);
  const pop = side * (0.5 + 0.5 * down);
  const twist = swing(beat);
  p.hips = [0.14 * side * mix(0.6, 1, energy), -0.03 - 0.072 * e * down, 0.03 * e * Math.sin(TAU * beat)];
  p.pelvis = [0.07 * e * down, 0.27 * e * twist, 0.25 * e * pop];
  p.spine = [-0.05 * e * down, -0.2 * e * twist, -0.26 * e * pop];
  p.chest = [-0.06 + 0.17 * e * (down - 0.4), -0.36 * e * twist, -0.16 * e * side];
  p.neck = [0.06 * e * down, 0.16 * e * twist, 0.09 * e * side];
  p.head = [0.02 + 0.2 * e * (down - 0.4), 0.12 * e * twist, 0.17 * e * side];

  // Bars 1 and 2 of each phrase throw one arm out as the other cuts across the body; 3 and 4 send both arms up and over.
  const phrase = wrap(beat, 16);
  const up = ease(phrase, 7.5, 8) * (1 - ease(phrase, 15.5, 16)) * ease(energy, 0.3, 0.6);
  const clap = Math.exp(-9 * Math.abs(wrap(beat, 2) - 1));
  const low = (s: 1 | -1): ArmPose => {
    const thrown = mix(0.5, 0.5 + 0.5 * twist * s, e);
    return {
      upper: [mix(0.42, 0.95, thrown), mix(-0.88, 0.02, thrown), mix(0.16, 0.24, thrown)],
      fore: [mix(-0.55, 0.72, thrown), mix(-0.42, 0.66, thrown), mix(0.72, 0.2, thrown)],
      fingers: [mix(-0.7, 0.66, thrown), mix(-0.3, 0.72, thrown), mix(0.65, 0.2, thrown)],
      thumb: [-0.45, 0.85, -0.1],
      curl: 0.78,
      point: 0,
      pinch: 0,
    };
  };
  const wave = swing(beat / 2 + 0.5);
  const high = (s: 1 | -1): ArmPose => ({
    upper: [0.66 + 0.26 * wave * s, 0.66 + 0.16 * down, 0.24],
    fore: [0.1 + 0.62 * wave * s, 0.9, 0.14 + 0.12 * down],
    fingers: [0.06 + 0.8 * wave * s, 0.8, 0.1],
    thumb: [-0.75, 0.1, -0.5],
    curl: 0.12 + 0.3 * clap,
    point: 0.4,
    pinch: 0,
  });
  p.left = blendTree(low(1), high(1), up);
  p.right = mirrorArm(blendTree(low(-1), high(-1), up));
  // Delighted with itself for the last bar of each phrase.
  p.joy = ease(phrase, 7.8, 8) * (1 - ease(phrase, 15.7, 16));
  return p;
}

function point({ beat, energy }: Beat): Pose {
  // The right arm leads for two bars, then the left.
  const half = wrap(beat, 16);
  const swap = ease(half, 7.55, 8) * (1 - ease(half, 15.55, 16));
  const e = 0.45 + 0.55 * energy;
  const at = strike(beat);
  const near = wrap(at, 2);
  const up = Math.abs(near - 1);
  const down = sink(beat);
  const p = still();
  p.legR = { ball: [-0.205, 0, 0.02], yaw: -0.42, heel: 0, knee: 0 };
  p.legL = { ball: [0.205, 0, 0.02], yaw: 0.42, heel: 0, knee: 0 };
  const settle = (s: number): Pose => {
    const q = structuredClone(p);
    // Hips cock away from the raised arm so the body makes one long diagonal.
    const cock = mix(-0.8, 1, up);
    q.hips = [0.12 * cock * e, -0.08 - 0.05 * down * e, 0.01];
    q.pelvis = [0.03, 0.18 * cock, 0.25 * cock * e];
    q.spine = [mix(0.2, -0.06, up) * e, mix(0.24, -0.12, up), -0.17 * cock * e];
    q.chest = [mix(0.17, -0.17, up) * e, mix(0.42, -0.28, up) * e, -0.17 * cock * e];
    q.neck = [mix(0.06, -0.06, up), mix(0.04, -0.12, up), 0.04 * cock];
    q.head = [mix(0.16, -0.16, up), mix(0.14, -0.32, up), mix(-0.12, 0.2, up)];
    const high: V3 = [0.6, 0.74, 0.24];
    const low = wristAt([-0.1, 1.0, 0.27], [0.55, -0.85, 0]);
    // Swinging through the front of the body, not through it.
    const arc = Math.sin(up * Math.PI);
    q.right = mirrorArm({
      upper: [mix(low.upper[0], high[0], up), mix(low.upper[1], high[1], up), mix(low.upper[2], high[2], up) + arc],
      fore: [mix(low.fore[0], 0.62, up), mix(low.fore[1], 0.77, up), mix(low.fore[2], 0.14, up) + arc],
      fingers: [mix(-0.72, 0.62, up), mix(-0.62, 0.77, up), mix(0.3, 0.12, up) + arc],
      thumb: [mix(0.3, -0.7, up), mix(0.4, 0.55, up), mix(0.85, 0.35, up)],
      curl: 0.92,
      point: 1,
      pinch: 0,
    });
    q.left = { ...structuredClone(akimbo), upper: [akimbo.upper[0], akimbo.upper[1] + 0.05 * down * s, akimbo.upper[2]] };
    return q;
  };
  const right = settle(1);
  const pose = swap <= 0 ? right : swap >= 1 ? mirror(right) : blendTree(right, mirror(right), swap);
  pose.joy = ease(wrap(beat, 8), 3.8, 4) * (1 - ease(wrap(beat, 8), 7.7, 8));
  return pose;
}

function spin({ beat, energy, soft }: Beat): Pose {
  const b = wrap(beat, 4);
  const p = still();
  const turns = soft || energy < 0.35 ? 1 : 2;
  // The turn starts just before the bar so that the body is already moving on the one.
  const into = b > 3.6 ? b - 4 : b;
  p.yaw = TAU * turns * ease(into, -0.3, 2.3);
  const windUp = track(b, 4, [
    [0, 0.4],
    [0.35, 0],
    [2.9, 0],
    [3.6, 1],
  ]);
  const tight = ease(b, 0, 0.45) * (1 - ease(b, 1.7, 2.45));
  const burst = ease(b, 2.0, 2.5) * (1 - ease(b, 3.2, 3.7));
  const lifted = ease(into, -0.4, -0.1) * (1 - ease(into, 1.95, 2.3));
  p.legL = { ball: [0.01, 0, -0.03], yaw: 0.1, heel: 0.62 * tight, knee: 0 };
  // It turns about the ball of that foot, not about its own middle.
  const [x, z] = [0.01, BALL - 0.03];
  p.root = [x - x * Math.cos(p.yaw) - z * Math.sin(p.yaw), 0, z + x * Math.sin(p.yaw) - z * Math.cos(p.yaw)];
  p.legR = { ball: [mix(-0.25, -0.09, lifted), 0.17 * lifted, mix(0.05, 0.06, lifted)], yaw: -0.35 - 0.35 * lifted, heel: 0.15 * burst + 1.0 * lifted, knee: 0 };
  p.hips = [mix(-0.09, -0.015, tight), -0.03 - 0.13 * windUp + 0.02 * tight - 0.05 * burst * sink(beat), -0.03];
  p.pelvis = [0.08 * windUp, 0.26 * windUp, 0.16 * burst];
  p.spine = [0.02 + 0.1 * windUp, 0.3 * windUp, -0.13 * burst];
  p.chest = [-0.06 + 0.08 * windUp - 0.2 * burst, 0.42 * windUp - 0.12 * tight, -0.13 * burst];
  p.head = [-0.04 - 0.14 * burst, -0.5 * windUp, 0.16 * burst];
  const tucked: ArmPose = { ...wristAt([0.05, 1.25, 0.23], [1, -0.35, 0.3]), fingers: [-0.85, 0.4, 0.2], thumb: [-0.1, 0.8, -0.5], curl: 0.35, point: 0, pinch: 0 };
  const open: ArmPose = { upper: [0.88, 0.3, 0.12], fore: [0.8, 0.58, 0.14], fingers: [0.8, 0.55, 0.1], thumb: [0.1, 0.6, 0.8], curl: 0.08, point: 0, pinch: 0 };
  const wound: ArmPose = { upper: [0.75, -0.3, 0.3], fore: [0.2, -0.05, 0.95], fingers: [-0.2, 0, 0.95], thumb: [-0.2, 0.95, 0.1], curl: 0.2, point: 0, pinch: 0 };
  // Open and tucked point opposite ways, so halfway between them the arms unfurl out in front.
  const unfurl = 0.75 * 4 * tight * (1 - tight);
  const arm = (s: number) => {
    const a = blendTree(blendTree(blendTree(open, relaxed, 0.35 * (1 - burst)), wound, windUp * (s > 0 ? 1 : 0.55)), tucked, tight);
    a.fore[2] += unfurl;
    a.fingers[2] += unfurl;
    return a;
  };
  p.left = arm(1);
  p.right = mirrorArm(arm(-1));
  p.joy = burst;
  p.wide = windUp;
  p.air = 0.3 * burst;
  p.attend = 1 - 0.85 * tight;
  return p;
}

function jump({ beat, energy, soft }: Beat): Pose {
  const f = wrap(beat, 1);
  const n = Math.floor(beat);
  const s = wrap(n, 2) < 1 ? 1 : -1;
  const height = soft ? 0.05 : 0.07 + 0.2 * energy;
  const q = Math.max(0, Math.min(1, (f - 0.24) / 0.76));
  const fly = 4 * q * (1 - q);
  // Landing on the kick folds the knees; pushing off straightens them.
  const crouch = f < 0.24 ? Math.sin((Math.PI * f) / 0.24) ** 0.8 : 0;
  const p = still();
  p.root = [0, height * fly, 0];
  // Odd jumps throw the legs wide, even ones kick the heels up behind.
  const star = s < 0 ? fly * (soft ? 0.3 : 1) : 0;
  const tuck = fly - star;
  const legs = (side: 1 | -1) => ({ ball: [side * (0.13 + 0.25 * star * energy), 0.03 * star + 0.17 * tuck * energy, -0.2 * tuck * energy] as V3, yaw: side * (0.2 + 0.25 * star), heel: ease(fly, 0, 0.55) * (0.7 + 0.5 * tuck), knee: 0 });
  p.legL = legs(1);
  p.legR = legs(-1);
  p.hips = [0, -0.03 - 0.17 * crouch * (0.4 + 0.6 * energy), -0.05 * crouch];
  p.pelvis = [0.2 * crouch + 0.1 * tuck, 0.12 * s * fly, 0];
  p.spine = [0.12 * crouch - 0.12 * fly, 0, 0];
  p.chest = [0.12 * crouch - 0.2 * fly, -0.18 * s * fly, 0.08 * s * fly];
  p.head = [0.22 * crouch - 0.2 * fly, 0, 0.14 * s * fly];
  // The arms drop with the knees and pull the body up off the ground.
  const pump = ease(f, 0.16, 0.5) * (1 - ease(f, 0.8, 1)) * mix(0.6, 1, energy);
  const arm: ArmPose = {
    upper: [0.72, mix(-0.3, 0.86, pump), mix(0.02, 0.16, pump)],
    fore: [mix(0.12, 0.4, pump), mix(0.42, 0.92, pump), mix(0.9, 0.05, pump)],
    fingers: [mix(0, 0.42, pump), mix(0.5, 0.9, pump), mix(0.85, 0.05, pump)],
    thumb: [-0.8, 0.1, 0.4],
    curl: mix(0.85, 0.02, pump),
    point: 0,
    pinch: 0,
  };
  p.left = arm;
  p.right = mirrorArm(arm);
  p.air = 0.55 * fly;
  p.wide = crouch;
  p.joy = ease(fly, 0.35, 0.7);
  return p;
}

function float({ time, energy }: Beat): Pose {
  const a = time * 0.62;
  const p = still();
  const s = (rate: number, shift: number) => Math.sin(a * rate + shift);
  p.root = [0.05 * s(0.8, 1), 0.24 + 0.07 * s(1, 0), 0];
  p.pitch = 0.18 + 0.14 * s(0.7, 0.4);
  p.roll = 0.2 * s(0.6, 2);
  p.yaw = 0.24 * s(0.45, 0.2) * (0.5 + energy);
  p.hips = [0, 0, 0];
  p.pelvis = [0.14 + 0.05 * s(1, 1), 0, 0.05 * s(0.8, 2)];
  p.spine = [-0.1, 0.05 * s(0.9, 0), 0.05 * s(0.7, 1)];
  p.chest = [-0.16 + 0.05 * s(1, 2), 0.08 * s(0.8, 1), 0.05 * s(1, 3)];
  p.neck = [-0.08, 0, 0];
  p.head = [-0.1 + 0.07 * s(0.9, 2.4), 0.12 * s(0.6, 1), 0.12 * s(0.8, 0)];
  p.legL = { ball: [0.1, 0.075 + 0.03 * s(1, 1), -0.05 + 0.05 * s(0.9, 2)], yaw: 0.12, heel: 1.05, knee: 0 };
  p.legR = { ball: [-0.1, 0.27 + 0.045 * s(0.8, 0), -0.19 + 0.04 * s(1, 0)], yaw: -0.1, heel: 1.25, knee: 0 };
  const arm = (shift: number): ArmPose => ({
    upper: [0.86, 0.16 + 0.26 * s(1, shift), 0.24 + 0.14 * s(0.8, shift + 1)],
    fore: [0.72, 0.36 + 0.34 * s(1, shift - 0.7), 0.42],
    fingers: [0.75, 0.12 + 0.45 * s(1, shift - 1.4), 0.35],
    thumb: [0.05, 0.75, 0.6],
    curl: 0.17 + 0.09 * s(1.2, shift),
    point: 0.35,
    pinch: 0,
  });
  p.left = arm(0.4);
  p.right = mirrorArm(arm(2.3));
  p.air = 1;
  p.wide = 0.35 + 0.2 * s(0.5, 1);
  return p;
}

function present({ time, beat, energy }: Beat): Pose {
  const p = still();
  const breath = Math.sin(time * 1.3);
  const nod = sink(beat) * energy;
  // Pelvis and spine cancel, so the hand stays exactly where a close-up expects it.
  const sway = 0.7 * energy * Math.sin((Math.PI * beat) / 2);
  p.hips = [0.045 + 0.05 * sway, -0.012 - 0.03 * nod, 0];
  p.pelvis = [0, 0.1, 0.06 + 0.1 * sway];
  p.spine = [0.02, 0.04, -0.055 - 0.1 * sway];
  p.chest = [-0.03 - 0.012 * breath, 0.1, -0.025];
  p.neck = [0.03, -0.06, 0.02];
  p.head = [0.03 + 0.08 * nod, -0.05, 0.12 + 0.02 * breath + 0.06 * sway];
  const held = wristAt([0.21, 1.31 + 0.004 * breath, 0.3], [0.3, -1, -0.1]);
  p.right = mirrorArm({ ...held, fingers: [0.874, 0.472, -0.11], thumb: [-0.394, 0.824, 0.406], curl: 0.55, point: 0, pinch: 1 });
  p.left = structuredClone(akimbo);
  p.legR.heel = 0.32;
  p.legR.ball = [-0.12, 0, 0.045];
  return p;
}

function reach({ time, beat, energy }: Beat): Pose {
  const p = still();
  const sway = Math.sin((Math.PI * beat) / 4);
  const breath = Math.sin(time * 1.2);
  const nod = sink(beat) * energy;
  p.hips = [0.07 * sway, -0.03 - 0.03 * nod, 0.01];
  p.pelvis = [-0.03, 0.05 * sway, 0.11 * sway];
  p.spine = [-0.06, 0, -0.08 * sway];
  p.chest = [-0.2 - 0.03 * breath + 0.06 * nod, -0.08 * sway, -0.09 * sway];
  p.neck = [-0.06, 0, 0];
  p.head = [-0.13 + 0.1 * nod, 0.05 * sway, 0.1 * sway];
  const arm = (s: number): ArmPose => ({
    upper: [0.86, 0.12 + 0.06 * breath + 0.2 * sway * s, 0.36],
    fore: [0.76, 0.42 + 0.06 * breath + 0.24 * sway * s, 0.46],
    fingers: [0.78, 0.2, 0.6],
    thumb: [0.45, 0.6, -0.65],
    curl: 0.06,
    point: 0,
    pinch: 0,
  });
  p.left = arm(1);
  p.right = mirrorArm(arm(-1));
  p.legL.ball = [0.13, 0, 0.03];
  p.legR.ball = [-0.13, 0, -0.02];
  p.wide = 0.5;
  return p;
}

/** Flat on its back along z with the head towards -z, its middle over the origin and its back on y = 0. */
function sleep({ time }: Beat): Pose {
  const p = still();
  const breath = Math.sin(time * 1.05);
  p.root = [0, 0.15, 0.93];
  p.pitch = -Math.PI / 2;
  p.hips = [0, 0, 0];
  p.chest = [-0.02 - 0.03 * breath, 0, 0.03];
  p.neck = [0.06, 0.08, 0];
  p.head = [0.04, 0.26, 0.08];
  p.legL = { ball: [0.09, 0, -0.06], yaw: 0.35, heel: 0.45, knee: 0 };
  p.legR = { ball: [-0.08, 0.055, 0.02], yaw: -0.3, heel: 0.5, knee: 0 };
  p.left = { ...structuredClone(relaxed), upper: [0.42, -0.9, -0.05], fore: [0.3, -0.94, 0.06], fingers: [0.24, -0.95, 0.02], curl: 0.35 };
  p.right = mirrorArm({ ...wristAt([0.08, 1.2, 0.175 + 0.006 * breath], [0.9, -0.2, -0.4]), fingers: [-0.92, -0.2, 0.05], thumb: [-0.25, 0.95, 0.05], curl: 0.2, point: 0, pinch: 0 });
  p.lids = 1;
  p.attend = 0;
  return p;
}

/** In place, one step to a beat. A foot on the ground moves back at exactly `STRIDE` per beat. */
function walk({ beat, energy }: Beat): Pose {
  const p = still();
  const stance = 1.14;
  const reachOut = 0.41;
  const leg = (at: number, side: 1 | -1) => {
    const b = wrap(at, 2);
    const off = reachOut - stance * STRIDE;
    const f = (b - stance) / (2 - stance);
    // A cubic that leaves and meets the ground at walking speed, so contact has no skid.
    const speed = -STRIDE * (2 - stance);
    const h = f * f * (3 - 2 * f);
    const swing = off + (reachOut - off) * h + speed * (f * (1 - f) * (1 - f) - f * f * (1 - f));
    const flying = b > stance;
    return { ball: [side * 0.085, flying ? 0.1 * Math.sin(Math.PI * f) ** 1.3 : 0, flying ? swing : reachOut - b * STRIDE] as V3, yaw: side * 0.07, heel: flying ? 0.95 * (1 - ease(f, 0.05, 0.85)) : 0.95 * ease(b, 0.55, stance), knee: 0 };
  };
  p.legR = leg(beat, -1);
  p.legL = leg(beat + 1, 1);
  const s = Math.sin(Math.PI * (beat + 0.02));
  const stride = Math.cos(Math.PI * beat);
  p.air = 0.2;
  p.hips = [-0.024 * s, -0.045, 0.01];
  p.pelvis = [0.02, 0.17 * stride, -0.08 * s];
  p.spine = [-0.02, -0.14 * stride, 0.06 * s];
  p.chest = [-0.05, -0.25 * stride, 0.04 * s];
  p.neck = [0.02, 0.08 * stride, 0];
  p.head = [0.02 + 0.05 * energy * sink(beat), 0.05 * stride, -0.03 * s];
  const arm = (k: number): ArmPose => ({ upper: [0.24, -0.95, 0.03 + 0.42 * k], fore: [0.08, -0.86, 0.24 + 0.5 * k], fingers: [0.02, -0.92, 0.22 + 0.45 * k], thumb: [-0.35, 0.1, 0.92], curl: 0.26, point: 0, pinch: 0 });
  p.left = arm(stride);
  p.right = mirrorArm(arm(-stride));
  return p;
}

/** Down on its right knee and folded over whoever is small and in front of it, with its left hand on the ground and an open right one held out, palm up. */
function kneel({ time, beat, energy }: Beat): Pose {
  const p = still();
  const breath = Math.sin(time * 1.1);
  const nod = sink(beat) * energy;
  p.hips = [0.01, -0.45, -0.02];
  p.pelvis = [0.75, 0.05, 0.02];
  p.spine = [0.35 + 0.01 * breath, 0.04, 0];
  p.chest = [0.3 - 0.02 * breath + 0.02 * nod, 0.05, -0.03];
  p.neck = [-0.15, -0.04, 0];
  p.head = [-0.12 + 0.05 * nod, -0.05, 0.08 + 0.02 * breath];
  p.legL = { ball: [0.27, 0, 0.18], yaw: 0.6, heel: 0, knee: 0 };
  p.legR = { ball: [-0.12, 0, -0.52], yaw: -0.06, heel: 1.25, knee: 0 };
  // The chest looks at the floor, so forwards is up its own axes and down is out in front of it.
  p.right = { upper: [-0.36, 0.47, 0.79], fore: [0.03, 0.81, 0.6 - 0.012 * breath], fingers: [0.1, 0.97, 0.25], thumb: [-1, 0.05, -0.1], curl: 0.14, point: 0.3, pinch: 0 };
  p.left = { upper: [0.4, 0.14, 0.92], fore: [0.02, -0.05, 1], fingers: [-0.3, 0.88, 0.35], thumb: [-0.8, -0.3, 0.1], curl: 0.2, point: 0, pinch: 0 };
  p.wide = 0.3;
  return p;
}

/** Down on one knee and still in the song: rocking on the beat, a hand held out to whoever is in front. */
function crouch(at: Beat): Pose {
  const { beat, energy } = at;
  const p = kneel(at);
  const bounce = sink(beat) * energy;
  const sway = Math.sin(beat * Math.PI * 0.5) * energy;
  p.hips = [0.01 + 0.012 * sway, -0.45 - 0.012 * bounce, -0.02];
  p.pelvis = [0.5 + 0.04 * bounce, 0.05, 0.02 + 0.03 * sway];
  p.spine = [0.26 + 0.05 * bounce, 0.04 + 0.05 * sway, 0.05 * sway];
  p.chest = [0.2 + 0.04 * bounce, 0.05 + 0.08 * sway, 0.05 * sway];
  p.neck = [-0.1, -0.04, 0];
  p.head = [0.02 + 0.09 * bounce, -0.05, 0.04 + 0.11 * sway];
  // The free hand keeps talking: a wave across, then a beckon.
  const across = Math.sin(beat * Math.PI) * energy * (0.5 + 0.5 * Math.cos((beat * Math.PI) / 4));
  const beckon = (0.5 + 0.5 * Math.sin(beat * Math.PI)) * energy * (0.5 - 0.5 * Math.cos((beat * Math.PI) / 4));
  p.right = { ...p.right, fore: [0.03 - 0.5 * across, 0.81 - 0.25 * beckon, 0.6 + 0.3 * beckon], fingers: [0.1 - 0.75 * across, 0.97 - 0.5 * beckon, 0.25 + 0.6 * beckon], curl: 0.14 + 0.5 * beckon };
  return p;
}

/** A foot comes up over the last beats of a bar and down on the first of the next, the right and then the left. */
function stomp({ beat, energy }: Beat): Pose {
  const b = wrap(beat, 4);
  const lift = ease(b, 1.9, 3.3) * (1 - ease(b, 3.72, 4)) * (0.4 + 0.6 * energy);
  const since = wrap(beat + 0.3, 4) - 0.3;
  const hit = Math.exp(-2.6 * Math.max(0, since)) * ease(since, -0.3, 0.12);
  const down = sink(beat) * energy;
  const p = still();
  p.legR = { ball: [-0.2 + 0.02 * lift, 0.4 * lift, 0.02 + 0.2 * lift], yaw: -0.3, heel: 0.3 * lift, knee: 0 };
  p.legL = { ball: [0.2, 0, 0.02], yaw: 0.3, heel: 0, knee: 0 };
  p.hips = [0.12 * lift, -0.05 - 0.05 * down - 0.12 * hit, -0.02];
  p.pelvis = [0.04 + 0.12 * hit, 0.14 * lift, 0.16 * lift];
  p.spine = [-0.12 * lift + 0.16 * hit, 0, -0.14 * lift];
  p.chest = [-0.16 * lift + 0.2 * hit + 0.06 * down, -0.2 * lift, -0.1 * lift];
  p.head = [-0.14 * lift + 0.2 * hit + 0.06 * down, 0, 0.1 * lift];
  const arm = (high: number): ArmPose => ({
    upper: [0.84, mix(-0.3, 0.55, high) - 0.3 * hit, 0.22],
    fore: [mix(0.4, 0.55, high), mix(0.3, 0.85, high) - 0.6 * hit, 0.45],
    fingers: [0.5, mix(0.4, 0.85, high) - 0.6 * hit, 0.4],
    thumb: [-0.6, 0.5, 0.3],
    curl: mix(0.8, 0.12, lift),
    point: 0,
    pinch: 0,
  });
  p.left = arm(lift);
  p.right = mirrorArm(arm(0.75 * lift));
  p.wide = hit;
  p.joy = ease(b, 0.4, 0.7) * (1 - ease(b, 1.7, 2));
  // Changing feet while both are on the ground.
  const odd = (bar: number) => wrap(bar, 2);
  const bar = Math.floor(beat / 4);
  const other = mix(odd(bar - 1), odd(bar), ease(b, 0.9, 1.7));
  return other <= 0 ? p : other >= 1 ? mirror(p) : blendTree(p, mirror(p), other);
}

/** Has a field of people in both hands: down on the one, across, out, and up again. */
function conduct({ beat, energy }: Beat): Pose {
  const p = still();
  const e = 0.45 + 0.55 * energy;
  const down = sink(beat);
  const lead = swing(beat / 2);
  const lift = (at: number) => 0.5 + 0.5 * Math.cos((Math.PI * wrap(at, 4)) / 2);
  p.legR = { ball: [-0.2, 0, 0.03], yaw: -0.36, heel: 0.35 * ease(lead, 0.2, 0.9), knee: 0 };
  p.legL = { ball: [0.2, 0, -0.02], yaw: 0.36, heel: 0.35 * ease(-lead, 0.2, 0.9), knee: 0 };
  p.hips = [0.09 * lead * e, -0.05 - 0.06 * down * e, 0.02];
  p.pelvis = [0.05 * down, 0.12 * lead, 0.12 * lead * e];
  p.spine = [-0.02 + 0.06 * down * e, 0.06 * lead, -0.1 * lead * e];
  p.chest = [-0.12 + 0.18 * down * e, 0.2 * lead * e, -0.08 * lead];
  p.head = [-0.08 + 0.18 * down * e, 0.1 * lead, 0.1 * lead];
  const arm = (at: number, s: 1 | -1): ArmPose => {
    const up = lift(at);
    const out = 0.5 + 0.5 * Math.sin((Math.PI * wrap(at, 4)) / 2) * s;
    return {
      upper: [0.62 + 0.3 * out, mix(-0.25, 0.7, up), 0.42 - 0.2 * out],
      fore: [mix(-0.05, 0.75, out), mix(0.15, 0.95, up), 0.6 - 0.35 * up],
      fingers: [mix(-0.2, 0.8, out), mix(-0.1, 0.9, up), 0.55 - 0.2 * up],
      thumb: [-0.4, 0.8, 0.2],
      curl: 0.18 + 0.4 * (1 - up),
      point: 0.5,
      pinch: 0,
    };
  };
  p.left = arm(beat, 1);
  p.right = mirrorArm(arm(beat + 1, -1));
  p.wide = 0.25 * down;
  return p;
}

/** Both hands over its head under something wide, which goes down and up with the knees. */
function hoist({ time, beat, energy }: Beat): Pose {
  const p = still();
  const down = sink(beat) * energy;
  const sway = Math.sin((Math.PI * beat) / 4) * energy;
  p.legR = { ball: [-0.2, 0, 0.02], yaw: -0.36, heel: 0, knee: 0 };
  p.legL = { ball: [0.2, 0, 0.02], yaw: 0.36, heel: 0, knee: 0 };
  p.hips = [0.06 * sway, -0.05 - 0.06 * down, 0];
  p.pelvis = [0.03 * down, 0, 0.09 * sway];
  p.spine = [-0.04, 0, -0.07 * sway];
  p.chest = [-0.1 + 0.06 * down, 0, -0.02 * sway];
  p.head = [-0.05 + 0.14 * down, 0.12 * Math.sin(time * 0.9), 0.12 * sway];
  const arm: ArmPose = { upper: [0.6, 0.78, 0.14], fore: [0.3, 0.95, 0.08], fingers: [0.05, 0.98, 0.18], thumb: [-0.95, 0.1, 0.2], curl: 0.4, point: 0, pinch: 0 };
  p.left = arm;
  p.right = mirrorArm(arm);
  p.joy = ease(wrap(beat, 8), 3.8, 4.2) * (1 - ease(wrap(beat, 8), 7.4, 7.9));
  return p;
}

/** Holds something small up in its right hand, to see somebody by, and the other out to them. It walks as much as it has energy to. */
function carry(at: Beat): Pose {
  const { time, energy } = at;
  const p = blendTree({ ...idle({ ...at, energy: 0 }), yaw: 0 }, walk({ ...at, energy: 0.3 }), ease(energy, 0.05, 0.6));
  const breath = Math.sin(time * 1.3);
  p.right = mirrorArm({ ...wristAt([0.27, 1.3 + 0.008 * breath, 0.27], [0.5, -1, -0.3]), fingers: [0.3, 0.2, 0.93], thumb: [-0.6, 0.7, 0.1], curl: 0.5, point: 0, pinch: 1 });
  const free: ArmPose = { ...wristAt([0.24, 1.02 + 0.01 * breath, 0.3], [0.5, -1, -0.4]), fingers: [0.05, 0.1, 1], thumb: [0.9, 0.35, 0.1], curl: 0.2, point: 0.2, pinch: 0 };
  p.left = blendTree(free, p.left, ease(energy, 0.1, 0.7));
  p.wide = 0.25;
  return p;
}

/** Off the ground and leaning down to somebody, with its right hand held out to be taken. The hand keeps still however much the rest of it floats. */
function offer(at: Beat): Pose {
  const { time, beat, energy } = at;
  const p = float({ ...at, energy: 0 });
  const breath = Math.sin(time * 1.2);
  p.root = [0, 0.1, 0];
  p.yaw = p.roll = 0;
  p.pitch = 0.03;
  p.pelvis = [0.06, 0.06, 0];
  p.spine = [0.02, 0.06, 0.03];
  p.chest = [0.04, 0.1, 0.02];
  p.neck = [-0.08, -0.1, 0];
  p.head = [-0.06 + 0.06 * sink(beat) * energy, -0.12, 0.12 + 0.02 * breath];
  p.right = mirrorArm({ ...wristAt([0.27, 1.32, 0.43], [0.5, -1, -0.2]), fingers: [0.02, 0.1, 1], thumb: [0.9, 0.4, 0.1], curl: 0.14, point: 0.1, pinch: 0 });
  p.left = { ...wristAt([0.44, 1.02 + 0.02 * breath, -0.1], [0.6, -0.6, -0.8]), fingers: [0.7, -0.5, 0.1], thumb: [0.1, 0.3, 0.9], curl: 0.2, point: 0.2, pinch: 0 };
  p.joy = 0.6;
  return p;
}

/** Flying, its head the way it goes and its chest to the ground: arms out as wings, legs trailing, a slow wave through all of it. */
function soar({ time, beat, energy }: Beat): Pose {
  const p = still();
  const wave = (late: number) => Math.sin((Math.PI * beat) / 2 - late) * (0.4 + 0.6 * energy);
  const bank = Math.sin(time * 0.7);
  p.hips = [0, 0, 0.02 * wave(0.9)];
  p.pelvis = [0.12 + 0.07 * wave(1.2), 0, 0.03 * bank];
  p.spine = [-0.12 + 0.05 * wave(0.6), 0, 0];
  p.chest = [-0.2 + 0.05 * wave(0), 0.04 * bank, 0.03 * bank];
  p.neck = [-0.32, 0, 0];
  p.head = [-0.42 + 0.05 * wave(0), 0.06 * bank, 0];
  const wing = (s: number): ArmPose => ({
    upper: [0.95, 0.2 + 0.09 * wave(0.4) + 0.05 * bank * s, -0.06],
    fore: [0.97, -0.02 + 0.13 * wave(0.9), 0.05],
    fingers: [0.96, -0.2 + 0.16 * wave(1.4), 0.02],
    thumb: [0.15, 0.95, 0.2],
    curl: 0.08,
    point: 0.2,
    pinch: 0,
  });
  p.left = wing(1);
  p.right = mirrorArm(wing(-1));
  p.legL = { ball: [0.08, 0.05 + 0.03 * wave(1.8), -0.08 - 0.05 * wave(1.8)], yaw: 0.08, heel: 1.2, knee: 0 };
  p.legR = { ball: [-0.08, 0.11 + 0.03 * wave(2.2), -0.14 - 0.05 * wave(2.2)], yaw: -0.08, heel: 1.25, knee: 0 };
  p.air = 1;
  p.wide = 0.25;
  p.joy = 0.35;
  return p;
}

/** The same, with its right hand let down to trail in whatever it flies over. */
function skim(at: Beat): Pose {
  const { time } = at;
  const p = soar(at);
  const drag = Math.sin(time * 2.1);
  p.spine[2] = -0.1;
  p.chest[2] -= 0.14;
  p.right = { upper: [-0.5, 0.16 + 0.03 * drag, 0.85], fore: [-0.2, 0.06 - 0.03 * drag, 0.97], fingers: [-0.05, -0.42 - 0.05 * drag, 0.9], thumb: [0.4, 0.85, 0.2], curl: 0.12, point: 0, pinch: 0 };
  p.joy = 0.7;
  return p;
}

/** Two open hands side by side, for somebody to stand in. Nothing below the neck moves, so that the floor they make keeps still. */
function palms({ time, beat, energy }: Beat, wrist: V3, bow: number): Pose {
  const p = still();
  p.hips = [0, -0.03, 0];
  p.neck = [bow, 0, 0];
  p.head = [bow + 0.05 * sink(beat) * energy, 0.05 * Math.sin(time * 0.8), 0.07 * Math.sin((Math.PI * beat) / 4) * energy];
  p.left = { ...wristAt(wrist, [0.3, -1, -0.15]), fingers: [0.02, 0.1, 1], thumb: [0.9, 0.45, 0.1], curl: 0.16, point: 0, pinch: 0 };
  p.right = mirrorArm(p.left);
  p.legL = { ball: [0.17, 0, 0.03], yaw: 0.3, heel: 0, knee: 0 };
  p.legR = { ball: [-0.17, 0, -0.03], yaw: -0.3, heel: 0, knee: 0 };
  p.wide = 0.4;
  return p;
}
const cup = (at: Beat) => palms(at, [0.05, 1.49, 0.47], 0.12);
const raise = (at: Beat) => palms(at, [0.05, 1.735, 0.17], -0.2);

export const MOVES: Record<Move, (at: Beat) => Pose> = { idle, groove, point, spin, jump, float, present, reach, sleep, walk, kneel, crouch, stomp, conduct, hoist, carry, cup, raise, offer, soar, skim };

export type Dance<M extends string = Move> = {
  move: M;
  was?: M;
  blend: number;
  energy: number;
  soft: boolean;
  pinch?: boolean;
  /** Another move laid over whatever they are doing, `most` of the way: for something the owner set off, which no routine can know of. */
  over?: { move: M; most: number };
};

/** Asks a set of moves for the stance at any instant of a recording. */
export function choreograph<M extends string>(moves: Record<M, (at: Beat) => Pose>, beatAt: (time: number) => number) {
  return (time: number, { move, was, blend, energy, soft, pinch, over }: Dance<M>): Pose => {
    const at: Beat = { time, beat: beatAt(time), energy: soft ? energy * 0.55 : energy, soft };
    const change = (from: Pose, pose: Pose, k: number) => {
      // Take the short way round when only one of the two is turning.
      from.yaw -= TAU * Math.round((from.yaw - pose.yaw) / TAU);
      const mixed = blendTree(from, pose, k);
      // Feet that have to travel are picked up instead of dragged.
      for (const leg of ['legL', 'legR'] as const) {
        const d = Math.hypot(from[leg].ball[0] - pose[leg].ball[0], from[leg].ball[2] - pose[leg].ball[2]);
        mixed[leg].ball[1] += Math.min(0.09, d * 0.45) * Math.sin(k * Math.PI);
      }
      return mixed;
    };
    let pose = moves[move](at);
    if (was && was !== move && blend < 1) pose = change(moves[was](at), pose, ease(blend));
    if (over && over.most > 0) pose = change(pose, moves[over.move](at), Math.min(1, over.most));
    if (pinch) pose.right.pinch = 1;
    return pose;
  };
}
