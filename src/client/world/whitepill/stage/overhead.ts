import * as THREE from 'three';
import { breathe } from '../../concert/turns';
import { AROUND, bend, ground, RADIUS, toRiver, toWindow } from '../colony/survey';
import { seeded } from './kit';

/** Everyone who could not get a place on the valley floor: droids on the farmland up the sides and over the top, each a light in the hand. */
export async function buildOverhead(count: number, colors: readonly THREE.ColorRepresentation[]) {
  const random = seeded(77);
  const at = new Float32Array(count * 3);
  const tint = new Float32Array(count * 3);
  const dice = new Float32Array(count * 2);
  const color = new THREE.Color();
  // They stand in parties in the fields, thick where the party is.
  const parties = Array.from({ length: 90 }, () => [random() * AROUND - AROUND / 2, (random() * 2 - 1) * 620, 16 + 40 * random()] as const);
  for (let i = 0; i < count; ) {
    const [ps, pz, wide] = parties[Math.floor(random() * parties.length)];
    const loose = random() < 0.35;
    const s = loose ? random() * AROUND - AROUND / 2 : ps + (random() + random() - 1) * wide;
    const z = loose ? (random() * 2 - 1) * 700 : pz + (random() + random() - 1) * wide;
    if (Math.abs(s) < 200 || Math.abs(s) > AROUND / 2 || toRiver(s, z) < 2 || toWindow(s) < 4) continue;
    at.set(bend(s, z, ground(s, z) + 2), i * 3);
    color.set(colors[Math.floor(random() * colors.length)]);
    tint.set([color.r, color.g, color.b], i * 3);
    dice.set([(Math.hypot(s, z) / RADIUS) * 1.6, random()], i * 2);
    i++;
    if (i % 512 === 0) await breathe();
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(at, 3));
  geometry.setAttribute('aTint', new THREE.BufferAttribute(tint, 3));
  geometry.setAttribute('aDice', new THREE.BufferAttribute(dice, 2));
  const uniforms = { uBeat: { value: 0 }, uBright: { value: 1 }, uTall: { value: 900 }, uSoft: { value: 0 } };
  const points = new THREE.Points(
    geometry,
    new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
uniform float uBeat, uBright, uTall, uSoft;
attribute vec3 aTint; attribute vec2 aDice;
varying vec3 vTone;
void main() {
  // The beat runs up both sides of the world and meets over the stage, so the whole sky answers a bar's first kick.
  float bar = (uBeat - aDice.x) / 4.0;
  float wave = exp(-5.5 * fract(bar));
  float beat = exp(-4.0 * fract(uBeat - aDice.x)) * 0.35;
  float on = mix(0.22 + beat + 1.7 * wave, 0.5, uSoft);
  vec4 view = modelViewMatrix * vec4(position, 1.0);
  vTone = mix(aTint, vec3(1.0, 0.8, 0.5), 0.45 + 0.4 * wave) * on * uBright * (0.6 + 0.8 * aDice.y);
  gl_PointSize = clamp(uTall * projectionMatrix[1][1] * (1.0 + 0.9 * wave) / -view.z, uTall * 0.0016, uTall * 0.006);
  gl_Position = projectionMatrix * view;
}`,
      fragmentShader: 'varying vec3 vTone; void main() { vec2 q = gl_PointCoord * 2.0 - 1.0; float d = max(0.0, 1.0 - dot(q, q)); gl_FragColor = vec4(vTone * d * d * 1.6, 1.0); }',
    }),
  );
  points.frustumCulled = false;
  return {
    points,
    /** `tall` is the height of the picture in pixels. */
    update(beat: number, bright: number, tall: number, soft: boolean) {
      points.visible = bright > 0.01;
      uniforms.uBeat.value = beat;
      uniforms.uBright.value = bright;
      uniforms.uTall.value = tall;
      uniforms.uSoft.value = soft ? 1 : 0;
    },
  };
}
