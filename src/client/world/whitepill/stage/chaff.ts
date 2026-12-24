import * as THREE from 'three';
import { LAND_GLSL } from '../crowd/land';
import { HEAVE, MAX_RINGS } from '../colony/heave';
import { seeded } from './kit';

/** Metres each way round the owner that there is any, and how many. */
const BOX = 96;
const FLECKS = 7000;

/**
 * Straw and dust that every big ring of a `heave` throws off its crest, so that it is seen over the heads of a crowd
 * long before it arrives. The flecks lie in a square that goes wherever the owner does.
 */
export function buildChaff(speed: number, tallest: number, soft: boolean) {
  const uniforms = { ...HEAVE, uLand: { value: 1 }, uAround: { value: new THREE.Vector3() }, uDay: { value: 1 }, uClear: { value: 0 } };
  const shape = new THREE.PlaneGeometry(1, 1);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.index = shape.index;
  geometry.setAttribute('position', shape.attributes.position);
  const random = seeded(39);
  geometry.setAttribute('aDice', new THREE.InstancedBufferAttribute(Float32Array.from({ length: FLECKS * 4 }, random), 4));
  geometry.instanceCount = soft ? FLECKS / 5 : FLECKS;
  const material = new THREE.ShaderMaterial({
    uniforms,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `${LAND_GLSL}
uniform vec3 uAround;
uniform float uDay, uClear;
attribute vec4 aDice;
varying vec3 vTone;
void main() {
  vec2 cell = aDice.xy * ${BOX.toFixed(1)};
  vec2 p = cell + floor((uAround.xz - cell) / ${BOX.toFixed(1)} + 0.5) * ${BOX.toFixed(1)};
  float d = distance(p, heaveFrom.xy);
  float age = 1e3, high = 0.0;
  for (int i = 0; i < ${MAX_RINGS}; i++) {
    float t = (heaveRings[i].x - d) / ${speed.toFixed(1)} + 0.06;
    if (heaveRings[i].y > ${(tallest * 0.55).toFixed(2)} && t > 0.0 && t < age) { age = t; high = heaveRings[i].y / ${tallest.toFixed(2)}; }
  }
  float dust = step(0.82, aDice.w);
  float up = (3.2 + 5.4 * aDice.z * aDice.z) * high * (1.0 - 0.35 * dust);
  // Straw is all drag: it leaves fast, stops, and sinks.
  float e = (1.0 - exp(-2.6 * age)) / 2.6;
  float y = up * e * 1.5 - 1.5 * (age - e);
  float a = aDice.w * 41.0;
  vec2 out1 = (p - heaveFrom.xy) / max(d, 0.1);
  p += (out1 * 3.4 + 1.8 * vec2(cos(a), sin(a))) * e;
  bool gone = age > 1.9 || y < 0.0 || d < uClear;
  float turn = age * (6.0 + 9.0 * aDice.z) + a;
  vec3 along = normalize(vec3(cos(a) * cos(turn), sin(turn), sin(a) * cos(turn)));
  vec3 across = normalize(cross(along, vec3(sin(a), 0.3, cos(a))));
  vec3 at = onLand(vec3(p.x, y, p.y));
  float far = distance(at, cameraPosition);
  // None right in front of the eye, where a straw would be a plank.
  float size = max(1.0, far * 0.03) * smoothstep(1.9, 1.3, age) * smoothstep(0.9, 3.0, far);
  at += (across * position.x * mix(0.022, 0.07, dust) + along * position.y * mix(0.15, 0.08, dust)) * size;
  float shine = pow(abs(across.y), 3.0);
  vTone = mix(vec3(0.95, 0.62, 0.2), vec3(1.0, 0.85, 0.5), aDice.z) * (0.18 + 0.75 * uDay) + vec3(1.0, 0.85, 0.5) * shine * (0.2 + uDay);
  gl_Position = gone ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * viewMatrix * vec4(at, 1.0);
}`,
    fragmentShader: 'varying vec3 vTone; void main() { gl_FragColor = vec4(vTone, 1.0); }',
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  return {
    mesh,
    /** `clear` is bare ground round the middle that nothing comes off. */
    update(around: THREE.Vector3, day: number, clear: number) {
      uniforms.uAround.value.copy(around);
      uniforms.uDay.value = day;
      uniforms.uClear.value = clear;
    },
  };
}
