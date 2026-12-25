import * as THREE from 'three';
import { seeded } from '../stage/kit';
import type { Quarry } from './materials';

/** The ring of dust something heavy throws up when it lands, in units of its own footprint. `big` is how large its clouds are, and how far they are blown. */
export function dust(quarry: Pick<Quarry, 'keep' | 'sky'>, width: number, depth: number, count = 54, seed = 3, big = 1, tint = '#e2b98c') {
  const random = seeded(seed);
  const geometry = new THREE.PlaneGeometry(1, 1);
  const from = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    const angle = ((i + random() * 0.8) / count) * Math.PI * 2;
    from.set([Math.cos(angle), Math.sin(angle), random(), random()], i * 4);
  }
  geometry.setAttribute('aFrom', new THREE.InstancedBufferAttribute(from, 4));
  const uniforms = { uAge: { value: -1 }, uFoot: { value: new THREE.Vector2(width / 2, depth / 2) }, uTint: { value: new THREE.Color(tint) }, uBig: { value: big } };
  const material = quarry.keep(
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms,
      vertexShader: /* glsl */ `
        attribute vec4 aFrom; uniform float uAge, uBig; uniform vec2 uFoot;
        varying vec2 vAt; varying float vThin, vKey;
        void main() {
          float t = max(uAge, 0.0) * (0.7 + 0.6 * aFrom.z);
          float blown = 1.0 - exp(-2.6 * t);
          vec3 p = vec3(aFrom.x * uFoot.x, 0.35 * uBig, aFrom.y * uFoot.y) + vec3(aFrom.x, 0.0, aFrom.y) * blown * (3.0 + 5.0 * aFrom.w) * uBig;
          p.y += blown * (0.5 + 1.9 * aFrom.z) * uBig;
          float size = (1.6 + 2.2 * aFrom.w) * (0.35 + 1.5 * blown) * uBig;
          vec4 view = modelViewMatrix * vec4(p, 1.0);
          view.xy += position.xy * size;
          gl_Position = projectionMatrix * view;
          vAt = position.xy * 2.0; vKey = aFrom.z * 20.0;
          vThin = smoothstep(0.0, 0.06, uAge) * exp(-2.1 * t) * 0.5;
        }`,
      fragmentShader: /* glsl */ `
        varying vec2 vAt; varying float vThin, vKey; uniform vec3 uTint;
        void main() {
          float r = length(vAt) + 0.16 * sin(atan(vAt.y, vAt.x) * 3.0 + vKey) + 0.08 * sin(atan(vAt.y, vAt.x) * 7.0 - vKey);
          float a = smoothstep(1.0, 0.1, r) * vThin;
          if (a < 0.004) discard;
          gl_FragColor = vec4(uTint * (0.72 + 0.35 * vAt.y), a);
        }`,
    }),
  );
  const mesh = new THREE.InstancedMesh(geometry, material, count);
  const still = new THREE.Matrix4();
  for (let i = 0; i < count; i++) mesh.setMatrixAt(i, still);
  mesh.frustumCulled = false;
  mesh.renderOrder = 5;
  return {
    mesh,
    /** `age` is seconds since it landed. */
    set(age: number) {
      uniforms.uAge.value = age;
      mesh.visible = age > 0 && age < 3;
    },
  };
}
