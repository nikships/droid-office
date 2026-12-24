import * as THREE from 'three';
import { type Cue, ramp } from '../score';

const TALL = 0.105;
/** It is as tall as it has to be for somebody standing up to see it. */
const SIZE = 7.4;
/** The light that finds it, from high up in the dark. */
const BEAM = { high: 26, narrow: 0.42, wide: 2.6 } as const;
const BLADE = /* glsl */ `
uniform float bow, sway;
/** Along the blade, how far it has leant over by there. */
vec3 along(float k) { float a = 0.10 + sway + (0.36 + bow) * k; return vec3(sin(a) * k, cos(a * 0.82) * k, 0.10 * k * k) * ${TALL.toFixed(3)}; }
`;

/** A single blade of grass on bare ground, and the drop of dew on it. */
export function buildBlade() {
  const group = new THREE.Group();
  const uniforms = { bow: { value: 0 }, sway: { value: 0 }, sun: { value: new THREE.Vector3(0, 1, 0) }, wet: { value: 1 } };
  const strip = new THREE.PlaneGeometry(1, 1, 8, 40).translate(0, 0.5, 0);
  const blade = new THREE.Mesh(
    strip,
    new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      uniforms,
      vertexShader: /* glsl */ `${BLADE}
varying vec3 vWorld, vN;
varying vec2 vAt;
void main() {
  float k = position.y, x = position.x;
  float wide = 0.0056 * pow(1.0 - k, 0.62) * (0.55 + 0.45 * smoothstep(0.0, 0.25, k));
  vec3 t = normalize(along(k + 0.01) - along(max(k - 0.01, 0.0)));
  vec3 side = normalize(vec3(0.35, 0.0, 1.0) - t * dot(vec3(0.35, 0.0, 1.0), t));
  vec3 n = normalize(cross(side, t));
  // Folded along its rib like a gutter.
  vec3 p = along(k) + side * x * 2.0 * wide + n * abs(x) * wide * 1.1;
  vAt = vec2(x * 2.0, k);
  vN = normalize(mat3(modelMatrix) * normalize(n + side * sign(x) * -0.55));
  vec4 w = modelMatrix * vec4(p, 1.0);
  vWorld = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`,
      fragmentShader: /* glsl */ `
varying vec3 vWorld, vN;
varying vec2 vAt;
uniform vec3 sun;
void main() {
  vec3 v = normalize(vWorld - cameraPosition), n = normalize(vN);
  if (dot(n, v) > 0.0) n = -n;
  float vein = 0.5 + 0.5 * cos(vAt.x * 44.0), rib = exp(-pow(vAt.x * 9.0, 2.0));
  vec3 leaf = mix(vec3(0.050, 0.20, 0.018), vec3(0.20, 0.48, 0.035), smoothstep(0.0, 0.9, vAt.y));
  leaf *= 0.86 + 0.2 * vein;
  float front = max(dot(n, sun), 0.0), through = max(dot(-n, sun), 0.0);
  float looking = pow(max(dot(v, sun), 0.0), 3.0);
  vec3 c = leaf * (0.55 + 1.5 * front) + vec3(0.42, 0.85, 0.06) * (through * 0.75 + looking * 0.8) * (0.75 + 0.25 * vein) * (1.0 - rib * 0.45);
  c += vec3(1.0, 0.98, 0.9) * pow(max(dot(reflect(v, n), sun), 0.0), 30.0) * 0.8 * (0.6 + 0.4 * vein);
  c += vec3(0.4, 0.6, 1.0) * pow(1.0 - abs(dot(n, v)), 3.0) * 0.16;
  c *= mix(0.35, 1.0, smoothstep(0.0, 0.16, vAt.y));
  gl_FragColor = vec4(c, 1.0);
}`,
    }),
  );
  blade.frustumCulled = false;

  const drop = new THREE.Mesh(
    new THREE.SphereGeometry(1, 40, 28),
    new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      vertexShader: /* glsl */ `
varying vec3 vN, vWorld;
void main() {
  vN = normalize(mat3(modelMatrix) * (normal / vec3(1.0, 1.12, 1.0)));
  // Heavier at the bottom, as water hangs.
  vec4 w = modelMatrix * vec4(position * vec3(1.0 - 0.16 * position.y, 1.0, 1.0 - 0.16 * position.y), 1.0);
  vWorld = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`,
      fragmentShader: /* glsl */ `
varying vec3 vN, vWorld;
uniform vec3 sun;
/** A drop is a lens: the world inside it is upside down. */
vec3 place(vec3 d) { return d.y > 0.0 ? mix(vec3(0.62, 0.82, 1.0), vec3(0.06, 0.24, 0.82), pow(d.y, 0.5)) : mix(vec3(0.42, 0.62, 0.10), vec3(0.05, 0.16, 0.02), pow(-d.y, 0.5)); }
void main() {
  vec3 v = normalize(vWorld - cameraPosition), n = normalize(vN);
  float rim = pow(1.0 - max(dot(-v, n), 0.0), 4.0);
  vec3 inside = refract(v, n, 0.75);
  vec3 c = place(normalize(inside * vec3(-1.0, -1.0, 1.0) - n * 0.55)) * (1.0 - 0.55 * smoothstep(0.45, 0.95, 1.0 - dot(-v, n)));
  c += place(reflect(v, n)) * rim;
  c += vec3(1.0, 0.98, 0.92) * (pow(max(dot(reflect(v, n), sun), 0.0), 400.0) * 14.0 + pow(max(dot(-n, sun), 0.0), 6.0) * 0.9);
  gl_FragColor = vec4(c, 0.96);
}`,
    }),
  );
  drop.renderOrder = 4;

  const shine = { value: 0 };
  const beam = new THREE.Mesh(
    new THREE.CylinderGeometry(BEAM.wide, BEAM.narrow, BEAM.high, 40, 1, true).translate(0, BEAM.high / 2, 0),
    new THREE.ShaderMaterial({
      uniforms: { shine, time: { value: 0 } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: `varying vec3 vWorld, vN; varying vec2 vAt; void main() { vAt = uv; vN = normalize(mat3(modelMatrix) * normal); vec4 w = modelMatrix * vec4(position, 1.0); vWorld = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: /* glsl */ `
varying vec3 vWorld, vN;
varying vec2 vAt;
uniform float shine, time;
void main() {
  // Thickest through the middle, thin at the sides, so it is a shaft of light and never a tube.
  float through = pow(abs(dot(normalize(vWorld - cameraPosition), normalize(vN))), 2.2);
  float streak = 0.7 + 0.3 * sin(vAt.x * 75.0 + sin(vAt.x * 31.0 + time * 0.6) * 2.0);
  gl_FragColor = vec4(vec3(0.95, 1.0, 0.72) * through * streak * shine * smoothstep(1.0, 0.1, vAt.y) * 0.17, 1.0);
}`,
    }),
  );
  beam.renderOrder = 8;
  const lamp = new THREE.Group();
  lamp.add(beam);

  group.add(blade, drop);

  const bend = (k: number, into: THREE.Vector3) => {
    const a = 0.1 + uniforms.sway.value + (0.36 + uniforms.bow.value) * k;
    return into.set(Math.sin(a) * k, Math.cos(a * 0.82) * k, 0.1 * k * k).multiplyScalar(TALL);
  };
  return {
    group,
    /** The shaft of light it stands in. */
    lamp,
    /** It comes up at `born` and is touched at `touched`: it bows, springs back and lets go of its drop. `lit` is how much of the light is on it. */
    update(cue: Cue, born: number, touched: number, sun: THREE.Vector3, lit: number) {
      const { time } = cue;
      lamp.visible = lit > 0.004;
      lamp.position.copy(group.position);
      shine.value = lit;
      beam.material.uniforms.time.value = time;
      group.visible = time > born;
      if (!group.visible) return;
      const up = ramp(time, born, born + 0.42);
      group.scale.setScalar(SIZE * (up + 0.16 * Math.sin(up * Math.PI)));
      const since = Math.max(0, time - touched);
      const press = ramp(time, touched - 0.02, touched + 0.14) * (1 - ramp(time, touched + 0.14, touched + 0.4));
      uniforms.bow.value = 0.85 * press - (time > touched + 0.2 ? 0.34 * Math.sin((since - 0.2) * 11) * Math.exp(-(since - 0.2) * 3.2) : 0);
      uniforms.sway.value = 0.05 * Math.sin(cue.beat * Math.PI * 0.5) * (1 - press);
      uniforms.sun.value.copy(sun);
      const fall = Math.max(0, since - 0.06);
      bend(0.7, drop.position);
      drop.position.y -= 0.004 + (4.4 / SIZE) * fall * fall * (cue.soft ? 0.4 : 1);
      drop.position.x += 0.02 * fall;
      drop.scale.setScalar(0.0052);
      drop.visible = drop.position.y > -0.01;
    },
    dispose() {
      for (const mesh of [blade, drop, beam]) {
        mesh.geometry.dispose();
        mesh.material.dispose();
      }
      group.clear();
      lamp.clear();
    },
  };
}
