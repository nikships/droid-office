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
type Wave = readonly [metres: number, turns: number, phase: number];
export type River = { at(z: number): number; middle: number; half: number; waves: readonly Wave[] };
const river = (middle: number, half: number, ...waves: Wave[]): River => ({ middle, half, waves, at: (z) => waves.reduce((s, [metres, turns, phase]) => s + metres * Math.sin(TURN * turns * z + phase), middle) });
export const RIVERS: readonly River[] = [river(138, 9, [34, 2, 0.6], [13, 5, 0]), river(-196, 6.5, [42, 3, 2.1], [12, 7, 0]), river(640, 15, [70, 2, 1], [20, 6, 0]), river(-600, 11, [60, 3, 4], [24, 5, 0])];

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
/** Height of the land under a point in the world, for whoever walks on it. Good as far up the sides as anyone can climb. */
export function heightAt(x: number, z: number): number {
  let h = 0;
  let t = 0;
  for (let i = 0; i < 9; i++) {
    t = Math.asin(Math.max(-0.98, Math.min(0.98, x / (RADIUS - h))));
    h = ground(t * RADIUS, z);
  }
  return RADIUS - Math.cos(t) * (RADIUS - h);
}
export const upright = (s: number) => (s / RADIUS) * smooth(48, 112, Math.abs(s));

export const SURVEY_GLSL = /* glsl */ `
#define HULL ${RADIUS.toFixed(1)}
vec2 mapUv(float s, float z) { return vec2(s / ${AROUND.toFixed(5)} + 0.5, z / ${PERIOD.toFixed(1)} + 0.5); }
// Leaves out the rivers and their banks. The crowd stands on this and adds those itself.
float ground(float s, float z) {
  float a = abs(s);
  float level = 1.0 - smoothstep(48.0, 112.0, a);
  float plane = HULL - HULL / cos(min(a, 112.0) / HULL);
  float t = s / HULL;
  float roll = 4.5 * sin(7.0 * t + z * 0.0131) + 3.2 * sin(11.0 * t - z * 0.0212 + 1.3) + 1.6 * sin(23.0 * t + z * 0.037);
  return plane * level + (5.0 + roll) * smoothstep(60.0, 150.0, a);
}
float toRiver(float s, float z) {
  float d = 1e4;
${RIVERS.map(({ middle, half, waves }) => `  d = min(d, abs(s - (${middle.toFixed(1)}${waves.map(([metres, turns, phase]) => ` + ${metres.toFixed(1)} * sin(z * ${(TURN * turns).toFixed(8)} + ${phase.toFixed(2)})`).join('')})) - ${half.toFixed(1)});`).join('\n')}
  return d;
}
// The land exactly as it is built.
float landHeight(float s, float z) {
  float a = abs(s);
  float level = 1.0 - smoothstep(48.0, 112.0, a);
  float t = s / HULL;
  float roll = 4.5 * sin(7.0 * t + z * 0.0131) + 3.2 * sin(11.0 * t - z * 0.0212 + 1.3) + 1.6 * sin(23.0 * t + z * 0.037);
  float water = toRiver(s, z);
  float window = abs(a - ${WINDOW.at.toFixed(1)}) - ${WINDOW.half.toFixed(1)};
  float hills = (5.0 + roll) * smoothstep(60.0, 150.0, a) * smoothstep(2.0, 46.0, water) * smoothstep(0.0, 40.0, window);
  return (HULL - HULL / cos(min(a, 112.0) / HULL)) * level + hills - 1.6 * (1.0 - smoothstep(-3.0, 4.0, water)) * (1.0 - level);
}
vec3 bendTo(float s, float z, float h) { float t = s / HULL; return vec3(sin(t) * (HULL - h), HULL - cos(t) * (HULL - h), z); }
`;
