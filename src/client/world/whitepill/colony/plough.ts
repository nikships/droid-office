import * as THREE from 'three';
import { FLOOR } from '../../../../shared/layout';
import { BREAK } from '../office/plan';
import { ramp, timeOfBar } from '../score';
import { AIR_GLSL, type AirUniforms } from './air';
import { seeded } from './survey';
import { RAFT, sailed, STOPPED } from './voyage';

const [HALF, LONG] = [FLOOR.maxZ, FLOOR.maxX];
const CORNER = 3.2;
/** The earth starts to turn here, and is level again before anybody steps off. */
const [CUTS, LEVEL] = [timeOfBar(15.42), timeOfBar(16.45)];
/** How high the earth stands round the bow, from 0 to 1. */
export const piled = (time: number) => ramp(time, CUTS, timeOfBar(15.8)) * (1 - ramp(time, STOPPED - 0.05, LEVEL));
/** The bow is halfway into the soil when the pieces join. Ease in its push without delaying the visible crest. */
export const pressure = (time: number) => piled(time) * ramp(time, BREAK.whole, BREAK.whole + 0.22);
const CLODS = 420;

/** Round the hull from the stern on one side, over the bow, to the stern on the other. Its bow is −z here. */
function round(s: number) {
  const side = LONG + LONG * 0.55 - CORNER;
  const bend = (CORNER * Math.PI) / 2;
  const front = (HALF - CORNER) * 2;
  const whole = side * 2 + bend * 2 + front;
  const d = Math.abs(s - 0.5) * whole;
  const hand = s < 0.5 ? -1 : 1;
  if (d < front / 2) return { x: hand * d, z: -LONG, ox: 0, oz: -1, bow: 1 };
  if (d < front / 2 + bend) {
    const a = (d - front / 2) / CORNER;
    return { x: hand * (HALF - CORNER + CORNER * Math.sin(a)), z: -LONG + CORNER - CORNER * Math.cos(a), ox: hand * Math.sin(a), oz: -Math.cos(a), bow: 1 };
  }
  const back = d - front / 2 - bend;
  return { x: hand * HALF, z: -LONG + CORNER + back, ox: hand, oz: 0, bow: 1 - 0.8 * (back / side) };
}

const LIP = /* glsl */ `
uniform float power, beat;
uniform vec2 hull;
// The lip at a spot on the hull: \`v\` runs from the hull over the crest to the field outside.
vec3 lipAt(vec2 base, vec2 out1, float bow, float v) {
  vec2 at = base + hull;
  float lumps = textureLod(noiseMap, at * 0.055, 0.0).r * 0.7 + textureLod(noiseMap, at * 0.19, 0.0).g * 0.5;
  float tall = (0.7 + 2.9 * bow * bow) * (0.35 + 1.1 * lumps) * power * (1.0 + 0.1 * beat);
  float y = tall * pow(sin(3.14159 * pow(v, 0.62)), 1.15);
  float clod = textureLod(noiseMap, at * 0.45 + out1 * v * 1.7, 0.0).b - 0.5;
  y += clod * 0.75 * power * sin(3.14159 * v);
  // It is thrown outward, so its crest hangs over the field.
  vec2 p = at + out1 * (0.1 + (1.6 + 2.6 * bow) * v + 0.42 * y);
  return vec3(p.x, y - 0.12, p.y);
}`;

