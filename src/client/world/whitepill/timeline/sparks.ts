import * as THREE from 'three';
import { dip, frame, frameAt, LENGTH, metres, outward, T } from './rail';

/** Sparks a second off the boots, how long one lives, and how many fly off something that was touched. */
const RATE = 1500;
const LIFE = 0.8;
const TRAIL = Math.ceil(RATE * LIFE);
const BURST = 60;
const BURSTS = 14;

const { sin, cos, abs, floor, sqrt } = Math;
const any = (i: number) => abs((sin(i * 91.17 + 3.1) * 43758.5453) % 1);

export type Burst = { time: number; at: THREE.Vector3; toward: THREE.Vector3 };

/** Everything that flies, worked out from the moment it flew. */
export function buildSparks(soft: boolean) {
  const count = TRAIL + BURST * BURSTS;
  const quad = new THREE.PlaneGeometry(1, 1);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.index = quad.index;
  geometry.setAttribute('position', quad.attributes.position);
  const at = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4);
  const way = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4);
  at.setUsage(THREE.DynamicDrawUsage);
  way.setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('iAt', at);
  geometry.setAttribute('iWay', way);
  const mesh = new THREE.Mesh(
    geometry,
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: {},
      vertexShader: /* glsl */ `
attribute vec4 iAt, iWay; varying vec2 vUv; varying float vHeat;
void main() {
  // A streak as long as it travels while an eye is open.
  vec4 a = viewMatrix * vec4(iAt.xyz, 1.0), b = viewMatrix * vec4(iAt.xyz - iWay.xyz * 0.022, 1.0);
  vec2 way = a.xy / max(-a.z, 0.05) - b.xy / max(-b.z, 0.05);
  way = length(way) > 1e-5 ? normalize(way) : vec2(0.0, 1.0);
  vec4 view = position.y > 0.0 ? a : b;
  view.xy += (vec2(-way.y, way.x) * position.x * 1.6 + way * position.y) * iAt.w;
  vUv = position.xy * 2.0; vHeat = iWay.w;
  gl_Position = iAt.w <= 0.0 || max(a.z, b.z) > -0.08 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * view;
}`,
      fragmentShader:
        'varying vec2 vUv; varying float vHeat; void main() { float d = (1.0 - abs(vUv.x)) * (1.0 - pow(abs(vUv.y), 3.0)); gl_FragColor = vec4(mix(vec3(1.0, 0.20, 0.03), vec3(1.0, 0.86, 0.55), vHeat) * (0.5 + 3.6 * vHeat) * d, 1.0); }',
    }),
  );
  mesh.frustumCulled = false;
  mesh.renderOrder = 2;
  const f = frame();
  const v = new THREE.Vector3();
  const p = new THREE.Vector3();
  const G = 13;

  return {
    mesh,
    /**
     * `high` and `lean` say how the owner's boots were at any moment, and no boots on the line means no sparks. `ahead` is
     * how many metres in front the others are: theirs come streaming back past the owner.
     */
    update(time: number, high: (at: number) => number, lean: (at: number) => number, ahead: readonly number[], bursts: readonly Burst[]) {
      const newest = floor(time * RATE);
      for (let i = 0; i < TRAIL; i++) {
        // Each keeps its place in the list for as long as it lives.
        const n = newest - ((newest - i + TRAIL * 1e6) % TRAIL);
        const born = n / RATE;
        const age = time - born;
        const other = n % 3 ? ahead[n % ahead.length] : 0;
        const s = metres(born, soft) + other;
        if (age < 0 || age > LIFE || born < T.light + 0.05 || s > LENGTH - 0.5 || (!other && high(born) > 0.05) || dip(s) < -0.03) {
          at.setXYZW(i, 0, 0, 0, 0);
          continue;
        }
        frameAt(s, f);
        const l = other ? 0 : lean(born);
        const speed = (metres(born + 0.02, soft) + other - s) / 0.02;
        const side = (any(n) - 0.5) * 9 - l * 6;
        v.copy(f.ahead)
          .multiplyScalar(speed * (0.28 + 0.5 * any(n + 17)))
          .addScaledVector(f.side, side)
          .addScaledVector(f.up, 1 + 9 * any(n + 31) ** 1.6);
        p.copy(f.at)
          .addScaledVector(f.side, outward(l) * 0.15 + (any(n + 5) - 0.5) * 0.16)
          .addScaledVector(v, age);
        p.y -= 0.5 * G * age * age;
        v.y -= G * age;
        const k = age / (LIFE * (0.4 + 0.6 * any(n + 43)));
        at.setXYZW(i, p.x, p.y, p.z, k >= 1 ? 0 : 0.011 + 0.017 * any(n + 3));
        way.setXYZW(i, v.x, v.y, v.z, sqrt(Math.max(0, 1 - k)));
      }
      for (let b = 0; b < BURSTS; b++) {
        const burst = bursts[bursts.length - 1 - b];
        for (let k = 0; k < BURST; k++) {
          const i = TRAIL + b * BURST + k;
          const age = burst ? time - burst.time : -1;
          if (age < 0 || age > 1.3) {
            at.setXYZW(i, 0, 0, 0, 0);
            continue;
          }
          const n = k + floor(burst.time * 60) * BURST;
          const a = any(n) * Math.PI * 2;
          const z = any(n + 11) * 2 - 1;
          const r = sqrt(1 - z * z);
          const out = 3 + 7 * any(n + 23);
          v.set(cos(a) * r, z, sin(a) * r)
            .multiplyScalar(out)
            .addScaledVector(burst.toward, 1);
          const slow = (1 - Math.exp(-1.6 * age)) / 1.6;
          p.copy(burst.at).addScaledVector(v, slow);
          p.y -= 3.5 * age * age;
          v.multiplyScalar(Math.exp(-1.6 * age)).y -= 7 * age;
          const left = 1 - age / (0.6 + 0.7 * any(n + 7));
          at.setXYZW(i, p.x, p.y, p.z, left <= 0 ? 0 : 0.016 + 0.03 * any(n + 3));
          way.setXYZW(i, v.x, v.y, v.z, sqrt(Math.max(0, left)));
        }
      }
      at.needsUpdate = way.needsUpdate = true;
    },
  };
}
