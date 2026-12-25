import * as THREE from 'three';
import { EYE_HEIGHT } from '../../../player';
import { footprint, type Footprint, type Owner } from '../../concert/owner';
import { ramp } from '../score';
import { beatOf } from './way';

/** The last star of the night comes all the way down to whoever is lying in the grass, and the next place opens out of it. */
export const STAR = {
  falls: beatOf(27),
  /** From here a hand can close on it, and a click made sooner has not been forgotten. */
  near: beatOf(28.7),
  floats: beatOf(29.2),
  /** It drifts into the hand of whoever has not reached for it. */
  comes: beatOf(30.1),
  /** And it is off again as soon as there is nothing left of the lawn. */
  leaves: beatOf(32.5),
} as const;
/** Between the giant's globe and the towers, in the bright part of the sky. */
const SKY = new THREE.Vector3(40, 96, -190);
const LAGS = 0.14;
const CLOSES = 0.16;

const print = footprint();
const palm = new THREE.Vector3();
const { clamp } = THREE.MathUtils;
/** Where they were then, or where they are, in a place that is no longer watching them or not yet. That one still has the footprint of its rehearsal. */
function stood({ trail, at, yaw, pitch, size }: Owner, time: number): Footprint {
  if (time > (trail.steps.at(-1)?.time ?? -1) + 1e-3 || !trail.when(time, print)) Object.assign(print, { yaw, pitch, size }).at.copy(at);
  return print;
}
/** So far in front of somebody's eyes, a little to their right and a little down. */
function before({ at, yaw, pitch, size }: Footprint, far: number, right: number, down: number, tilt: number, out: THREE.Vector3): THREE.Vector3 {
  const up = clamp(pitch * tilt, -0.7, 0.8);
  const [s, c, level] = [Math.sin(yaw), Math.cos(yaw), Math.cos(up)];
  return out
    .set(-s * level * far + c * right, Math.sin(up) * far - down, -c * level * far - s * right)
    .multiplyScalar(size)
    .add(at)
    .setY(out.y + EYE_HEIGHT * size);
}
/** Just over their right hand, held up in front of them. */
export const inHand = (owner: Owner, time: number, out: THREE.Vector3) => before(stood(owner, time), 0.56, 0.14, 0.13, 1, out);
export const caught = ({ deeds }: Owner) => deeds.last('caught');

/** The star over the lawn. */
export function starAt(time: number, owner: Owner, out: THREE.Vector3): THREE.Vector3 {
  const fell = clamp((time - STAR.falls) / (STAR.floats - STAR.falls), 0, 1);
  const down = 1 - (1 - fell) ** 2.6;
  // It hangs in front of them wherever they look, and takes a moment to follow.
  before(stood(owner, time - LAGS), 1.45, 0.1, 0.02 - 0.05 * Math.sin(time * 2.7), 0.7, palm);
  out.lerpVectors(SKY, palm, down);
  out.x += 5 * (1 - down) * Math.sin(fell * 8);
  const deed = caught(owner);
  if (deed && time > deed.time) out.lerp(inHand(owner, time, palm), ramp(time, deed.time, deed.time + CLOSES));
  return out;
}

const SPARKS = 72;
const RATE = 90;
const some = (n: number) => {
  const x = Math.sin(n * 12.9898) * 43758.5453;
  return x - Math.floor(x);
};

