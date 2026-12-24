import * as THREE from 'three';
import { seeded } from '../../whitepill/stage/kit';

export type Puff = {
  at: THREE.Vector3;
  /** Seconds since. */
  age: number;
  /** Metres it spreads to. */
  size: number;
  /** Which of the clouds this is, so that two side by side are not the same one. */
  seed: number;
  /** Half the width of whatever came down, for a long cloud. It lies along x unless turned. */
  long?: number;
  /** How pale it is: 0 is earth, 1 is chalk. */
  pale?: number;
  turn?: number;
};
const SLOTS = 22;
const EACH = 11;
const LASTS = 1.9;

/** Dust knocked out of dry ground: it goes outwards along it, rolls up and hangs. The newest few clouds are drawn. */
export function buildDust(mist: { color: THREE.Color; thick: number }) {
  const random = seeded(63);
  const quad = new THREE.PlaneGeometry(2, 2);
  quad.setAttribute('dice', new THREE.InstancedBufferAttribute(new Float32Array(SLOTS * EACH * 4).map(random), 4));
  const uniforms = {
    /** Where and how old; size, half its length, which way that lies, seed. */
    at: { value: Array.from({ length: SLOTS }, () => new THREE.Vector4(0, 0, 0, -1)) },
    kind: { value: Array.from({ length: SLOTS }, () => new THREE.Vector4()) },
    pales: { value: new Float32Array(SLOTS) },
    mist: { value: mist.color },
    thick: { value: mist.thick },
    light: { value: new THREE.Color() },
  };
  const mesh = new THREE.InstancedMesh(
    quad,
    new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
attribute vec4 dice;
uniform vec4 at[${SLOTS}], kind[${SLOTS}];
uniform float pales[${SLOTS}];
varying vec2 vUv, vSeed;
varying float vShow, vFar, vPale;
void main() {
  int s = gl_InstanceID / ${EACH};
  float age = at[s].w, size = kind[s].x;
  gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
  if (age < 0.0 || age > ${LASTS.toFixed(1)}) return;
  vec4 d = fract(dice + kind[s].w * vec4(0.37, 0.61, 0.83, 0.29));
  float a = d.x * 6.2832, blown = 1.0 - exp(-3.6 * age), roll = d.z * 6.28 + (d.w - 0.5) * age * 1.6;
  vec3 c = at[s].xyz + vec3(cos(kind[s].z), 0.0, -sin(kind[s].z)) * (d.y * 2.0 - 1.0) * kind[s].y;
  // Out along the ground first, then up.
  c += vec3(cos(a), 0.0, sin(a)) * size * (0.25 + 0.75 * d.w) * blown;
  float big = size * (0.24 + 0.34 * blown + 0.07 * age) * (0.6 + 0.6 * d.y);
  c.y += big * 0.45 + size * 0.22 * d.z * (1.0 - exp(-1.8 * age));
  vec4 v = viewMatrix * vec4(c, 1.0);
  vFar = length(v.xyz);
  v.xy += mat2(cos(roll), sin(roll), -sin(roll), cos(roll)) * position.xy * big;
  vUv = position.xy;
  vSeed = d.xz * 7.0;
  vPale = pales[s];
  // Never across somebody's eyes.
  vShow = smoothstep(0.0, 0.07, age) * (1.0 - smoothstep(0.35, ${LASTS.toFixed(1)}, age)) * smoothstep(big * 0.7, big * 1.7, vFar);
  gl_Position = projectionMatrix * v;
}`,
      fragmentShader: /* glsl */ `
varying vec2 vUv, vSeed;
varying float vShow, vFar, vPale;
uniform vec3 mist, light;
uniform float thick;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
void main() {
  float r = length(vUv);
  if (r > 1.0) discard;
  float lump = noise(vUv * 2.3 + vSeed) * 0.65 + noise(vUv * 5.1 - vSeed) * 0.35;
  float body = smoothstep(1.0, 0.25, r + (lump - 0.5) * 0.9) * smoothstep(1.0, 0.7, r);
  vec3 c = mix(mix(vec3(0.17, 0.115, 0.08), vec3(0.62, 0.70, 0.82), vPale), mix(vec3(0.62, 0.48, 0.36), vec3(1.0), vPale), clamp(lump * 0.8 + vUv.y * 0.3 + 0.1, 0.0, 1.0)) * light;
  gl_FragColor = vec4(mix(mist, c, exp(-thick * vFar)), body * vShow * mix(0.62, 0.4, vPale));
}`,
    }),
    SLOTS * EACH,
  );
  mesh.frustumCulled = false;
  mesh.renderOrder = 7;
  return {
    mesh,
    /** `light` is what falls on it, and `misty` how much of the mist is still about. */
    update(puffs: readonly Puff[], light: THREE.Color, misty: number) {
      uniforms.thick.value = mist.thick * misty;
      const now = puffs.filter(({ age }) => age >= 0 && age < LASTS).slice(-SLOTS);
      mesh.visible = now.length > 0;
      mesh.count = now.length * EACH;
      uniforms.light.value.copy(light);
      now.forEach(({ at, age, size, seed, long = 0, turn = 0, pale = 0 }, i) => {
        uniforms.pales.value[i] = pale;
        uniforms.at.value[i].set(at.x, at.y, at.z, age);
        uniforms.kind.value[i].set(size, long, turn, seed);
      });
    },
    dispose() {
      quad.dispose();
      mesh.material.dispose();
      mesh.dispose();
    },
  };
}
