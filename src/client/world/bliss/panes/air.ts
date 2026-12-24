import * as THREE from 'three';
import { seeded } from '../../whitepill/stage/kit';
import type { Cue } from '../score';
import { AIR, type PaneLight } from './index';
import { GUSTS } from './material';

/** The box of loose paper that is always round the owner. */
const BOX = [46, 64, 46] as const;

/** The air in the canyon: its colour in every direction, and everything that was on somebody's desk. */
export function buildAir(light: PaneLight, soft: boolean) {
  const random = seeded(88);
  const uniforms = Object.fromEntries(Object.entries(light).map(([key, value]) => [key, { value }]));
  const lifted = { value: 0 };
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(900, 48, 32),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      transparent: true,
      uniforms: { ...uniforms, lifted },
      vertexShader: 'varying vec3 v; void main() { vec4 w = modelMatrix * vec4(position, 1.0); v = w.xyz - cameraPosition; gl_Position = projectionMatrix * viewMatrix * w; }',
      fragmentShader: /* glsl */ `
varying vec3 v;
uniform vec3 sun, sunColor, zenith, ground, haze;
uniform float hazeSun, lifted;
${AIR}
void main() {
  vec3 d = normalize(v);
  vec4 c = vec4(air(d), 1.0);
  if (lifted > 0.0) {
    // It goes up like a blind, first over the place where the last window was, with the daylight bright along its edge.
    float high = asin(clamp(d.y, -1.0, 1.0)) / 1.5708, edge = lifted * 1.3 - 0.13 - 0.16 * (0.5 + 0.5 * d.z / max(length(d.xz), 1e-3));
    c.rgb += vec3(0.75, 0.92, 1.0) * exp(-max(high - edge, 0.0) * 22.0) * 1.6;
    c.a = smoothstep(edge - 0.012, edge + 0.012, high);
  }
  gl_FragColor = c;
}`,
    }),
  );
  dome.renderOrder = 1;
  dome.frustumCulled = false;

  const sheets = soft ? 260 : 900;
  const paper = new THREE.PlaneGeometry(0.3, 0.42, 4, 6);
  paper.setAttribute('seed', new THREE.InstancedBufferAttribute(new Float32Array(sheets * 4).map(random), 4));
  const wind = {
    time: { value: 0 },
    here: { value: new THREE.Vector3() },
    /** How far the paper has fallen, and how much of it is about. */
    fallen: { value: 0 },
    /** How far a draught has carried it, towards +z. */
    blown: { value: 0 },
    much: { value: 1 },
    gusts: { value: Array.from({ length: GUSTS }, () => new THREE.Vector4(0, 0, 0, -1)) },
  };
  const loose = new THREE.InstancedMesh(
    paper,
    new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      uniforms: { ...uniforms, ...wind },
      vertexShader: /* glsl */ `
attribute vec4 seed;
uniform float time, fallen, much, blown;
uniform vec3 here;
uniform vec4 gusts[${GUSTS}];
varying vec3 vWorld, vN;
varying vec2 vUv;
varying float vKind;
void main() {
  vUv = uv; vKind = fract(seed.x * 91.7);
  gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
  if (fract(seed.z * 57.3) > much) return;
  float t = time * (0.6 + seed.w);
  vec3 box = vec3(${BOX.join('.0, ')}.0);
  // The same few hundred sheets are always the ones round the owner, and each falls at a speed of its own.
  vec3 c = seed.xyz * box + vec3(sin(t * 0.9 + seed.x * 30.0), 0.0, cos(t * 0.7 + seed.y * 30.0)) * 1.4;
  c.y -= fallen * (0.42 + 0.4 * seed.w);
  c.z += blown * (0.6 + 0.8 * seed.w);
  c = here + mod(c - here, box) - box * 0.5;
  float spin = t * 3.4 + seed.z * 40.0;
  for (int i = 0; i < ${GUSTS}; i++) {
    if (gusts[i].w < 0.0) continue;
    vec3 to = gusts[i].xyz - c;
    float d = length(to), late = max(gusts[i].w - d / 42.0, 0.0);
    float pull = exp(-d / 12.0) * (1.0 - exp(-late * 5.0)) * exp(-late * 1.6);
    c += to * pull * 0.7;
    spin += pull * 9.0;
  }
  float a = spin, b = spin * 0.7 + seed.y * 9.0;
  mat3 X = mat3(1, 0, 0, 0, cos(a), sin(a), 0, -sin(a), cos(a)), Y = mat3(cos(b), 0, -sin(b), 0, 1, 0, sin(b), 0, cos(b));
  vec3 p = position * (vKind > 0.8 ? 0.45 : 1.0);
  p.z += 0.09 * sin(p.y * 8.0 + spin * 2.0);
  mat3 T = Y * X;
  vN = T * vec3(0.0, -0.6 * cos(p.y * 8.0 + spin * 2.0), 1.0);
  // Nothing blows into anybody's eyes, or stops dead at the side of its box.
  vec3 from = abs(c - here) / box * 2.0;
  float whole = smoothstep(1.2, 2.4, length(c - here - vec3(0.0, 1.4, 0.0))) * smoothstep(1.0, 0.86, max(from.x, max(from.y, from.z)));
  vec4 w = vec4(c + T * p * whole, 1.0);
  vWorld = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`,
      fragmentShader: /* glsl */ `
varying vec3 vWorld, vN;
varying vec2 vUv;
varying float vKind;
uniform vec3 sun, sunColor, zenith, ground, haze;
uniform float hazeSun, fog;
${AIR}
void main() {
  vec3 to = vWorld - cameraPosition;
  vec3 n = normalize(vN);
  // Paper glows when the light is behind it.
  float lit = abs(dot(n, sun));
  float line = step(0.5, fract(vUv.y * 11.0)) * step(0.14, vUv.x) * step(vUv.x, 0.84 - 0.3 * step(0.7, fract(vUv.y * 2.7))) * step(0.12, vUv.y) * step(vUv.y, 0.88);
  vec3 sheet = mix(vec3(0.95, 0.96, 1.0), vec3(0.45, 0.55, 0.78), line * 0.5);
  // One in five is a sticky note.
  if (vKind > 0.8) sheet = vKind > 0.93 ? vec3(0.55, 0.88, 0.95) : vKind > 0.86 ? vec3(1.0, 0.86, 0.3) : vec3(0.72, 0.9, 0.3);
  vec3 c = sheet * (0.4 + 0.62 * lit * sunColor);
  gl_FragColor = vec4(mix(c, air(normalize(to)), 1.0 - exp(-fog * length(to))), 1.0);
}`,
    }),
    sheets,
  );
  loose.frustumCulled = false;

  return {
    dome,
    loose,
    /** `fallen` is how far the owner has come down, `much` the share of the paper still in the air, `up` how far the canyon's own sky has been drawn up, and `blown` how far a draught has taken the paper. */
    update(cue: Cue, eye: THREE.Vector3, fallen: number, much: number, up: number, gusts: readonly { at: THREE.Vector3; age: number }[], blown: number) {
      dome.position.copy(eye);
      dome.visible = up < 1;
      lifted.value = up;
      loose.visible = much > 0.001;
      wind.time.value = cue.time;
      wind.here.value.copy(eye);
      wind.fallen.value = fallen;
      wind.blown.value = blown;
      wind.much.value = much;
      wind.gusts.value.forEach((slot, i) => {
        const gust = gusts[i];
        if (gust) slot.set(gust.at.x, gust.at.y, gust.at.z, gust.age);
        else slot.w = -1;
      });
    },
    dispose() {
      for (const mesh of [dome, loose]) {
        mesh.geometry.dispose();
        mesh.material.dispose();
      }
      loose.dispose();
    },
  };
}
