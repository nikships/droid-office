import * as THREE from 'three';

/** Round towers on the table. The first is the library the ball comes out of. */
export const TOWERS = [
  { x: 0, z: 0, r: 10.8, h: 30 },
  { x: 23, z: 44, r: 8, h: 13 },
  { x: -21, z: 61, r: 9, h: 17 },
  { x: 17, z: 85, r: 8, h: 12 },
  { x: -25, z: 100, r: 7, h: 14 },
] as const;
export const BALL = 3.1;
export const TARGETS = { x: 45, z: [106, 111.5, 117, 122.5, 128] } as const;
export const SLING = { x: -33, z: 128 } as const;
export const FLIPPER = { x: 34, z: 147, length: 27, rest: 0.5, swing: 0.95 } as const;
/** The headliner at the machine: a table comes up to its waist. */
export const PLAYER = { at: new THREE.Vector3(0, -17, 189), scale: 25 } as const;
/** Beats of the act. */
export const LAUNCH = 8;
export const FLIP = 13;
export const JACKPOT = 14;
const LEAP = 13.6;

/** Where the ball touches a tower when it comes from this side of it. */
const against = (tower: number, dx: number, dz: number) => {
  const { x, z, r } = TOWERS[tower];
  const far = Math.hypot(dx, dz);
  return new THREE.Vector3(x + (dx / far) * (r * 1.16 + BALL), BALL, z + (dz / far) * (r * 1.16 + BALL));
};

/** Everything the ball hits: when, where, and which tower rings, if it is one. `hop` is how high it bounces on the way to the next. */
export const HITS: readonly { beat: number; at: THREE.Vector3; tower?: number; hop: number }[] = [
  { beat: 10, at: against(1, -0.8, -0.6), tower: 1, hop: 3 },
  { beat: 10.5, at: against(2, 0.92, -0.4), tower: 2, hop: 2 },
  { beat: 11, at: against(3, -0.86, -0.5), tower: 3, hop: 3 },
  { beat: 11.5, at: against(4, 0.9, -0.42), tower: 4, hop: 2 },
  { beat: 12, at: new THREE.Vector3(TARGETS.x - 0.6 - BALL, BALL, 117), hop: 2 },
  { beat: 12.5, at: new THREE.Vector3(SLING.x + 9.6 + BALL, BALL, SLING.z), hop: 0 },
  { beat: FLIP, at: new THREE.Vector3(14, BALL, 151.6), hop: 0 },
];

/** The car park ramp up the left side, from the lawn to where it lets go. */
export const RAMP = new THREE.CatmullRomCurve3(
  [
    [-8, 0, 134],
    [-30, 0.4, 108],
    [-46, 5, 84],
    [-49, 13, 60],
    [-46, 21, 38],
    [-38, 27, 22],
  ].map(([x, y, z]) => new THREE.Vector3(x, y, z)),
  false,
  'centripetal',
);

/** Straight up out of the library and down on the first tower exactly two beats later. */
const RISE = { x: 0.24, from: 0.66, z: 0.68, g: 106 };

/** The ball's middle on any beat from the launch on. */
export function rolled(beat: number, out: THREE.Vector3): THREE.Vector3 {
  const first = HITS[0];
  if (beat < first.beat) {
    const t = Math.max(0, beat - LAUNCH);
    const span = first.beat - LAUNCH;
    const up = (first.at.y - RISE.from + 0.5 * RISE.g * span * span) / span;
    const away = Math.max(0, (t - 0.45) / (span - 0.45));
    const off = Math.max(0, 1 - t / 0.35);
    return out.set(RISE.x * off + first.at.x * away, RISE.from + up * t - 0.5 * RISE.g * t * t, RISE.z * off + first.at.z * away);
  }
  for (let i = 0; i < HITS.length - 1; i++) {
    const [a, b] = [HITS[i], HITS[i + 1]];
    if (beat >= b.beat) continue;
    const x = (beat - a.beat) / (b.beat - a.beat);
    out.lerpVectors(a.at, b.at, x);
    out.y += 4 * x * (1 - x) * a.hop;
    return out;
  }
  const flip = HITS[HITS.length - 1].at;
  if (beat < LEAP) {
    const x = (beat - FLIP) / (LEAP - FLIP);
    const onto = 0.2;
    if (x < onto) return out.lerpVectors(flip, RAMP.getPointAt(0), x / onto).setY(BALL);
    RAMP.getPointAt((x - onto) / (1 - onto), out);
    out.y += BALL + 0.3;
    return out;
  }
  const x = Math.min(1, (beat - LEAP) / (JACKPOT - LEAP));
  RAMP.getPointAt(1, out).lerp(new THREE.Vector3(0, TOWERS[0].h - 1, 0), x);
  out.y += (1 - x) * (BALL + 0.3) + 4 * x * (1 - x) * 16;
  return out;
}
/** The desk's paperweight grows into a wrecking ball on its way up. */
export const girth = (beat: number) => THREE.MathUtils.lerp(0.075, BALL, THREE.MathUtils.smoothstep(beat, LAUNCH + 0.05, LAUNCH + 0.9));

/** How brightly each tower rings, for the shaders. The library rings for the jackpot. */
export function ringing(beat: number, out: Float32Array): Float32Array {
  out.fill(0);
  for (const { beat: when, tower } of HITS) if (tower !== undefined && beat >= when) out[tower] = Math.exp(-2.6 * (beat - when));
  if (beat >= JACKPOT) for (let i = 0; i < out.length; i++) out[i] = Math.max(out[i], Math.exp(-1.1 * (beat - JACKPOT)) * (i ? 0.8 : 1.3));
  else if (beat >= LAUNCH + 0.35) out[0] = 0.45 * Math.exp(-1.6 * (beat - LAUNCH - 0.35));
  return out;
}
