import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { ROOM_GLSL } from './towers';

export type Last = {
  /** One window, sash and sill and the room behind it, a metre tall at scale 1, middle at the origin, facing +z. */
  window: THREE.Group;
  /** The light that gets away when it is put out. */
  spark: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  update(on: number, beat: number, spark: { size: number; glow: number }): void;
};

export function buildLast(uniforms: Record<string, THREE.IUniform>): Last {
  const lit = { value: 1 };
  const bar = (w: number, h: number, d: number, x: number, y: number, z: number) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
  const wood = mergeGeometries([
    bar(0.1, 1.12, 0.2, -0.52, 0, 0),
    bar(0.1, 1.12, 0.2, 0.52, 0, 0),
    bar(1.14, 0.1, 0.2, 0, 0.52, 0),
    bar(1.3, 0.09, 0.34, 0, -0.55, 0.05),
    bar(1.22, 0.06, 0.26, 0, 0.6, 0.02),
    bar(0.96, 0.05, 0.07, 0, 0.06, 0.02),
    bar(1.02, 1.06, 0.72, 0, 0, -0.46),
  ]);
  const frame = new THREE.Mesh(
    wood,
    new THREE.ShaderMaterial({
      uniforms: { ...uniforms, uOn: lit },
      vertexShader: /* glsl */ `varying vec3 vN, vP; varying vec3 vW; void main() { vN = normal; vP = position; vW = normalize(mat3(modelMatrix) * normal); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */ `varying vec3 vN, vP, vW; uniform vec3 uAir, uHigh; uniform float uOn, uStars;
void main() {
  vec3 base = vP.z < -0.105 ? vec3(0.34, 0.33, 0.38) : vec3(0.86, 0.88, 0.92);
  float spill = uOn * (vP.z < -0.105 ? 0.05 : 0.18 + 0.7 * smoothstep(0.52, 0.42, max(abs(vP.x), abs(vP.y))) * (1.0 - abs(vN.z)));
  gl_FragColor = vec4(base * (uHigh * (1.4 + vW.y) + uAir * 0.6 + vec3(0.07, 0.1, 0.16) * uStars + vec3(1.0, 0.74, 0.4) * spill), 1.0);
}`,
    }),
  );
  const glass = new THREE.Mesh(
    new THREE.PlaneGeometry(0.96, 0.96),
    new THREE.ShaderMaterial({
      uniforms: { ...uniforms, uOn: lit, uEye: { value: new THREE.Vector3() } },
      vertexShader: /* glsl */ `varying vec2 vUv; varying vec3 vRay; void main() { vUv = uv; vec3 eye = (inverse(modelViewMatrix) * vec4(0.0, 0.0, 0.0, 1.0)).xyz; vRay = position - eye; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */ `varying vec2 vUv; varying vec3 vRay; uniform float uOn, uBeat; uniform vec3 uHigh;
${ROOM_GLSL}
void main() {
  vec3 ray = normalize(vRay); ray.z = -ray.z;
  float px = fwidth(vUv.y) * 3.4;
  vec3 c = room(vec3(vUv * 3.4, 0.0), ray, vec2(3.4), vec4(0.6, 0.3, 0.1, 0.1), vec4(0.5, 0.1, 0.35, 0.3), uBeat, px * 1.3);
  gl_FragColor = vec4(c * 2.1 * uOn + uHigh * 0.7, 1.0);
}`,
    }),
  );
  glass.position.z = -0.03;
  const group = new THREE.Group();
  group.add(frame, glass);
  const spark = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.ShaderMaterial({
      uniforms: { uSize: { value: 1 }, uGlow: { value: 0 } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `varying vec2 vQ; uniform float uSize; void main() { vQ = position.xy * 2.0; vec4 v = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0); v.xy += position.xy * uSize * -v.z; gl_Position = projectionMatrix * v; }`,
      fragmentShader: /* glsl */ `varying vec2 vQ; uniform float uGlow; void main() {
  float d = length(vQ);
  float rays = exp(-abs(vQ.x) * 60.0) * exp(-abs(vQ.y) * 5.0) + exp(-abs(vQ.y) * 60.0) * exp(-abs(vQ.x) * 5.0);
  vec3 c = vec3(1.0, 0.8, 0.5) * (exp(-d * d * 22.0) * 0.5 + rays * 0.7) + vec3(1.0, 0.96, 0.88) * exp(-d * d * 700.0) * 7.0;
  gl_FragColor = vec4(c * uGlow * smoothstep(1.0, 0.6, d), 1.0);
}`,
    }),
  );
  spark.frustumCulled = false;
  spark.renderOrder = 8;
  return {
    window: group,
    spark,
    update(on, _beat, { size, glow }) {
      lit.value = on;
      spark.material.uniforms.uSize.value = size;
      spark.material.uniforms.uGlow.value = glow;
      spark.visible = glow > 0;
    },
  };
}
