import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { seeded } from '../../concert/crowd/seating';
import { ramp } from '../score';
import { buildDroid, droidWhole, lighting } from './droid';
import { GLOBE_GLSL } from './globe';
import { ROOM_GLSL } from './towers';

export type Last = {
  /** One window with the wall round it, as big as any in the city: 3.4 m by 3.6 m, middle at the origin, facing +z. Somebody sits on its sill. */
  window: THREE.Group;
  /** The light that gets away when it is put out. */
  spark: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  /** `shut` is how many seconds ago it was, or less than 0. `glow` and `size` are the spark's. */
  update(now: { beat: number; time: number; shut: number; size: number; glow: number }): void;
};

const PART = { stone: 0, paint: 1, leaf: 2, petal: 3, blind: 4 } as const;
/** The opening, and where its sill is. */
const WIDE = 2.4;
const TALL = 2.5;
const SILL = -1.2;
const FRONT = 0.3;
const BACK = -0.55;

function wall(): THREE.BufferGeometry {
  const random = seeded(4);
  const parts: THREE.BufferGeometry[] = [];
  const add = (geometry: THREE.BufferGeometry, part: number, tone = random()) => {
    const flat = geometry.index ? geometry.toNonIndexed() : geometry;
    flat.deleteAttribute('uv');
    const count = flat.getAttribute('position').count;
    flat.setAttribute('aPart', new THREE.BufferAttribute(new Float32Array(Array.from({ length: count }, () => [part, tone]).flat()), 2));
    parts.push(flat);
  };
  const box = (w: number, h: number, d: number, x: number, y: number, z: number, part: number, tone?: number) => add(new THREE.BoxGeometry(w, h, d).translate(x, y, z), part, tone);
  const deep = FRONT - BACK + 0.5;
  const z = FRONT - deep / 2;
  // It came out of the wall like a tooth, so its stones end as they were laid: long, short, long.
  const rows = 9;
  const course = 3.6 / rows;
  for (let row = 0; row < rows; row++) {
    const y = -1.8 + (row + 0.5) * course;
    const open = y > SILL && y < SILL + TALL;
    const ends = [1.7 + (row % 2 ? 0.34 : 0.02) + random() * 0.08, 1.7 + (row % 2 ? 0.02 : 0.34) + random() * 0.08];
    for (const side of [0, 1]) {
      const from = open ? WIDE / 2 : 0;
      const wide = ends[side] - from;
      const cuts = open ? 1 : 3;
      for (let i = 0; i < cuts; i++) box(wide / cuts - 0.02, course - 0.02, deep - random() * 0.05, (side ? 1 : -1) * (from + ((i + 0.5) * wide) / cuts), y, z, PART.stone);
    }
  }
  box(3.3, 3.5, 0.1, 0, 0, BACK - 0.44, PART.stone, 0.4);
  box(WIDE + 0.5, 0.14, 0.62, 0, SILL - 0.05, FRONT + 0.1, PART.stone, 0.95);
  box(WIDE + 0.36, 0.2, 0.2, 0, SILL + TALL + 0.1, FRONT + 0.02, PART.stone, 0.9);
  // The frame, with its lower sash thrown right up.
  for (const side of [-1, 1]) box(0.1, TALL, 0.16, side * (WIDE / 2 - 0.05), SILL + TALL / 2, 0.02, PART.paint);
  box(WIDE, 0.1, 0.16, 0, SILL + TALL - 0.05, 0.02, PART.paint);
  for (const y of [1.62, 2.42]) box(WIDE - 0.2, 0.07, 0.07, 0, SILL + y, -0.03, PART.paint);
  for (const x of [-0.37, 0.37]) box(0.045, 0.8, 0.05, x, SILL + 2.02, -0.03, PART.paint);
  // A box of flowers at either end of the sill.
  for (const side of [-1, 1]) {
    const x = side * 0.9;
    box(0.52, 0.2, 0.26, x, SILL + 0.12, FRONT + 0.2, PART.paint);
    for (let i = 0; i < 26; i++) {
      const [fx, fy, fz] = [x + (random() - 0.5) * 0.5, SILL + 0.26 + random() * 0.2, FRONT + 0.2 + (random() - 0.5) * 0.28];
      add(
        new THREE.PlaneGeometry(0.05, 0.16)
          .rotateX(random() * 1.4 - 0.7)
          .rotateY(random() * 6)
          .translate(fx, fy - 0.04, fz),
        PART.leaf,
      );
      if (i % 2) add(new THREE.IcosahedronGeometry(0.045 + random() * 0.02, 1).translate(fx, fy + 0.07, fz), PART.petal);
    }
  }
  const whole = mergeGeometries(parts)!;
  for (const part of parts) part.dispose();
  return whole;
}

