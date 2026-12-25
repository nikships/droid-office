import * as THREE from 'three';

const { clamp, lerp, smoothstep } = THREE.MathUtils;

/** Beats of the act: the last stamp comes down on the owner, the flipper, and into the dark. */
export const LAUNCH = 8;
export const JACKPOT = 13;
export const FLIP = 15;
export const DRAIN = 16;
/** Where the way parts, when it is settled which one the owner is on, and where both come together. */
export const FORK = { settled: 10.12, from: 10.25, until: 12.15 } as const;

/** Half as wide as the ball, which is a metre and a bit across. */
export const BALL = 0.55;
/** The ball rolls this far ahead of whoever rides it, where they can see it take every bumper. */
export const AHEAD = 2.5;
/** They swing this much less than the ball does, so what it hits passes beside them and not through them. */
export const ASIDE = 1.4;
/** How far to either side a bumper sends it. */
const SWING = 4.6;
const beside = (side: number, z: number, r: number, h: number) => ({ x: side * (SWING + BALL + r * 1.16), z, r, h });
/** Round towers on the table: the library the ball comes out of, the three it is bounced between, and one to fly over. */
export const TOWERS = [{ x: 0, z: 0, r: 10.8, h: 30 }, beside(1, 24, 6.5, 13), beside(-1, 36, 7, 16), beside(1, 48, 6, 11), { x: 14.5, z: 63, r: 5.2, h: 6 }] as const;
export const TARGETS = { x: 9 + BALL + 0.6, half: 0.6, z: [85, 90.5, 96, 101.5, 107] } as const;
export const SLING = { x: -8 - BALL - 10.1, z: 121, half: 10.1 } as const;
export const FLIPPER = { x: 34, z: 138, length: 30, rest: 0.5, swing: 0.95 } as const;
/** The headliner at the machine, a hundred metres tall: the table comes up to its waist. */
export const PLAYER = { at: new THREE.Vector3(0, -45, 212), scale: 55 } as const;
/** The way out of the library, towards the flippers. */
export const DOOR = { half: 2.3, high: 3.6, opens: 7.1 } as const;

/** How far down the table the two ways from the fork meet again. */
const MEET = 72;

/** The ramp up the middle that it takes off from, over the flippers as they shut. */
export const RAMP = { from: 14.5, high: 4.1, half: 3.2 } as const;

type Key = readonly [beat: number, x: number, z: number];
/** It is thrown from side to side like a skier: every hit is the far end of a swing, so nothing jolts whoever rides it. */
const KEYS: readonly Key[] = [
  [LAUNCH, 0, -4.5],
  [8.45, 0, 9],
  [9, SWING, 24],
  [9.5, -SWING, 36],
  [10, SWING, 48],
  [FORK.from, 2.6, 54],
  [FORK.until, 0, MEET],
  [JACKPOT, 9, 96],
  [14, -8, 121],
  [FLIP, 0, 147.6],
  [DRAIN, 0, 171],
];

/** Everything it hits: when, where, and which tower rings, if it is one. */
export const HITS: readonly { beat: number; at: THREE.Vector3; tower?: number }[] = [
  { beat: 9, at: new THREE.Vector3(SWING, BALL, 24), tower: 1 },
  { beat: 9.5, at: new THREE.Vector3(-SWING, BALL, 36), tower: 2 },
  { beat: 10, at: new THREE.Vector3(SWING, BALL, 48), tower: 3 },
  { beat: JACKPOT, at: new THREE.Vector3(9, BALL, 96) },
  { beat: 14, at: new THREE.Vector3(-8, BALL, 121) },
  { beat: FLIP, at: new THREE.Vector3(0, BALL + RAMP.high, 147.6) },
];

/** The two ways on from the fork. */
export type Branch = 'loop' | 'leap';
export const LOOP = { radius: 5.9, z: 66, aside: 2.4 } as const;
const LEAP = { high: 9.5, x: 13.5 } as const;
/** How fast it leaves the ramp upward, and how fast it is falling when the dark takes it, in metres a beat. */
const RISE = (2 * RAMP.high) / (FLIP - RAMP.from);
const SINK = 2 * RAMP.high + RISE;

