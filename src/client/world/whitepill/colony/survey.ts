/** The lie of the land, in metres round the hull (`s`) and along its axis (`z`). Shaders repeat `SURVEY_GLSL`, so keep both in step. */
export const RADIUS = 260;
export const AROUND = 2 * Math.PI * RADIUS;
/** The painted map repeats every PERIOD metres along the axis; the hull is two periods long. */
export const PERIOD = 1700;
export const HALF_LENGTH = 1700;
/** The two window strips, as the distance round the hull of their middle and half their width. */
export const WINDOW = { at: 352, half: 58 } as const;

export type Random = () => number;
export function seeded(seed: number): Random {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const smooth = (a: number, b: number, x: number) => {
  const k = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return k * k * (3 - 2 * k);
};

const TURN = (2 * Math.PI) / PERIOD;
export type River = { at(z: number): number; half: number };
export const RIVERS: readonly River[] = [
  { at: (z) => 138 + 34 * Math.sin(TURN * 2 * z + 0.6) + 13 * Math.sin(TURN * 5 * z), half: 9 },
  { at: (z) => -196 + 42 * Math.sin(TURN * 3 * z + 2.1) + 12 * Math.sin(TURN * 7 * z), half: 6.5 },
  { at: (z) => 640 + 70 * Math.sin(TURN * 2 * z + 1) + 20 * Math.sin(TURN * 6 * z), half: 15 },
  { at: (z) => -600 + 60 * Math.sin(TURN * 3 * z + 4) + 24 * Math.sin(TURN * 5 * z), half: 11 },
];

/** Metres from the nearest river's middle, less its half width. Negative is in the water. */
export const toRiver = (s: number, z: number) => Math.min(...RIVERS.map((r) => Math.abs(s - r.at(z)) - r.half));
export const toWindow = (s: number) => Math.abs(Math.abs(s) - WINDOW.at) - WINDOW.half;

/** Height above the hull. The valley floor within 48 m of the path is a true plane at y = 0. */
export function ground(s: number, z: number): number {
  const a = Math.abs(s);
  const flat = 1 - smooth(48, 112, a);
  const plane = RADIUS - RADIUS / Math.cos(Math.min(a, 112) / RADIUS);
  const t = s / RADIUS;
  const roll = 4.5 * Math.sin(7 * t + z * 0.0131) + 3.2 * Math.sin(11 * t - z * 0.0212 + 1.3) + 1.6 * Math.sin(23 * t + z * 0.037);
  const water = toRiver(s, z);
  const hills = (5 + roll) * smooth(60, 150, a) * smooth(2, 46, water) * smooth(0, 40, toWindow(s));
  return plane * flat + hills - 1.6 * (1 - smooth(-3, 4, water)) * (1 - flat);
}

/** World position of a point `h` metres above the hull. */
export function bend(s: number, z: number, h: number): [number, number, number] {
  const t = s / RADIUS;
  return [Math.sin(t) * (RADIUS - h), RADIUS - Math.cos(t) * (RADIUS - h), z];
}
export const upright = (s: number) => (s / RADIUS) * smooth(48, 112, Math.abs(s));

export const SURVEY_GLSL = /* glsl */ `
#define HULL ${RADIUS.toFixed(1)}
vec2 mapUv(float s, float z) { return vec2(s / ${AROUND.toFixed(5)} + 0.5, z / ${PERIOD.toFixed(1)} + 0.5); }
// Only blades near the valley floor use this, so it leaves out the rivers' banks.
float ground(float s, float z) {
  float a = abs(s);
  float level = 1.0 - smoothstep(48.0, 112.0, a);
  float plane = HULL - HULL / cos(min(a, 112.0) / HULL);
  float t = s / HULL;
  float roll = 4.5 * sin(7.0 * t + z * 0.0131) + 3.2 * sin(11.0 * t - z * 0.0212 + 1.3) + 1.6 * sin(23.0 * t + z * 0.037);
  return plane * level + (5.0 + roll) * smoothstep(60.0, 150.0, a);
}
vec3 bendTo(float s, float z, float h) { float t = s / HULL; return vec3(sin(t) * (HULL - h), HULL - cos(t) * (HULL - h), z); }
`;