export function buildLast(uniforms: Record<string, THREE.IUniform>): Last {
  const lit = { value: 1 };
  const drawn = { value: 0 };
  const stone = new THREE.Mesh(
    wall(),
    new THREE.ShaderMaterial({
      uniforms: { ...uniforms, uOn: lit },
      side: THREE.DoubleSide,
      vertexShader: /* glsl */ `attribute vec2 aPart; varying vec2 vPart; varying vec3 vN, vP, vW, vAt; void main() { vPart = aPart; vN = normal; vP = position; vW = normalize(mat3(modelMatrix) * normal); vec4 at = modelMatrix * vec4(position, 1.0); vAt = at.xyz; gl_Position = projectionMatrix * viewMatrix * at; }`,
      fragmentShader: /* glsl */ `varying vec2 vPart; varying vec3 vN, vP, vW, vAt; uniform vec3 uAir, uHigh; uniform float uOn, uStars;
${GLOBE_GLSL}
float grain(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.yzx + 33.33); return fract((p.x + p.y) * p.z); }
void main() {
  vec3 n = normalize(gl_FrontFacing ? vN : -vN), w = normalize(gl_FrontFacing ? vW : -vW);
  int part = int(vPart.x + 0.5);
  vec3 base = mix(vec3(0.5, 0.42, 0.36), vec3(0.68, 0.6, 0.5), vPart.y) * (0.88 + 0.24 * grain(floor(vP * 46.0)));
  if (part == 1) base = vec3(0.03, 0.26, 0.3);
  else if (part == 2) base = mix(vec3(0.06, 0.24, 0.04), vec3(0.2, 0.42, 0.08), vPart.y);
  else if (part == 3) base = vPart.y < 0.6 ? vec3(0.85, 0.09, 0.2) : vPart.y < 0.85 ? vec3(1.0, 0.76, 0.12) : vec3(0.95);
  // The lamp in the room, over everything that can see it.
  vec3 to = vec3(0.0, ${(SILL + TALL - 0.6).toFixed(2)}, ${(BACK - 0.4).toFixed(2)}) - vP;
  float far = length(to);
  float inside = smoothstep(${(WIDE / 2 + 0.1).toFixed(2)}, ${(WIDE / 2 - 0.02).toFixed(2)}, abs(vP.x)) * smoothstep(${(SILL - 0.2).toFixed(2)}, ${SILL.toFixed(2)}, vP.y) * smoothstep(${(SILL + TALL + 0.12).toFixed(2)}, ${(SILL + TALL).toFixed(2)}, vP.y);
  float spill = uOn * (inside * (0.35 + max(0.0, dot(n, to / far))) * 3.4 / (1.0 + far * far * 0.6) + 0.07);
  vec3 light = uHigh * (1.2 + 0.6 * w.y) + uAir * 0.6 + vec3(0.08, 0.12, 0.2) * uStars * (0.8 + 0.4 * w.y) + dayOn(vAt, w) * 1.3 + vec3(1.0, 0.72, 0.38) * spill;
  float rim = pow(1.0 - abs(dot(w, normalize(cameraPosition - vAt))), 3.0);
  gl_FragColor = vec4(base * light + rim * 0.12 * (uDay * 0.4 + vec3(0.3, 0.45, 0.8) * uStars), 1.0);
}`,
    }),
  );
  const inside = new THREE.Mesh(
    new THREE.PlaneGeometry(WIDE, TALL).translate(0, SILL + TALL / 2, BACK),
    new THREE.ShaderMaterial({
      uniforms: { ...uniforms, uOn: lit },
      vertexShader: /* glsl */ `varying vec2 vUv; varying vec3 vRay; void main() { vUv = uv; vec3 eye = (inverse(modelViewMatrix) * vec4(0.0, 0.0, 0.0, 1.0)).xyz; vRay = position - eye; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */ `varying vec2 vUv; varying vec3 vRay; uniform float uOn, uBeat; uniform vec3 uHigh;
${ROOM_GLSL}
void main() {
  vec3 ray = normalize(vRay); ray.z = -ray.z;
  vec2 size = vec2(${WIDE.toFixed(2)}, ${TALL.toFixed(2)});
  float px = fwidth(vUv.y) * size.y;
  vec3 c = room(vec3(vUv * size, 0.0), ray, size, vec4(0.0, 0.3, 0.1, 0.1), vec4(0.2, 0.1, 0.35, 0.8), uBeat, px * 1.3, 0.0);
  gl_FragColor = vec4(c * 1.35 * uOn + uHigh * 0.5, 1.0);
}`,
    }),
  );
  // It comes down behind whoever has been told good night.
  const blind = new THREE.Mesh(
    new THREE.PlaneGeometry(WIDE - 0.1, TALL).translate(0, -TALL / 2, 0),
    new THREE.ShaderMaterial({
      uniforms: { ...uniforms, uOn: lit, uDrawn: drawn },
      vertexShader: /* glsl */ `varying vec2 vUv; varying vec3 vAt, vW; void main() { vUv = uv; vW = normalize(mat3(modelMatrix) * normal); vec4 at = modelMatrix * vec4(position, 1.0); vAt = at.xyz; gl_Position = projectionMatrix * viewMatrix * at; }`,
      fragmentShader: /* glsl */ `varying vec2 vUv; varying vec3 vAt, vW; uniform vec3 uAir, uHigh; uniform float uStars, uDrawn, uOn;
${GLOBE_GLSL}
void main() {
  float slat = fract(vUv.y * 24.0 * uDrawn);
  vec3 c = vec3(0.62, 0.6, 0.52) * (0.35 + 0.65 * smoothstep(0.0, 0.5, slat)) * (uHigh * 1.4 + uAir * 0.6 + vec3(0.08, 0.12, 0.2) * uStars + dayOn(vAt, vW));
  gl_FragColor = vec4(c, 1.0);
}`,
    }),
  );
  blind.position.set(0, SILL + TALL - 0.08, BACK + 0.16);

  const light = lighting();
  const droid = buildDroid(droidWhole(), '#3f8fe8', light);
  droid.mesh.scale.setScalar(1.22);
  droid.mesh.position.set(0, SILL - 0.68 * 1.22 + 0.13, FRONT - 0.02);

  const group = new THREE.Group();
  group.add(stone, inside, blind, droid.mesh);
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
  const { lerp } = THREE.MathUtils;
  const lamp = new THREE.Vector3();
  return {
    window: group,
    spark,
    update({ beat, time, shut, size, glow }) {
      // The lamp goes, then the blind comes down, and last of all two eyes.
      const on = shut < 0 ? 1 : Math.exp(-shut * 22);
      const down = ramp(shut, 0.12, 0.5);
      const asleep = ramp(shut, 0.75, 1.05);
      lit.value = on;
      drawn.value = Math.max(0.04, down);
      blind.scale.y = drawn.value;
      const kick = Math.sin(beat * Math.PI);
      const hello = 1 - ramp(shut, 0, 0.35);
      const wave = Math.sin(time * 9) * 0.32;
      droid.pose(
        {
          body: [lerp(0.1, 0.22, asleep) + 0.03 * Math.cos(beat * Math.PI * 2), 0.06 * kick, 0.05 * kick],
          head: [lerp(-0.12, 0.42, asleep), 0.12 * Math.sin(time * 0.9), lerp(0.1 * kick, 0.12, asleep)],
          armR: [lerp(0.15, -2.75, hello), 0, lerp(0.22, 0.4 + wave, hello)],
          foreR: [lerp(-0.5, -0.25, hello), 0, 0],
          armL: [0.35, 0, -0.34],
          foreL: [-0.2, 0, 0],
          thighL: [-1.42 + 0.06 * kick, 0, 0],
          thighR: [-1.42 - 0.06 * kick, 0, 0],
          shinL: [1.15 + 0.45 * kick * hello, 0, 0],
          shinR: [1.15 - 0.45 * kick * hello, 0, 0],
          lids: 1 - asleep,
        },
        beat,
      );
      light.uLampAt.value.copy(group.localToWorld(lamp.set(0.5, SILL + TALL - 0.5, FRONT + 0.7)));
      light.uLampColor.value.setRGB(1, 0.74, 0.44).multiplyScalar(4.2 * on);
      const day = uniforms.uDay.value as THREE.Color;
      light.uLow.value.setRGB(0.1 + day.r * 0.1, 0.14 + day.g * 0.12, 0.12 + day.b * 0.12);
      light.uHighlight.value.setRGB(0.16 + day.r * 0.3, 0.2 + day.g * 0.34, 0.3 + day.b * 0.4);
      light.uEdge.value.setRGB(0.4, 0.6, 1);
      light.uEyes.value = 1.3 * (1 - 0.6 * asleep);
      spark.material.uniforms.uSize.value = size;
      spark.material.uniforms.uGlow.value = glow;
      spark.visible = glow > 0;
    },
  };
}
