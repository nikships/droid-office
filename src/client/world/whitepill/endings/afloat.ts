import * as THREE from 'three';
import { TREE } from './hanging';
import { seeded } from './tree';
import { B } from './when';

const MANY = 4200;
/** Metres from the middle of the deck: outside the ship, and as far as a light still counts. */
const NEAREST = 58;
const FURTHEST = 950;
/** They have all gone out, from the horizon in to the ship, by the time the last word of the line begins. */
const FIRST = B.out + 0.85;
const LAST = B.dark + 0.2;

/** The endings that are not in the tree: they come down on the sea on every side, go out from the horizon in, and come back. */
export function makeAfloat() {
  const random = seeded(214);
  const spots = new Float32Array(MANY * 3);
  const dice = new Float32Array(MANY * 4);
  const when = new Float32Array(MANY * 3);
  for (let i = 0; i < MANY; i++) {
    // As many in every doubling of the distance, so that the water is as full of them near as far.
    const far = random();
    const r = NEAREST * (FURTHEST / NEAREST) ** far;
    const a = random() * Math.PI * 2;
    spots.set([Math.sin(a) * r, 90 + 230 * random() + r * (0.1 + 0.35 * random()), Math.cos(a) * r], i * 3);
    dice.set([random(), random(), random(), random()], i * 4);
    const gone = THREE.MathUtils.lerp(LAST, FIRST, far) - 0.2 * random();
    const born = B.gather + 0.1 + 0.8 * random();
    // Down on the water a moment before it goes out, however soon that is.
    when.set([born, gone - 0.2 - 1.3 * random() ** 2 - born, gone], i * 3);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(spots, 3));
  geometry.setAttribute('dice', new THREE.BufferAttribute(dice, 4));
  geometry.setAttribute('when', new THREE.BufferAttribute(when, 3));
  const uniforms = { uTime: { value: 0 }, uHeight: { value: 720 }, uBack: { value: 0 }, uTrunk: { value: new THREE.Vector2(TREE.x, TREE.z) } };
  const points = new THREE.Points(
    geometry,
    new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
attribute vec4 dice;
attribute vec3 when;
uniform float uTime, uHeight, uBack;
uniform vec2 uTrunk;
varying vec3 vColour;
void main() {
  float k = clamp((uTime - when.x) / when.y, 0.0, 1.0), left = pow(1.0 - k, 1.35);
  // They wheel about the trunk with the rest of them, and let themselves down.
  float turn = -1.5 * left, c = cos(turn), s = sin(turn);
  vec2 at = uTrunk + mat2(c, s, -s, c) * (position.xz - uTrunk) * (1.0 + 0.1 * left);
  float bob = 0.12 * sin(uTime * (0.9 + dice.x) + dice.y * 40.0);
  vec3 p = vec3(at.x, position.y * left + 0.34 + bob, at.y);
  float gutter = smoothstep(when.z - 0.12, when.z, uTime);
  float still = 1.0 - smoothstep(when.z, when.z + 0.1, uTime);
  float off = length(position.xz) + 40.0 * dice.z;
  float again = step(0.001, uBack) * smoothstep(off, off + 30.0, uBack);
  float alive = max(still * (1.0 + 1.4 * gutter), again * (1.0 + 2.5 * exp(-max(0.0, uBack - off) / 80.0)));
  vec4 view = viewMatrix * vec4(p, 1.0);
  float away = max(-view.z, 0.1);
  float px = (0.9 + 0.9 * dice.w) * uHeight * projectionMatrix[1][1] * 0.5 / away;
  gl_PointSize = clamp(px, 2.0, uHeight * 0.05);
  vec3 cold = mix(vec3(0.45, 0.58, 1.0), vec3(0.8, 0.86, 1.0), dice.x);
  vec3 warm = mix(vec3(1.0, 0.52, 0.18), vec3(1.0, 0.82, 0.5), dice.y);
  float twinkle = 0.82 + 0.18 * sin(uTime * (2.0 + 3.0 * dice.z) + dice.w * 40.0);
  float bright = smoothstep(0.0, 0.2, k) * alive * twinkle * (0.55 + 0.9 * dice.x * dice.x) * mix(0.45, 1.0, clamp(px / 2.0, 0.0, 1.0));
  vColour = mix(cold, warm, smoothstep(0.1, 0.45, k)) * bright * 1.6 * smoothstep(2.0, 6.0, away);
  gl_Position = bright < 0.004 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * view;
}`,
      fragmentShader: /* glsl */ `
varying vec3 vColour;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float a = exp(-d * d * 14.0) * 1.3 + 0.35 * exp(-d * d * 3.4) - 0.012;
  if (a <= 0.0) discard;
  gl_FragColor = vec4(vColour * a, 1.0);
}`,
    }),
  );
  points.frustumCulled = false;
  points.renderOrder = 5;
  points.onBeforeRender = (renderer) => {
    uniforms.uHeight.value = renderer.getRenderTarget()?.viewport.w ?? renderer.domElement.height;
    points.material.uniformsNeedUpdate = true;
  };
  return {
    points,
    /** `back` is how far the ring that lights them again has run from the ship. */
    update(time: number, back: number) {
      uniforms.uTime.value = time;
      uniforms.uBack.value = back;
      points.visible = time > B.gather && (time < B.dark + 0.3 || back > 0);
    },
    dispose() {
      geometry.dispose();
      points.material.dispose();
    },
  };
}