/** Its white heart, the light round it, and the sparks it leaves behind. */
export function buildStar() {
  const uniforms = { clock: { value: 0 }, shine: { value: 0 }, size: { value: 1 }, tall: { value: 1000 } };
  const heart = new THREE.Mesh(
    new THREE.PlaneGeometry(2, 2),
    new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: 'varying vec2 vAt; uniform float size; void main() { vAt = position.xy; vec4 p = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0); p.xy += position.xy * size; gl_Position = projectionMatrix * p; }',
      fragmentShader: /* glsl */ `
varying vec2 vAt;
uniform float clock, shine;
void main() {
  float r = length(vAt), a = atan(vAt.y, vAt.x);
  // It twinkles: long rays that come and go, and turn a little.
  float rays = pow(abs(cos(a * 2.0 + 0.4 * sin(clock * 0.9))), 60.0) * (0.75 + 0.25 * sin(clock * 11.0)) + 0.45 * pow(abs(cos(a * 3.0 - clock * 0.7)), 90.0) * (0.6 + 0.4 * sin(clock * 17.0 + 1.0));
  vec3 c = vec3(1.0, 0.95, 0.86) * exp(-r * r * 900.0) * 14.0;
  c += vec3(1.0, 0.72, 0.36) * exp(-r * r * 90.0) * 1.2;
  c += vec3(1.0, 0.46, 0.14) * exp(-r * r * 11.0) * 0.24;
  c += vec3(1.0, 0.74, 0.42) * rays * exp(-r * 6.5) * 1.5 * smoothstep(0.0, 0.06, r);
  gl_FragColor = vec4(c * shine * smoothstep(1.0, 0.6, r), 1.0);
}`,
    }),
  );
  const place = new THREE.BufferAttribute(new Float32Array(SPARKS * 4), 4).setUsage(THREE.DynamicDrawUsage);
  const trail = new THREE.BufferGeometry();
  trail.setAttribute('position', new THREE.BufferAttribute(new Float32Array(SPARKS * 3), 3));
  trail.setAttribute('place', place);
  const sparks = new THREE.Points(
    trail,
    new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
attribute vec4 place;
uniform float tall, shine;
varying vec3 vC;
void main() {
  vec4 p = viewMatrix * vec4(place.xyz, 1.0);
  float left = place.w;
  float wide = (0.006 + 0.0045 * -p.z) * (0.35 + 0.65 * left);
  gl_Position = left <= 0.0 || p.z > -0.12 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * p;
  gl_PointSize = clamp(projectionMatrix[1][1] * tall * wide / -p.z, 2.0, 0.03 * tall);
  vC = mix(vec3(1.0, 0.36, 0.08), vec3(1.0, 0.86, 0.6), left) * left * left * 2.6 * shine;
}`,
      fragmentShader: 'varying vec3 vC; void main() { float d = length(gl_PointCoord * 2.0 - 1.0); gl_FragColor = vec4(vC * (exp(-d * d * 9.0) * 1.5 + exp(-d * d * 2.5) * 0.3) * smoothstep(1.0, 0.7, d), 1.0); }',
    }),
  );
  heart.frustumCulled = sparks.frustumCulled = false;
  heart.renderOrder = 13;
  sparks.renderOrder = 12;
  const group = new THREE.Group();
  group.add(heart, sparks);
  const spot = new THREE.Vector3();

  return {
    group,
    at: heart.position,
    /** `path` is where it is at any time from `from` to `until`. Sparks go on falling for a moment after that. */
    update({ time, from, until, path, shine, size, tall, ground = 0 }: { time: number; from: number; until: number; path(time: number, out: THREE.Vector3): THREE.Vector3; shine: number; size: number; tall: number; ground?: number }) {
      group.visible = time >= from && time < until + 1;
      if (!group.visible) return;
      path(Math.min(time, until), heart.position);
      heart.visible = time < until;
      uniforms.clock.value = time;
      uniforms.shine.value = shine;
      uniforms.size.value = size;
      uniforms.tall.value = tall;
      const newest = Math.floor(Math.min(time, until) * RATE);
      for (let i = 0; i < SPARKS; i++) {
        const n = newest - i;
        const born = n / RATE;
        const age = time - born;
        const lives = 0.35 + 0.45 * some(n);
        if (born < from || age > lives) {
          place.setW(i, 0);
          continue;
        }
        path(born, spot);
        const wild = 0.45 * age;
        spot.x += (some(n + 0.3) - 0.5) * wild;
        spot.z += (some(n + 0.6) - 0.5) * wild;
        spot.y = Math.max(ground + 0.02, spot.y + (some(n + 0.8) - 0.3) * wild - 1.4 * age * age);
        place.setXYZW(i, spot.x, spot.y, spot.z, 1 - age / lives);
      }
      place.needsUpdate = true;
    },
  };
}
