import * as THREE from 'three';
import { seeded } from '../crowd/seating';

/** How many thrown pills can be in the air or still bursting at once. */
export const HANDFUL = 24;
const BITS = 220;

export type Thrown = { from: THREE.Vector3; velocity: THREE.Vector3; gravity: number; floor: number; at: number; burst: number };

const FLIGHT = /* glsl */ `
#ifndef PI
#define PI 3.14159265
#endif
uniform float uTime, uSoft;
uniform vec4 uFrom[${HANDFUL}], uVelocity[${HANDFUL}], uHow[${HANDFUL}];
const vec4 GONE = vec4(2.0, 2.0, 2.0, 1.0);
vec3 flight(int i, float t) {
  vec3 p = uFrom[i].xyz + uVelocity[i].xyz * t - vec3(0.0, 0.5 * uHow[i].x * t * t, 0.0);
  p.y = max(p.y, uHow[i].y + 0.1);
  return p;
}
`;

/** Pills the owner throws: a glowing capsule on an arc, then a small burst of paper and light. */
export function buildThrown(soft: boolean) {
  const group = new THREE.Group();
  const vectors = () => Array.from({ length: HANDFUL }, () => new THREE.Vector4(0, 0, 0, 1e9));
  const uniforms = { uTime: { value: 0 }, uSoft: { value: soft ? 1 : 0 }, uFrom: { value: vectors() }, uVelocity: { value: vectors() }, uHow: { value: vectors() } };
  const random = seeded(214);
  const spread = (shape: THREE.BufferGeometry, each: number) => {
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.index = shape.index;
    for (const [name, attribute] of Object.entries(shape.attributes)) geometry.setAttribute(name, attribute);
    const count = HANDFUL * each;
    geometry.setAttribute(
      'aSlot',
      new THREE.InstancedBufferAttribute(
        Float32Array.from({ length: count }, (_, i) => Math.floor(i / each)),
        1,
      ),
    );
    geometry.setAttribute('aDice', new THREE.InstancedBufferAttribute(Float32Array.from({ length: count * 4 }, random), 4));
    geometry.instanceCount = count;
    return geometry;
  };
  const add = (geometry: THREE.BufferGeometry, material: THREE.Material, order: number) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    mesh.renderOrder = order;
    group.add(mesh);
  };
  const shader = (vertexShader: string, fragmentShader: string, glow: boolean) =>
    new THREE.ShaderMaterial({
      uniforms,
      vertexShader: `${FLIGHT}attribute float aSlot; attribute vec4 aDice;\n${vertexShader}`,
      fragmentShader,
      side: THREE.DoubleSide,
      ...(glow ? { transparent: true, depthWrite: false, forceSinglePass: true, blending: THREE.AdditiveBlending } : {}),
    });

  const capsule = new THREE.CapsuleGeometry(0.055, 0.12, 4, 12, 1);
  add(
    spread(capsule, 1),
    shader(
      /* glsl */ `varying vec3 vNormal2;
void main() {
  int i = int(aSlot + 0.5);
  float t = uTime - uFrom[i].w;
  float a = t * 11.0 + aDice.x * 6.0;
  mat3 turn = mat3(cos(a), sin(a), 0.0, -sin(a), cos(a), 0.0, 0.0, 0.0, 1.0);
  vNormal2 = normalMatrix * (turn * normal);
  bool up = t >= 0.0 && uTime < uVelocity[i].w;
  gl_Position = up ? projectionMatrix * modelViewMatrix * vec4(flight(i, t) + turn * position, 1.0) : GONE;
}`,
      /* glsl */ `varying vec3 vNormal2;
void main() { gl_FragColor = vec4(vec3(1.0, 0.95, 0.86) * (1.3 + 1.5 * max(0.0, normalize(vNormal2).z)), 1.0); }`,
      false,
    ),
    3,
  );

  // One card a slot is its glow in flight, then the flash it ends in.
  const card = new THREE.PlaneGeometry(2, 2);
  add(
    spread(card, 1),
    shader(
      /* glsl */ `varying vec2 vAt; varying float vGlow, vRing;
void main() {
  int i = int(aSlot + 0.5);
  float t = uTime - uFrom[i].w;
  float after = uTime - uVelocity[i].w;
  bool flying = t >= 0.0 && after < 0.0;
  vec3 p = flight(i, flying ? t : uVelocity[i].w - uFrom[i].w);
  vec4 view = modelViewMatrix * vec4(p, 1.0);
  float size = flying ? 0.55 : 1.0 + 3.4 * (1.0 - exp(-8.0 * max(0.0, after)));
  view.xy += position.xy * size;
  vAt = position.xy;
  vGlow = flying ? 0.55 : exp(-6.0 * after) * mix(2.6, 0.4, uSoft);
  vRing = flying ? 0.0 : 1.0;
  gl_Position = t < 0.0 || after > 0.8 ? GONE : projectionMatrix * view;
}`,
      /* glsl */ `varying vec2 vAt; varying float vGlow, vRing;
void main() {
  float r = length(vAt);
  if (r >= 1.0) discard;
  float f = pow(1.0 - r, 3.0) + vRing * 0.5 * exp(-pow((r - 0.8) * 14.0, 2.0));
  gl_FragColor = vec4(vec3(1.0, 0.88, 0.66) * f * vGlow, 1.0);
}`,
      true,
    ),
    9,
  );

  const bit = new THREE.PlaneGeometry(2, 2);
  add(
    spread(bit, BITS),
    shader(
      /* glsl */ `varying vec3 vTone; varying vec2 vAt; varying float vSpark;
void main() {
  int i = int(aSlot + 0.5);
  float t = uTime - uVelocity[i].w;
  bool light = aDice.w < 0.45;
  float life = light ? 0.55 + 0.5 * aDice.x : 2.0 + 1.6 * aDice.x;
  vec3 from = flight(i, uVelocity[i].w - uFrom[i].w);
  float h = 2.0 * aDice.y - 1.0, a = aDice.z * 2.0 * PI;
  vec3 dir = vec3(cos(a) * sqrt(1.0 - h * h), h, sin(a) * sqrt(1.0 - h * h));
  float speed = light ? 7.0 + 5.0 * aDice.x : 3.0 + 6.0 * aDice.x;
  float K = light ? 3.0 : 2.6;
  float e = (1.0 - exp(-K * t)) / K;
  // Paper sinks as slowly as the act's gravity lets it.
  float sink = light ? 0.35 * uHow[i].x : 0.11 * uHow[i].x;
  vec3 p = from + (uVelocity[i].xyz * 0.25 + dir * speed) * e - vec3(0.0, sink * (light ? t * t : t - e), 0.0);
  float left = clamp(1.0 - t / life, 0.0, 1.0);
  vSpark = light ? 1.0 : 0.0;
  vAt = position.xy;
  vec4 view;
  if (light) {
    view = modelViewMatrix * vec4(p, 1.0);
    view.xy += position.xy * 0.045 * (0.4 + left);
    vTone = mix(vec3(1.0, 0.5, 0.16), vec3(1.0, 0.92, 0.75), left) * left * 3.2;
  } else {
    p.xz += 0.25 * vec2(sin(t * (2.0 + aDice.x) + aDice.z * 30.0), cos(t * (1.7 + aDice.y) + aDice.x * 30.0)) * min(1.0, t);
    p.y = max(p.y, uHow[i].y + 0.03);
    float s = t * (4.0 + 7.0 * aDice.x) + aDice.y * 6.0;
    vec3 u = vec3(cos(a), 0.0, sin(a)), v = cos(s) * vec3(0.0, 1.0, 0.0) + sin(s) * vec3(-sin(a), 0.0, cos(a));
    p += (u * position.x * 0.035 + v * position.y * 0.055) * smoothstep(0.0, 0.2, left);
    view = modelViewMatrix * vec4(p, 1.0);
    float shade = 0.6 + 0.5 * abs(cos(s));
    float dye = fract(aDice.z * 7.3);
    vTone = (dye < 0.45 ? vec3(1.0, 0.95, 0.86) : dye < 0.7 ? vec3(1.0, 0.62, 0.15) : dye < 0.88 ? vec3(0.9, 0.12, 0.07) : vec3(0.15, 0.5, 0.75)) * shade;
  }
  gl_Position = t < 0.0 || left <= 0.0 ? GONE : projectionMatrix * view;
}`,
      /* glsl */ `varying vec3 vTone; varying vec2 vAt; varying float vSpark;
void main() {
  if (vSpark > 0.5 && dot(vAt, vAt) > 1.0) discard;
  gl_FragColor = vec4(vTone * (vSpark > 0.5 ? 1.5 - dot(vAt, vAt) : 1.0), 1.0);
}`,
      false,
    ),
    3,
  );

  return {
    group,
    show(pills: readonly Thrown[], time: number) {
      uniforms.uTime.value = time;
      for (let i = 0; i < HANDFUL; i++) {
        const pill = pills[i];
        const { x, y, z } = pill?.from ?? { x: 0, y: 0, z: 0 };
        uniforms.uFrom.value[i].set(x, y, z, pill?.at ?? 1e9);
        if (!pill) continue;
        uniforms.uVelocity.value[i].set(pill.velocity.x, pill.velocity.y, pill.velocity.z, pill.burst);
        uniforms.uHow.value[i].set(pill.gravity, pill.floor, 0, 0);
      }
    },
    dispose() {
      for (const mesh of group.children as THREE.Mesh[]) {
        mesh.geometry.dispose();
        (mesh.material as THREE.Material).dispose();
      }
      for (const shape of [capsule, card, bit]) shape.dispose();
      group.removeFromParent();
      group.clear();
    },
  };
}
