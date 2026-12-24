import type { Ground } from '../../concert/crowd/ground';
import { HEAVE, HEAVE_GLSL, lifted, liftedMost } from '../colony/heave';
import { bend, ground, RADIUS, smooth, SURVEY_GLSL, toRiver, toWindow } from '../colony/survey';

/** Inside this the valley floor is level, so a point is already where it should be. */
const LEVEL = 48;

/** Where something `y` above the ground at x, z really stands, once the valley has risen under it. */
export function landAt(x: number, y: number, z: number): [number, number, number] {
  if (Math.abs(x) < LEVEL) return [x, y, z];
  const s = RADIUS * Math.atan(x / RADIUS);
  return bend(s, z, ground(s, z) + y);
}

/** How far the real ground at x, z lies above the shaders' ground, which leaves out the rivers and their banks. */
export function uneven(x: number, z: number): number {
  if (Math.abs(x) < LEVEL) return 0;
  const s = RADIUS * Math.atan(x / RADIUS);
  const a = Math.abs(s);
  const t = s / RADIUS;
  const roll = 4.5 * Math.sin(7 * t + z * 0.0131) + 3.2 * Math.sin(11 * t - z * 0.0212 + 1.3) + 1.6 * Math.sin(23 * t + z * 0.037);
  const plane = RADIUS - RADIUS / Math.cos(Math.min(a, 112) / RADIUS);
  return ground(s, z) - plane * (1 - smooth(48, 112, a)) - (5 + roll) * smooth(60, 150, a);
}

/** `landAt` for shaders, on land that heaves, and how far the ground leans there. `uLand` 0 is a flat stage with no colony. */
export const LAND_GLSL = /* glsl */ `
${SURVEY_GLSL}
${HEAVE_GLSL}
uniform float uLand;
vec3 onLand(vec3 p) {
  if (uLand < 0.5) return p;
  p.y += heaveAt(p.xz);
  if (abs(p.x) < ${LEVEL.toFixed(1)}) return p;
  float s = HULL * atan(p.x / HULL);
  return bendTo(s, p.z, ground(s, p.z) + p.y);
}
float leanAt(float x) {
  float s = HULL * atan(x / HULL);
  return uLand * s / HULL * smoothstep(48.0, 112.0, abs(s));
}
`;

/** The colony's valley, for the crowd. */
export const VALLEY: Ground = {
  glsl: LAND_GLSL,
  uniforms: HEAVE,
  stand: landAt,
  uneven,
  lifted,
  liftedMost,
  barred(x, z) {
    const s = RADIUS * Math.atan(x / RADIUS);
    return Math.abs(x) > LEVEL && (toRiver(s, z) < 2 || toWindow(s) < 4);
  },
  version: () => 0,
  dispose() {},
};
