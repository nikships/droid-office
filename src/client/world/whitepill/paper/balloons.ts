import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { PALETTE } from '../act';
import { skyChunk } from './light';

const GORES = 24;
const PROFILE: readonly (readonly [r: number, y: number])[] = [
  [0.16, 0],
  [0.24, 0.12],
  [0.5, 0.5],
  [0.8, 0.98],
  [0.96, 1.4],
  [1, 1.75],
  [0.95, 2.1],
  [0.8, 2.42],
  [0.55, 2.67],
  [0.26, 2.8],
  [0, 2.83],
];
type Flight = { at: readonly [x: number, y: number, z: number]; size: number; colours: readonly [string, string]; bands: number };
const { red, blue, white, gold, poppy, mint, cream } = PALETTE;
const FLEET: readonly Flight[] = [
  { at: [-9.5, -2.2, -21], size: 3.6, colours: [red, white], bands: 12 },
  { at: [13, 1.4, -32], size: 4, colours: [blue, white], bands: 12 },
  { at: [3.4, -6.4, -40], size: 4, colours: [gold, cream], bands: 8 },
  { at: [-25, 4, -58], size: 4.4, colours: [poppy, gold], bands: 6 },
  { at: [31, -5, -66], size: 4.2, colours: [red, cream], bands: 8 },
  { at: [-6, 9, -84], size: 4.4, colours: [mint, white], bands: 12 },
  { at: [17, 13, -104], size: 4.6, colours: [red, white], bands: 24 },
  { at: [-46, -4, -108], size: 4.4, colours: [blue, gold], bands: 8 },
  { at: [58, 9, -138], size: 4.6, colours: [poppy, white], bands: 12 },
  { at: [-22, 20, -168], size: 4.6, colours: [blue, white], bands: 24 },
  { at: [6, 1, -190], size: 4.8, colours: [red, gold], bands: 8 },
  { at: [-84, 16, -220], size: 5, colours: [red, white], bands: 12 },
  { at: [92, 22, -260], size: 5, colours: [mint, cream], bands: 8 },
  { at: [38, 32, -300], size: 5, colours: [gold, white], bands: 12 },
];

const tag = (geometry: THREE.BufferGeometry, part: number) => {
  const plain = geometry.index ? geometry.toNonIndexed() : geometry;
  plain.setAttribute('part', new THREE.BufferAttribute(new Float32Array(plain.getAttribute('position').count).fill(part), 1));
  return plain;
};