const ENTERS = KEYS.findIndex(([beat]) => beat === FORK.from);
/** How fast it comes to the fork, in metres a beat: as fast as off the last bumper, since the loop is quicker still. */
const ENTRY = 24;
const slope = (i: number, c: 1 | 2) => {
  if (i === ENTERS && c === 2) return ENTRY;
  const a = KEYS[Math.max(0, i - 1)];
  const b = KEYS[Math.min(KEYS.length - 1, i + 1)];
  return (b[c] - a[c]) / (b[0] - a[0]);
};
/** From `a` to `b` while x goes from 0 to 1, leaving and arriving at the speeds given, for the whole of x. */
const eased = (x: number, a: number, b: number, leaves: number, arrives: number) => {
  const [xx, xxx] = [x * x, x * x * x];
  return (2 * xxx - 3 * xx + 1) * a + (xxx - 2 * xx + x) * leaves + (3 * xx - 2 * xxx) * b + (xxx - xx) * arrives;
};
/** Sideways it comes to rest at both ends of a swing; down the table it never slows. */
function along(beat: number, out: THREE.Vector3): THREE.Vector3 {
  let i = 0;
  while (i < KEYS.length - 2 && beat >= KEYS[i + 1][0]) i++;
  const [a, b] = [KEYS[i], KEYS[i + 1]];
  const span = b[0] - a[0];
  const x = clamp((beat - a[0]) / span, 0, 1);
  return out.set(lerp(a[1], b[1], x * x * (3 - 2 * x)), BALL, eased(x, a[2], b[2], span * slope(i, 2), span * slope(i + 1, 2)));
}

/** Round the loop: a run in, once round, and a run out. `up` points at its middle. */
function looped(beat: number, out: THREE.Vector3, up: THREE.Vector3) {
  const { radius, z, aside } = LOOP;
  const [runIn, runOut] = [10.7, 11.9];
  // Its speed has to run on through both ends, or whoever rides it is left behind there and then thrown after it.
  const round = (2 * Math.PI * radius) / (runOut - runIn);
  if (beat < runIn) {
    // Across to its own side early, before the way out comes down over it.
    const x = (beat - FORK.from) / (runIn - FORK.from);
    out.set(lerp(2.6, -aside, smoothstep(x, 0, 0.95)), BALL, eased(x, 54, z, ENTRY * (runIn - FORK.from), round * (runIn - FORK.from)));
    return;
  }
  if (beat > runOut) {
    const x = (beat - runOut) / (FORK.until - runOut);
    out.set(lerp(aside, 0, x * x * (3 - 2 * x)), BALL, eased(x, z, MEET, round * (FORK.until - runOut), slope(ENTERS + 1, 2) * (FORK.until - runOut)));
    return;
  }
  const x = (beat - runIn) / (runOut - runIn);
  const a = x * Math.PI * 2;
  out.set(lerp(-aside, aside, x), BALL + radius * (1 - Math.cos(a)), z + radius * Math.sin(a));
  up.set(0, Math.cos(a), -Math.sin(a));
}

/** The middle of the ball on any beat from the launch on, and which way is off the track there. */
export function rolled(beat: number, out: THREE.Vector3, branch: Branch = 'loop', up?: THREE.Vector3): THREE.Vector3 {
  const off = up ?? spare;
  off.set(0, 1, 0);
  if (beat >= FORK.from && beat < FORK.until) {
    if (branch === 'loop') looped(beat, out, off);
    else {
      const x = (beat - FORK.from) / (FORK.until - FORK.from);
      const over = Math.sin(Math.PI * x) ** 2;
      // Up sooner than across and down later, to be over the lid of the tower all the while it is beside it.
      const climbs = 1 - Math.abs(Math.cos(Math.PI * x)) ** 3;
      // It takes off as fast as it came, and has spent that before it gets to the tower.
      const still = (ENTRY * (FORK.until - FORK.from) - (MEET - 54)) * x * (1 - x) ** 10;
      out.set(2.6 * (1 - x * x * (3 - 2 * x)) + (LEAP.x - 1.3) * over, BALL + LEAP.high * climbs, lerp(54, MEET, x) + still);
    }
    return out;
  }
  along(beat, out);
  if (beat > FLIP) {
    const x = Math.min(1, beat - FLIP);
    out.y += RAMP.high + RISE * x - (RAMP.high + RISE) * x * x;
  } else if (beat > RAMP.from) out.y += RAMP.high * ((beat - RAMP.from) / (FLIP - RAMP.from)) ** 2;
  if (beat > DRAIN) {
    // On along the same curve: whoever rides it is steered by where it is about to be.
    out.y -= SINK * (beat - DRAIN);
    out.z += slope(KEYS.length - 1, 2) * (beat - DRAIN);
  }
  return out;
}
const spare = new THREE.Vector3();

