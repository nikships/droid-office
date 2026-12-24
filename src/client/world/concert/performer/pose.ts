/** Everything that defines the headliner's stance at one instant. Lengths are metres and angles radians, in its own axes: +y up, +z forwards, +x its left. */
export type V3 = [x: number, y: number, z: number];

export type ArmPose = {
  /** Directions of the upper arm, forearm, fingers and thumb, seen from the chest. */
  upper: V3;
  fore: V3;
  fingers: V3;
  thumb: V3;
  /** 0 is an open hand, 1 a fist. */
  curl: number;
  /** Straightens the index finger out of whatever the others do. */
  point: number;
  /** Finger and thumb meet around the pill. */
  pinch: number;
};
export type LegPose = {
  /** Where the ball of the foot is. `y` is 0 on the floor. */
  ball: V3;
  yaw: number;
  /** Heel raised about the ball. */
  heel: number;
  /** Turns the knee up instead of over the toes, for legs drawn up in front of a seated body. */
  knee: number;
};
export type Pose = {
  root: V3;
  yaw: number;
  pitch: number;
  roll: number;
  /** Pelvis offset from standing height, then its pitch, yaw and roll. */
  hips: V3;
  pelvis: V3;
  spine: V3;
  chest: V3;
  neck: V3;
  head: V3;
  left: ArmPose;
  right: ArmPose;
  legL: LegPose;
  legR: LegPose;
  /** Weightlessness of the cape. */
  air: number;
  /** 1 squints the eyes into happy arcs. */
  joy: number;
  /** 1 opens them wide. */
  wide: number;
  lids: number;
  /** How much of `gaze` the head follows. */
  attend: number;
};

export const mix = (a: number, b: number, k: number) => a + (b - a) * k;
const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
export const ease = (x: number, from = 0, to = 1) => {
  const k = clamp01((x - from) / (to - from));
  return k * k * (3 - 2 * k);
};
export const wrap = (x: number, n: number) => ((x % n) + n) % n;

export function blendTree<T>(a: T, b: T, k: number): T {
  if (typeof a === 'number') return mix(a, b as number, k) as T;
  if (Array.isArray(a)) return a.map((value, i) => blendTree(value, (b as unknown[])[i], k)) as T;
  const out: Record<string, unknown> = {};
  for (const key in a) out[key] = blendTree(a[key], b[key], k);
  return out as T;
}

export const norm = ([x, y, z]: V3): V3 => {
  const n = Math.hypot(x, y, z) || 1;
  return [x / n, y / n, z / n];
};
export const flip = ([x, y, z]: V3): V3 => [-x, y, z];
export const mirrorArm = (arm: ArmPose): ArmPose => ({ ...arm, upper: flip(arm.upper), fore: flip(arm.fore), fingers: flip(arm.fingers), thumb: flip(arm.thumb) });
const mirrorLeg = (leg: LegPose): LegPose => ({ ball: flip(leg.ball), yaw: -leg.yaw, heel: leg.heel, knee: leg.knee });
const turn = ([pitch, yaw, roll]: V3): V3 => [pitch, -yaw, -roll];
export const mirror = (p: Pose): Pose => ({
  ...p,
  root: flip(p.root),
  yaw: -p.yaw,
  roll: -p.roll,
  hips: flip(p.hips),
  pelvis: turn(p.pelvis),
  spine: turn(p.spine),
  chest: turn(p.chest),
  neck: turn(p.neck),
  head: turn(p.head),
  left: mirrorArm(p.right),
  right: mirrorArm(p.left),
  legL: mirrorLeg(p.legR),
  legR: mirrorLeg(p.legL),
});

export type Arm = { upper: number; fore: number /** The left one. */; shoulder: V3 };
/** Upper arm and forearm directions that bring the left wrist to a point beside the standing body. `pole` is where the elbow goes. */
export const reacher =
  ({ upper: near, fore: far, shoulder }: Arm) =>
  (wrist: V3, pole: V3): Pick<ArmPose, 'upper' | 'fore'> => {
    const d: V3 = [wrist[0] - shoulder[0], wrist[1] - shoulder[1], wrist[2] - shoulder[2]];
    const length = Math.min(Math.hypot(...d), (near + far) * 0.995);
    const n = norm(d);
    const along = pole[0] * n[0] + pole[1] * n[1] + pole[2] * n[2];
    const out = norm([pole[0] - n[0] * along, pole[1] - n[1] * along, pole[2] - n[2] * along]);
    const cos = Math.max(-1, Math.min(1, (near * near + length * length - far * far) / (2 * near * length)));
    const sin = Math.sqrt(1 - cos * cos);
    const upper = n.map((v, i) => v * cos + out[i] * sin) as V3;
    const fore = norm(n.map((v, i) => v * length - upper[i] * near) as V3);
    return { upper, fore };
  };

/** A looping curve through [beat, value] keys. Equal neighbours hold perfectly still, which is what plants a foot. */
export function track(beat: number, period: number, keys: readonly (readonly [number, number])[]): number {
  const b = wrap(beat, period);
  for (let i = keys.length - 1; i >= 0; i--) {
    if (b < keys[i][0]) continue;
    const next = keys[i + 1] ?? [period + keys[0][0], keys[0][1]];
    return mix(keys[i][1], next[1], ease((b - keys[i][0]) / (next[0] - keys[i][0])));
  }
  const last = keys[keys.length - 1];
  return mix(last[1], keys[0][1], ease((b + period - last[0]) / (keys[0][0] + period - last[0])));
}

const along = (f: number, keys: readonly (readonly [number, number])[]) => {
  let i = 0;
  while (i < keys.length - 2 && f >= keys[i + 1][0]) i++;
  return mix(keys[i][1], keys[i + 1][1], ease(f, keys[i][0], keys[i + 1][0]));
};
/** Counts beats, but holds each one, draws back, and whips to the next just in time to land on it. */
export function strike(beat: number): number {
  const n = Math.floor(beat);
  return (
    n +
    along(beat - n, [
      [0, 0.06],
      [0.2, -0.03],
      [0.4, 0],
      [0.66, -0.15],
      [1, 1.06],
    ])
  );
}
/** 1 on even beats and -1 on odd ones. Each hit overshoots, holds, and leans further back before it lets go. */
export function swing(beat: number): number {
  const n = Math.floor(beat);
  const side = wrap(n, 2) < 1 ? 1 : -1;
  return (
    side *
    along(beat - n, [
      [0, 1.1],
      [0.2, 0.92],
      [0.4, 1],
      [0.64, 1.26],
      [1, -1.1],
    ])
  );
}
/** 1 just after every beat, 0 between beats: the sink of the knees. */
export const sink = (beat: number) => (0.5 + 0.5 * Math.cos(Math.PI * 2 * (beat - 0.07))) ** 1.4;