/** Striped hot-air balloons, small against the clouds so the clouds read as large. */
export function makeBalloons(open: { value: number }, night: { value: number }) {
  const envelope = new THREE.SplineCurve(PROFILE.map(([r, y]) => new THREE.Vector2(r, y))).getPoints(28);
  const parts = [tag(new THREE.LatheGeometry(envelope, GORES * 4), 0), tag(new THREE.BoxGeometry(0.24, 0.18, 0.24).translate(0, -0.52, 0), 1)];
  for (const x of [-1, 1]) for (const z of [-1, 1]) parts.push(tag(new THREE.CylinderGeometry(0.006, 0.006, 0.5, 4).translate(x * 0.11, -0.2, z * 0.11), 2));
  const geometry = mergeGeometries(parts);
  for (const part of parts) part.dispose();
  const first = new Float32Array(FLEET.length * 3);
  const second = new Float32Array(FLEET.length * 4);
  FLEET.forEach(({ colours: [a, b], bands }, i) => {
    new THREE.Color(a).toArray(first, i * 3);
    new THREE.Color(b).toArray(second, i * 4);
    second[i * 4 + 3] = bands;
  });
  geometry.setAttribute('first', new THREE.InstancedBufferAttribute(first, 3));
  geometry.setAttribute('second', new THREE.InstancedBufferAttribute(second, 4));
  const material = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: { uOpen: open, uNight: night },
    vertexShader: /* glsl */ `
attribute float part;
attribute vec3 first;
attribute vec4 second;
varying vec3 vWorld, vNormal, vFirst, vPlace;
varying vec4 vSecond;
varying float vPart;
void main() {
  vec4 p = instanceMatrix * vec4(position, 1.0);
  vWorld = p.xyz;
  vNormal = mat3(instanceMatrix) * normal;
  vPlace = position; vFirst = first; vSecond = second; vPart = part;
  gl_Position = projectionMatrix * viewMatrix * p;
}`,
    fragmentShader: /* glsl */ `
varying vec3 vWorld, vNormal, vFirst, vPlace;
varying vec4 vSecond;
varying float vPart;
${skyChunk}
void main() {
  vec3 view = normalize(cameraPosition - vWorld), n = normalize(vNormal);
  if (dot(n, view) < 0.0) n = -n;
  float turn = atan(vPlace.z, vPlace.x) / 6.2831853 + 0.5;
  float band = turn * vSecond.w * 0.5;
  float d = abs(fract(band) - 0.5) - 0.25;
  float edge = clamp(0.5 + d / max(fwidth(band), 1e-4), 0.0, 1.0);
  if (fwidth(band) > 0.4) edge = 0.5;
  vec3 colour = mix(vFirst, vSecond.rgb, edge);
  colour = mix(colour, vFirst, smoothstep(2.60, 2.62, vPlace.y));
  if (vPart > 0.5) colour = vPart > 1.5 ? vec3(0.12, 0.08, 0.06) : vec3(0.36, 0.17, 0.06) * (0.75 + 0.25 * step(0.5, fract(vPlace.y * 28.0)));
  float seam = vPart < 0.5 ? smoothstep(0.0, 0.10, abs(fract(turn * ${GORES}.0) - 0.5)) : 1.0;
  vec3 low = normalize(vec3(-0.70, 0.34, -0.42));
  float lit = clamp(dot(n, low) * 0.7 + 0.3, 0.0, 1.0);
  vec3 c = colour * (vec3(1.75, 1.28, 0.86) * lit + vec3(0.30, 0.36, 0.47) * (0.65 + 0.35 * n.y)) * (0.86 + 0.14 * seam);
  // Lit silk lets a little of the sun through on the far side.
  c += colour * vec3(0.55, 0.32, 0.16) * max(-dot(n, low), 0.0) * step(vPart, 0.5);
  // At dusk the burners turn them into lanterns.
  float lantern = exp(-max(vPlace.y - 0.2, 0.0) * 0.62) * 2.6 + 0.35;
  vec3 dusk = colour * vec3(0.060, 0.055, 0.105) + colour * vec3(1.0, 0.56, 0.24) * lantern * step(vPart, 0.5) + step(1.5, vPart) * step(-0.08, vPlace.y) * vec3(3.0, 1.4, 0.4);
  c = mix(c, dusk, uNight);
  c = mix(sky(normalize(vec3(-view.x, max(-view.y, 0.015), -view.z))), c, exp(-length(cameraPosition - vWorld) / 620.0));
  gl_FragColor = vec4(c, 1.0);
}`,
  });
  const mesh = new THREE.InstancedMesh(geometry, material, FLEET.length);
  mesh.frustumCulled = false;
  const pose = new THREE.Matrix4();
  const turn = new THREE.Quaternion();
  const place = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  return {
    mesh,
    /** `rise` lifts them out of the clouds from 0 to 1; `time` only drifts them. */
    update(rise: number, time: number, soft: boolean) {
      mesh.visible = rise > 0;
      FLEET.forEach(({ at: [x, y, z], size }, i) => {
        const k = THREE.MathUtils.clamp(rise * 1.7 - (i % 5) * 0.16, 0, 1);
        const ease = 1 - (1 - k) ** 3;
        const sway = soft ? 0 : Math.sin(time * 0.5 + i * 2.1);
        place.set(x + sway * 0.4, y - (1 - ease) * 26 + (soft ? 0 : time * 0.22), z);
        turn.setFromAxisAngle(up, i * 1.7 + (soft ? 0 : time * 0.05));
        mesh.setMatrixAt(i, pose.compose(place, turn, new THREE.Vector3(size, size, size)));
      });
      mesh.instanceMatrix.needsUpdate = true;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      mesh.dispose();
    },
  };
}
