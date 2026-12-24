import * as THREE from 'three';
import { blend, Glove, SHAPES } from '../../glove';
import { type Cue, ramp } from '../score';

/** A single blade of grass on bare ground, the drop of dew on it, and the owner's own hand coming down to it. */
export type Touching = {
  group: THREE.Group;
  /** The hand arrives at `at`, the blade bows, and it leaves again after `until`. */
  update(cue: Cue, at: number, until: number, sun: THREE.Vector3): void;
  dispose(): void;
};
const TALL = 0.105;
const BLADE = /* glsl */ `
uniform float bow, sway;
/** Along the blade, how far it has leant over by there. */
vec3 along(float k) { float a = 0.16 + sway + (0.55 + bow) * k; return vec3(sin(a) * k, cos(a * 0.82) * k, 0.10 * k * k) * ${TALL.toFixed(3)}; }
`;

export function buildTouching(sky: THREE.Texture): Touching {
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

  const rubber = new THREE.MeshPhysicalMaterial({ color: '#d9e1ec', roughness: 0.42, clearcoat: 0.7, clearcoatRoughness: 0.22, vertexColors: true, envMap: sky, envMapIntensity: 0.55 });
  rubber.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      `float graze = 1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0);
  outgoingLight += vec3(0.55, 0.78, 1.0) * pow(graze, 3.0) * 0.75;
#include <opaque_fragment>`,
    );
  };
  const steel = new THREE.MeshStandardMaterial({ color: '#c9d2de', roughness: 0.22, metalness: 1, envMap: sky, envMapIntensity: 1.1 });
  const glove = new Glove(-1, { glove: rubber, steel, pinwheel: steel });
  const hand = new THREE.Group();
  hand.add(glove.group);
  const profile = Array.from({ length: 26 }, (_, i) => {
    const k = i / 25;
    return new THREE.Vector2(0.036 + 0.026 * k + 0.0028 * Math.sin(k * 34) * (1 - k * 0.4) + 0.004 * Math.exp(-((k * 26) ** 2)), 0.055 + k * 0.4);
  });
  const cloth = new THREE.MeshStandardMaterial({ color: '#dfe7f2', roughness: 0.92, side: THREE.DoubleSide });
  const sleeve = new THREE.Mesh(new THREE.LatheGeometry(profile, 40).rotateX(Math.PI / 2), cloth);
  hand.add(sleeve);
  group.add(blade, drop, hand);

  const tip = new THREE.Vector3();
  const goal = new THREE.Vector3();
  const bend = (k: number, into: THREE.Vector3) => {
    const a = 0.16 + uniforms.sway.value + (0.55 + uniforms.bow.value) * k;
    return into.set(Math.sin(a) * k, Math.cos(a * 0.82) * k, 0.1 * k * k).multiplyScalar(TALL);
  };
  return {
    group,
    update(cue, at, until, sun) {
      const { time } = cue;
      const reach = ramp(time, at - 0.34, at);
      const press = ramp(time, at - 0.02, at + 0.22) * (1 - ramp(time, until, until + 0.3));
      const since = Math.max(0, time - until - 0.12);
      uniforms.bow.value = 0.62 * press - 0.34 * (time > until + 0.12 ? Math.sin(since * 11) * Math.exp(-since * 3.2) : 0);
      uniforms.sway.value = 0.03 * Math.sin(cue.beat * Math.PI * 0.5) * (1 - press);
      uniforms.sun.value.copy(sun);

      const fall = Math.max(0, time - at - 0.06);
      bend(0.7, drop.position);
      drop.position.y -= 0.004 + 4.4 * fall * fall * (cue.soft ? 0.4 : 1);
      drop.position.x += 0.02 * fall;
      drop.scale.setScalar(0.0052);
      drop.visible = drop.position.y > -0.01;

      const away = 1 - reach + ramp(time, until, until + 0.4);
      hand.rotation.set(-0.62 + 0.12 * press, 0.95, 0.1, 'YXZ');
      glove.shape(blend(SHAPES.relaxed, SHAPES.press, 0.35 + 0.65 * reach), true);
      hand.position.set(0, 0, 0);
      hand.updateMatrixWorld(true);
      // Put the end of the index finger where the blade is, whatever the pose of the hand.
      const last = glove.group.getObjectByName('glove-finger-0-2')!;
      last.localToWorld(tip.set(0, -0.006, -0.019));
      group.worldToLocal(tip);
      bend(0.97, goal);
      hand.position
        .copy(goal)
        .sub(tip)
        .add(tip.set(0.16, 0.13, 0.05).multiplyScalar(away * away));
      hand.visible = time < until + 0.4;
    },
    dispose() {
      glove.dispose();
      for (const mesh of [blade, drop, sleeve]) mesh.geometry.dispose();
      for (const material of [blade.material, drop.material, rubber, steel, cloth]) material.dispose();
      group.clear();
    },
  };
}