/** What the raft does to the field as it runs aground: a lip of turned earth standing up round the bow, and what flies off it. */
export function buildPlough(u: AirUniforms) {
  const group = new THREE.Group();
  const uniforms = { ...u, power: { value: 0 }, beat: { value: 0 }, hull: { value: new THREE.Vector2() }, since: { value: 0 }, dug: { value: STOPPED - CUTS } };

  const [along, over] = [260, 16];
  const [base, share, index]: [number[], number[], number[]] = [[], [], []];
  for (let i = 0; i <= along; i++) {
    const { x, z, ox, oz, bow } = round(i / along);
    for (let k = 0; k <= over; k++) {
      base.push(x, z, k / over);
      share.push(ox, oz, bow);
    }
  }
  for (let i = 0; i < along; i++)
    for (let k = 0; k < over; k++) {
      const a = i * (over + 1) + k;
      index.push(a, a + 1, a + over + 1, a + 1, a + over + 2, a + over + 1);
    }
  const strip = new THREE.BufferGeometry();
  strip.setAttribute('position', new THREE.Float32BufferAttribute(base, 3));
  strip.setAttribute('share', new THREE.Float32BufferAttribute(share, 3));
  strip.setIndex(index);
  const lip = new THREE.Mesh(
    strip,
    new THREE.ShaderMaterial({
      uniforms,
      side: THREE.DoubleSide,
      vertexShader: /* glsl */ `
        ${AIR_GLSL}
        ${LIP}
        attribute vec3 share;
        varying vec3 vWorld, vN;
        varying vec2 vOver;
        void main() {
          vec2 side = vec2(-share.y, share.x);
          vWorld = lipAt(position.xy, share.xy, share.z, position.z);
          vec3 on = lipAt(position.xy, share.xy, share.z, min(position.z + 0.04, 1.0)) - lipAt(position.xy, share.xy, share.z, max(position.z - 0.04, 0.0));
          vec3 by = lipAt(position.xy + side * 0.3, share.xy, share.z, position.z) - lipAt(position.xy - side * 0.3, share.xy, share.z, position.z);
          vN = cross(by, on);
          vN *= vN.y < 0.0 && position.z > 0.5 ? -1.0 : 1.0;
          vOver = vec2(position.z, dot(position.xy + hull, side));
          gl_Position = projectionMatrix * modelViewMatrix * vec4(vWorld, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        ${AIR_GLSL}
        varying vec3 vWorld, vN;
        varying vec2 vOver;
        void main() {
          vec3 dir = normalize(vWorld - landEye);
          vec3 n = normalize(vN);
          if (dot(n, dir) > 0.0) n = -n;
          vec4 clod = texture2D(noiseMap, vec2(vOver.y * 0.33, vWorld.y * 0.42 + vOver.x * 0.8));
          vec4 crumb = texture2D(noiseMap, vec2(vOver.y * 1.5, vWorld.y * 1.9 + vOver.x));
          n = normalize(n + (vec3(clod.b, crumb.g, clod.a) - 0.5) * 1.5);
          // The hull has pressed its side of it smooth, in long scores.
          float inner = 1.0 - smoothstep(0.1, 0.34, vOver.x);
          float score = smoothstep(0.35, 0.65, texture2D(noiseMap, vec2(vOver.y * 0.03, vWorld.y * 1.4)).g);
          vec3 soil = mix(vec3(0.13, 0.05, 0.026), vec3(0.43, 0.19, 0.08), clod.g * 0.6 + crumb.a * 0.5);
          soil = mix(soil, vec3(0.3, 0.12, 0.05) * (0.6 + 0.8 * score), inner * 0.6);
          // Straw and torn roots, thickest along the crest where the crop went over with it.
          float straw = smoothstep(0.64, 0.7, texture2D(noiseMap, vec2(vOver.y * 1.1 + vWorld.y * 0.7, vWorld.y * 5.0)).r) * smoothstep(0.12, 0.3, vOver.x);
          soil = mix(soil, vec3(0.95, 0.62, 0.22), straw * 0.85);
          vec3 c = soil * lit(n, vWorld, 1.0);
          float rim = pow(1.0 - abs(dot(n, dir)), 3.0) * pow(max(-dir.z, 0.0), 2.0);
          c += vec3(1.0, 0.55, 0.2) * rim * 0.7;
          gl_FragColor = vec4(throughAir(c, vWorld), 1.0);
        }`,
    }),
  );

  const random = seeded(1612);
  const lump = new THREE.IcosahedronGeometry(1, 1);
  const flung = new THREE.InstancedBufferGeometry();
  flung.setAttribute('position', lump.getAttribute('position'));
  flung.setAttribute('normal', lump.getAttribute('normal'));
  const [from, seed]: [number[], number[]] = [[], []];
  for (let i = 0; i < CLODS; i++) {
    const near = random();
    const { x, z, ox, oz } = round(0.5 + (near < 0.5 ? -1 : 1) * 0.5 * Math.abs(near * 2 - 1) ** 1.25);
    from.push(x, z, ox, oz);
    seed.push(random(), random(), random(), random());
  }
  flung.setAttribute('from', new THREE.InstancedBufferAttribute(new Float32Array(from), 4));
  flung.setAttribute('seed', new THREE.InstancedBufferAttribute(new Float32Array(seed), 4));
  flung.instanceCount = CLODS;
  const clods = new THREE.Mesh(
    flung,
    new THREE.ShaderMaterial({
      uniforms,
      vertexShader: /* glsl */ `
        ${AIR_GLSL}
        attribute vec4 from, seed;
        uniform vec2 hull;
        uniform float since, dug;
        varying vec3 vWorld, vN, vTone;
        mat3 about(vec3 a, float t) {
          float c = cos(t), s = sin(t), k = 1.0 - c;
          return mat3(k * a.x * a.x + c, k * a.x * a.y + s * a.z, k * a.x * a.z - s * a.y, k * a.x * a.y - s * a.z, k * a.y * a.y + c, k * a.y * a.z + s * a.x, k * a.x * a.z + s * a.y, k * a.y * a.z - s * a.x, k * a.z * a.z + c);
        }
        void main() {
          float life = 1.1 + 0.8 * seed.w;
          float turn = since / life + seed.x;
          float age = fract(turn) * life, born = since - age;
          float again = fract(seed.y + floor(turn) * 0.618);
          float sheaf = step(0.62, seed.z);
          vec2 p = from.xy + hull + from.zw * (0.8 + (2.5 + 5.0 * again) * age);
          float y = 1.0 + (4.5 + 5.5 * fract(again * 7.0)) * age - 6.2 * age * age;
          vec3 size = mix(vec3(0.1 + 0.34 * again * again), vec3(0.035, 0.42, 0.035), sheaf) * (0.75 + 0.5 * fract(seed.w * 9.0));
          size *= step(0.0, born) * step(born, dug) * step(-0.4, y) * smoothstep(0.0, 0.12, age);
          mat3 spin = about(normalize(seed.xyz - 0.5 + 1e-3), age * (4.0 + 9.0 * seed.y) + seed.x * 6.0);
          float dent = 0.78 + 0.4 * fract(sin(dot(position.xyz, vec3(12.9, 78.2, 37.7)) + seed.x * 40.0) * 4375.5);
          vWorld = vec3(p.x, y, p.y) + spin * (position * size * mix(dent, 1.0, sheaf));
          vN = spin * normal;
          vTone = mix(mix(vec3(0.19, 0.075, 0.035), vec3(0.42, 0.19, 0.085), again), vec3(0.92, 0.6, 0.2), sheaf);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(vWorld, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        ${AIR_GLSL}
        varying vec3 vWorld, vN, vTone;
        void main() { gl_FragColor = vec4(throughAir(vTone * lit(normalize(vN), vWorld, 1.0), vWorld), 1.0); }`,
    }),
  );
  for (const mesh of [lip, clods]) {
    mesh.frustumCulled = false;
    group.add(mesh);
  }
  return {
    group,
    update(time: number, kick: number, soft: boolean) {
      group.visible = time > CUTS && time < LEVEL;
      uniforms.power.value = piled(time) * (soft ? 0.55 : 1);
      uniforms.beat.value = kick;
      uniforms.hull.value.set(RAFT.x, RAFT.z - sailed(time).gone);
      uniforms.since.value = time - CUTS;
    },
  };
}
