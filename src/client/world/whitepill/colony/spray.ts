import * as THREE from 'three';
import { FLOOR } from '../../../../shared/layout';
import { seeded } from './survey';

const DROPS = 2600;
const TAIL = 44;

/** Everything thrown up on both sides of the deck, in the deck's own metres: its bow is −x. */
const THROW = /* glsl */ `
uniform float time, speed, power, water;
uniform sampler2D noiseMap;
// Along is metres behind the bow, age is seconds since it left the rail.
vec3 thrown(float side, float along, float age, float hard) {
  float push = (2.4 + 4.0 * hard) * (0.55 + 0.45 * power);
  float up = (3.6 + 8.6 * hard) * power;
  return vec3(${FLOOR.minX.toFixed(1)} + along + age * speed * 0.55, water + up * age - 4.4 * age * age, side * (${FLOOR.maxZ.toFixed(1)} - 0.25 + push * age));
}`;

const WATER = { sun: [1, 0.72, 0.36], body: [0.2, 0.52, 0.58] } as const;
/** Turned earth, with the straw it has taken along lit from behind. */
export const SOIL = { sun: [0.66, 0.34, 0.13], body: [0.24, 0.1, 0.05] } as const;

/** The wave the raft throws as it skims: a sheet of water off each rail that tears into drops. */
export function buildSpray(noise: THREE.Texture, { sun, body }: typeof WATER | typeof SOIL = WATER) {
  const group = new THREE.Group();
  const uniforms = {
    time: { value: 0 },
    speed: { value: 30 },
    power: { value: 0 },
    /** The surface it is thrown from, in the deck's metres. */
    water: { value: -1.1 },
    noiseMap: { value: noise },
    sun: { value: new THREE.Color(...sun) },
    body: { value: new THREE.Color(...body) },
  };
  const random = seeded(1504);

  const [long, high] = [110, 14];
  const sheet = new THREE.BufferGeometry();
  const spots: number[] = [];
  const index: number[] = [];
  for (const side of [-1, 1]) {
    const first = spots.length / 3;
    for (let i = 0; i <= long; i++) for (let k = 0; k <= high; k++) spots.push(i / long, k / high, side);
    for (let i = 0; i < long; i++)
      for (let k = 0; k < high; k++) {
        const a = first + i * (high + 1) + k;
        index.push(a, a + 1, a + high + 1, a + 1, a + high + 2, a + high + 1);
      }
  }
  sheet.setAttribute('position', new THREE.Float32BufferAttribute(spots, 3));
  sheet.setIndex(index);
  const curtain = new THREE.Mesh(
    sheet,
    new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      vertexShader: /* glsl */ `
        ${THROW}
        varying vec2 vAt;
        varying float vAge, vHard;
        void main() {
          float along = position.x * ${TAIL.toFixed(1)};
          vec4 n = textureLod(noiseMap, vec2(along * 0.045 - time * speed * 0.02, position.z * 0.31 + time * 0.05), 0.0);
          vHard = smoothstep(0.25, 0.75, n.r) * exp(-along * 0.045) + 0.12;
          float age = position.y * (0.9 + 1.3 * vHard);
          vec3 p = thrown(position.z, along, age, vHard);
          p.y = max(p.y, water + 0.03);
          vAt = vec2(along - time * speed * 0.6, age);
          vAge = position.y;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D noiseMap;
        uniform vec3 sun, body;
        uniform float power;
        varying vec2 vAt;
        varying float vAge, vHard;
        void main() {
          float torn = texture2D(noiseMap, vec2(vAt.x * 0.09, vAt.y * 0.35)).g * 0.6 + texture2D(noiseMap, vec2(vAt.x * 0.31, vAt.y * 0.8)).a * 0.4;
          // Whole at the rail, in rags by the time it falls.
          float a = smoothstep(0.24 + vAge * 0.5, 0.42 + vAge * 0.55, torn) * (1.0 - smoothstep(0.7, 1.0, vAge)) * smoothstep(0.08, 0.3, vHard) * smoothstep(0.0, 0.15, power);
          if (a < 0.01) discard;
          float bright = min(pow(torn, 2.5) * 2.6 + vAge * 0.3, 0.75);
          gl_FragColor = vec4(mix(body, sun, 0.12 + 0.62 * smoothstep(0.35, 0.8, torn) + 0.2 * vAge) * (0.55 + bright), a * 0.72);
        }`,
    }),
  );

  const seeds = new Float32Array(DROPS * 4);
  for (let i = 0; i < seeds.length; i++) seeds[i] = random();
  const bead = new THREE.InstancedBufferGeometry();
  const quad = new THREE.PlaneGeometry(1, 1);
  bead.setAttribute('position', quad.getAttribute('position'));
  bead.setIndex(quad.getIndex());
  bead.setAttribute('seed', new THREE.InstancedBufferAttribute(seeds, 4));
  bead.instanceCount = DROPS;
  const drops = new THREE.Mesh(
    bead,
    new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        ${THROW}
        attribute vec4 seed;
        varying vec2 vUv;
        varying float vFade;
        void main() {
          float life = 0.9 + seed.w * 1.4;
          float turn = time / life + seed.x;
          float age = fract(turn) * life;
          float again = fract(seed.y + floor(turn) * 0.618);
          float along = again * again * ${(TAIL * 0.8).toFixed(1)};
          vec3 p = thrown(seed.z < 0.5 ? -1.0 : 1.0, along, age, 0.25 + 1.1 * fract(seed.z * 7.0));
          vUv = position.xy;
          vFade = smoothstep(0.0, 0.08, age) * step(water, p.y) * power;
          vec4 at = modelViewMatrix * vec4(p, 1.0);
          float size = (0.04 + 0.13 * seed.w * seed.w) * step(0.01, vFade);
          at.xy += position.xy * size * vec2(1.0, 1.7);
          gl_Position = projectionMatrix * at;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 sun;
        varying vec2 vUv;
        varying float vFade;
        void main() {
          float r = length(vUv) * 2.0;
          gl_FragColor = vec4(sun * 1.9 * vFade * smoothstep(1.0, 0.1, r), 1.0);
        }`,
    }),
  );
  for (const mesh of [curtain, drops]) {
    mesh.frustumCulled = false;
    mesh.renderOrder = 3;
    group.add(mesh);
  }
  return { group, uniforms };
}