/** How far to either side the owner may swing it: not at all where it has to hit something. */
export function room(beat: number): number {
  if (beat > FORK.from - 0.1 && beat < FORK.until) return 1.1;
  // It closes in ahead of the narrow places: whoever is leaning all the way out has to be eased back in, not snatched.
  let wide = beat < FLIP ? Math.min(3.2, RAMP.half - 1.1 + 4 * Math.max(0, RAMP.from - 0.1 - beat)) : 3.2;
  if (beat < FORK.from) wide = Math.min(wide, 1.1 + 4 * (FORK.from - 0.1 - beat));
  for (const hit of HITS) {
    const away = Math.abs(beat - hit.beat);
    // The flipper takes a rider sideways and up at once. Bring the lean in earlier and flatten it at contact.
    const reach = hit.beat === FLIP ? 6 * (Math.hypot(away, 0.09) - 0.09) : 7 * away;
    wide = Math.min(wide, 0.35 + reach);
  }
  return Math.min(wide, 0.35 + 6 * Math.max(0, beat - LAUNCH), 0.35 + 6 * Math.max(0, DRAIN - beat));
}

/** Moves somebody out of everything solid beside the run, to stand `gap` metres clear of it. `eye` is how high they look from. */
export function clear(p: THREE.Vector3, eye: number, gap: number): THREE.Vector3 {
  for (const [i, { x, z, r, h }] of TOWERS.entries()) {
    const [dx, dz] = [p.x - x, p.z - z];
    const away = Math.hypot(dx, dz);
    const least = r * 1.16 + gap;
    if (!i || away >= least || away < 1e-3) continue;
    // Its lid is no higher than this by the rim, so it lets go of whoever is rising over it a little at a time.
    const out = (least - away) * (1 - smoothstep(eye, h + 0.9, h + 2.4));
    p.x += (dx / away) * out;
    p.z += (dz / away) * out;
  }
  // Past the ends of these two there is room again, a little at a time.
  const beyond = (z: number, half: number) => 0.7 * Math.max(0, Math.abs(p.z - z) - half);
  if (p.z > MEET && p.z < SLING.z) p.x = Math.min(p.x, TARGETS.x - TARGETS.half - gap + beyond(TARGETS.z[2], 13.5));
  if (p.z > TARGETS.z[2]) p.x = Math.max(p.x, SLING.x + SLING.half + gap - beyond(SLING.z, 12));
  return p;
}

/** How brightly each tower rings, for the shaders. All of them ring for the jackpot. */
export function ringing(beat: number, out: Float32Array): Float32Array {
  out.fill(0);
  for (const { beat: when, tower } of HITS) if (tower !== undefined && beat >= when) out[tower] = Math.exp(-2.6 * (beat - when));
  if (beat >= JACKPOT) for (let i = 0; i < out.length; i++) out[i] = Math.max(out[i], Math.exp(-1.1 * (beat - JACKPOT)) * (i ? 0.8 : 1.3));
  else if (beat >= LAUNCH) out[0] = 0.6 * Math.exp(-1.6 * (beat - LAUNCH));
  return out;
}
/** How far the doors of the library have opened. */
export const opened = (beat: number) => smoothstep(beat, DOOR.opens, DOOR.opens + 0.7);
