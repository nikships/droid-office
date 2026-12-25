import * as THREE from 'three';
import { mix } from '../stage/kit';

/** The line from the owner to the headliner, which everything loose keeps out of. */
export type Sight = {
  /** About where their eyes are, and from there to the middle of it. */
  eye: THREE.Vector3;
  ahead: THREE.Vector3;
  /** Its feet and its head from their eyes, on a screen as far off as the middle of it is. */
  low: THREE.Vector3;
  high: THREE.Vector3;
  /** Level, and to the right of it. */
  right: THREE.Vector3;
};
/** The line as it was for them a while ago. What takes its time over keeping out of it goes by a few of these, by how much each counts now and how fast that changes. */
export type Moment = { time: number; weight: number; change: number; sight: Sight; going: THREE.Vector3 };
/** `held` is the moment they came down on whatever they are on now, which has stopped making way since. */
export type Moments = { past: Moment[]; held: Moment };
export const newSight = (): Sight => ({ eye: new THREE.Vector3(), ahead: new THREE.Vector3(0, 0, -1), low: new THREE.Vector3(), high: new THREE.Vector3(), right: new THREE.Vector3(1, 0, 0) });
export const newMoment = (): Moment => ({ time: 0, weight: 0, change: 0, sight: newSight(), going: new THREE.Vector3() });

export const sightUniforms = () => ({ uSightEye: { value: new THREE.Vector3() }, uSightAhead: { value: new THREE.Vector3(0, 0, -1) }, uSightLow: { value: new THREE.Vector3() }, uSightHigh: { value: new THREE.Vector3(0, 1, 0) } });
export function setSight(uniforms: ReturnType<typeof sightUniforms>, { eye, ahead, low, high }: Sight) {
  uniforms.uSightEye.value.copy(eye);
  uniforms.uSightAhead.value.copy(ahead);
  uniforms.uSightLow.value.copy(low);
  uniforms.uSightHigh.value.copy(high);
}
/** Moves something `wide` metres across out from between them, away from the middle of the headliner. */
export const SIGHT_GLSL = /* glsl */ `
uniform vec3 uSightEye, uSightAhead, uSightLow, uSightHigh;
/** At least about \`room\`, and unchanged far beyond it. */
float beyond(float far, float room) { return pow(far * far * far + room * room * room, 1.0 / 3.0); }
vec3 outOfSight(vec3 at, float wide) {
  vec3 past = at - uSightEye;
  float s = dot(past, uSightAhead) / dot(uSightAhead, uSightAhead);
  if (s < 0.02) return at;
  vec3 body = uSightHigh - uSightLow;
  vec3 aside = past - uSightLow * s - body * s * clamp(dot(past / s - uSightLow, body) / dot(body, body), 0.0, 1.0);
  float gap = max(length(aside), 0.01);
  return at + aside / gap * (beyond(gap, 27.0 * s + wide) - gap) * smoothstep(0.02, 0.1, s) * (1.0 - smoothstep(0.92, 1.12, s));
}`;

const EYES = 1.6;
export function sightOf(them: THREE.Vector3, feet: THREE.Vector3, head: THREE.Vector3, out: Sight): Sight {
  const { eye, ahead, low, high, right } = out;
  eye.copy(them).setY(them.y + EYES);
  ahead.addVectors(feet, head).multiplyScalar(0.5).sub(eye);
  const far = ahead.lengthSq();
  for (const [end, seen] of [
    [feet, low],
    [head, high],
  ] as const) {
    seen.subVectors(end, eye);
    seen.divideScalar(Math.max(0.3, seen.dot(ahead) / far));
  }
  if (Math.hypot(ahead.x, ahead.z) > 1) right.set(-ahead.z, 0, ahead.x).normalize();
  return out;
}

/** Metres on either side of the line from its feet to its head that are kept in view. */
const HALF = 31;
const off = new THREE.Vector3();
/** Slides something `wide` metres round to its own side of the line, as much as it needs to be clear of it. `side` is 1 for what belongs on the right. */
export function slideAside(at: THREE.Vector3, wide: number, side: number, { eye, ahead, low, high, right }: Sight, much: number) {
  off.subVectors(at, eye);
  const along = off.dot(ahead) / ahead.lengthSq();
  if (along <= -0.12 || along >= 1.3) return;
  const now = side * (off.dot(right) - along * ahead.dot(right));
  // Lying down it takes more room to one side than to the other.
  const reach = Math.max(0, side * low.dot(right), side * high.dot(right));
  const need = (HALF + reach) * Math.max(0, along) + wide + 2;
  // Whatever is well clear of it stays where it is, and nothing changes sides.
  const soft = 9;
  const then = need + soft * Math.log1p(Math.exp((now - need) / soft));
  const k = THREE.MathUtils.smoothstep(along, -0.12, 0.02) * (1 - THREE.MathUtils.smoothstep(along, 1.05, 1.3));
  at.addScaledVector(right, side * mix(0, then - now, k * much));
}
