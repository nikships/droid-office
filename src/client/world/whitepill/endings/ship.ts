import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { distances, distanceTexture, typeface } from '../paper/glyphs';
import type { Swell } from './ride';

export const DECK = { width: 94, depth: 56, height: 6, ring: 14 } as const;
export const NAME = 'OF COURSE I STILL LOVE YOU';
const TEXT = { inner: 16.6, outer: 22.6, half: 1.3, width: 4096, height: 256 } as const;
export const LEG = { pivot: 3.7, length: 9.6, radius: 1.78, open: 1.968, brace: 10.5 } as const;
/** The door in the side of the booster: metres over the deck to its sill and its top, and how far round it goes to each side. */
export const HATCH = { sill: 4.2, top: 9.4, round: 1.7, radius: 1.86 } as const;
/** Everybody who can throw a shadow on the deck. */
export const STANDS = 12;
const PUFFS = 96;
/** Engine bells end this far above the feet. */
const NOZZLE = 1.5;

export type LandingPose = {
  /** Feet above the deck, in metres. */
  height: number;
  /** Offset from the middle of the deck while it is still coming down. */
  drift: readonly [x: number, z: number];
  /** Radians it leans over on its way in, about x and z. */
  tilt: readonly [x: number, z: number];
  /** Which way its door faces, as 0 is +z. */
  yaw: number;
  /** Engine, 0 to 1. */
  burn: number;
  /** Its light from far up, before the fire itself reaches the deck. */
  glare: number;
  /** Landing legs, 0 folded to 1 down. */
  legs: number;
  /** Metres that the legs give under the weight. */
  gives: number;
  /** Seconds since the exhaust first struck the deck; negative before. */
  steam: number;
  /** The glow that stays inside the steam. */
  ember: number;
  /** Red-hot metal, 0 to 1. */
  heat: number;
  /** The door: 0 shut, 1 open on the morning behind it. */
  hatch: number;
  /** Lamps along the deck. */
  lamps: number;
  /** How the sea has the ship. */
  swell: Swell;
  time: number;
};

const noiseChunk = /* glsl */ `
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + 1.0), f.x), f.y);
}
float fbm(vec2 p) { return noise(p) * 0.5 + noise(p * 2.1 + 7.0) * 0.27 + noise(p * 4.3 + 3.0) * 0.15 + noise(p * 8.7) * 0.08; }`;

const lightChunk = /* glsl */ `
uniform vec4 uFlame, uDoor;
uniform float uEmber, uLamps, uGlare;
vec3 arriving(vec3 p, vec3 n, float wrap, float open) {
  vec3 c = vec3(0.016, 0.021, 0.040) * (0.75 + 0.25 * n.y);
  c += vec3(0.085, 0.120, 0.210) * max(dot(n, normalize(vec3(0.45, 0.55, -0.70))), 0.0);
  vec3 to = uFlame.xyz - p;
  float d = length(to);
  float faces = max((dot(n, to / d) + wrap) / (1.0 + wrap), 0.0) * open;
  c += vec3(1.0, 0.47, 0.17) * uFlame.w * 30.0 * faces / (16.0 + d * d * 0.16) + vec3(1.0, 0.56, 0.26) * uGlare * faces;
  if (uDoor.w > 0.0) {
    to = uDoor.xyz - p;
    d = length(to);
    c += vec3(1.0, 0.72, 0.36) * uDoor.w * 20.0 * max((dot(n, to / d) + wrap) / (1.0 + wrap), 0.0) / (14.0 + d * d * 0.35);
  }
  to = vec3(0.0, ${DECK.height + 3}.0, 0.0) - p;
  d = length(to);
  c += vec3(1.0, 0.60, 0.30) * uEmber * 26.0 * max((dot(n, to / d) + 0.35) / 1.35, 0.0) / (12.0 + d * d * 0.085);
  for (int i = 0; i < 4; i++) {
    vec3 lamp = vec3(i < 2 ? -38.0 : 38.0, ${DECK.height + 9}.0, i % 2 == 0 ? -23.0 : 23.0);
    to = lamp - p;
    d = length(to);
    c += vec3(1.0, 0.80, 0.56) * uLamps * 150.0 * max(dot(n, to / d), 0.0) / (60.0 + d * d);
  }
  return c;
}`;

/** One merged solid; vertex colour carries the paint and its alpha how much it shines on its own. */
function solids() {
  const parts: THREE.BufferGeometry[] = [];
  const paint = new THREE.Color();
  const add = (geometry: THREE.BufferGeometry, colour: string, glow = 0) => {
    const plain = geometry.index ? geometry.toNonIndexed() : geometry;
    paint.set(colour);
    const count = plain.getAttribute('position').count;
    const colours = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) colours.set([paint.r, paint.g, paint.b, glow], i * 4);
    plain.setAttribute('tone', new THREE.BufferAttribute(colours, 4));
    plain.deleteAttribute('uv');
    parts.push(plain);
  };
  const done = () => {
    const merged = mergeGeometries(parts);
    for (const part of parts) part.dispose();
    return merged;
  };
  return { add, done };
}
const box = (w: number, h: number, d: number, x: number, y: number, z: number) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);

export function vessel() {
  const { add, done } = solids();
  const { width: w, depth: d, height: top } = DECK;
  add(box(w - 14, 7, d - 20, 0, top - 4.6, 0), '#1b222c');
  add(box(w, 1.5, d, 0, top - 0.85, 0), '#28313c');
  for (const x of [-1, 1]) {
    add(box(0.4, 0.9, d, x * (w / 2 - 0.2), top + 0.35, 0), '#c8b07a');
    // Thrusters that hold the ship still, one at each corner.
    for (const z of [-1, 1]) {
      add(new THREE.CylinderGeometry(1.25, 1.25, 3.4, 16).translate(x * (w / 2 - 3), top + 1.7, z * (d / 2 - 3)), '#d8d2c4');
      add(new THREE.CylinderGeometry(0.5, 0.5, 9, 12).translate(x * (w / 2 - 3), top - 5, z * (d / 2 - 3)), '#3b444f');
      add(new THREE.CylinderGeometry(0.09, 0.13, 9, 8).translate(x * 38, top + 4.5, z * 23), '#59636e');
      add(new THREE.SphereGeometry(0.42, 12, 8).translate(x * 38, top + 9.1, z * 23), '#ffd9a0', 1);
    }
    add(box(0.8, 5.4, 26, x * 40, top + 2.7, 0), '#3a4450');
    for (let k = 0; k < 6; k++) add(box(0.5, 5.4, 0.35, x * 39.4, top + 2.7, -12 + k * 4.8), '#56616d');
    add(box(2.6, 2.7, 6.2, x * 43.6, top + 1.4, -8), '#b9beb9');
    add(box(2.6, 2.7, 6.2, x * 43.6, top + 1.4, 0), x > 0 ? '#c4141c' : '#12325f');
    add(box(2.4, 2.2, 4.4, x * 43.6, top + 1.15, 8), '#8e979a');
    add(new THREE.SphereGeometry(1.35, 24, 14).translate(x * 43.6, top + 4, -8), '#efe9dc');
  }
  for (const z of [-1, 1]) {
    for (let k = 0; k < 21; k++) add(box(0.07, 1.05, 0.07, -44 + k * 4.4, top + 0.52, z * (d / 2 - 0.3)), k % 2 ? '#c8b07a' : '#d8d2c4');
    for (const y of [0.55, 1.02]) add(box(w - 5.6, 0.035, 0.035, 0, top + y, z * (d / 2 - 0.3)), '#8d8a84');
  }
  for (const z of [-1, 1]) for (let k = 0; k < 25; k++) add(new THREE.SphereGeometry(0.13, 8, 6).translate(-45 + k * 3.75, top + 0.18, z * (d / 2 - 0.45)), '#ffbf74', 0.75);
  return done();
}

export function stage() {
  const { add, done } = solids();
  const white = '#f1eee6';
  const black = '#15161a';
  add(new THREE.CylinderGeometry(1.85, 1.85, 35.6, 64, 1, true).translate(0, 20.9, 0), white);
  add(new THREE.CylinderGeometry(1.85, 1.85, 6.4, 64, 1, true).translate(0, 41.9, 0), black);
  add(new THREE.CylinderGeometry(1.62, 1.85, 0.4, 64).translate(0, 45.3, 0), '#24252b');
  add(new THREE.CylinderGeometry(1.9, 1.78, 1.6, 48).translate(0, 3.1, 0), '#2a2624');
  // It stops short of the door.
  add(box(0.42, 28, 0.24, 0, 24, 1.88), '#d9d5cb');
  add(box(0.3, 34, 0.2, 0, 21, -1.88), '#d9d5cb');
  add(new THREE.TorusGeometry(1.87, 0.05, 6, 64).rotateX(Math.PI / 2).translate(0, 38.7, 0), '#8f8c86');
  add(new THREE.TorusGeometry(1.86, 0.035, 6, 64).rotateX(Math.PI / 2).translate(0, 22, 0), '#c9c5bb');
  const bell = () => new THREE.LatheGeometry([new THREE.Vector2(0.17, 1.1), new THREE.Vector2(0.24, 0.8), new THREE.Vector2(0.38, 0.4), new THREE.Vector2(0.47, 0)], 20);
  for (let k = 0; k < 9; k++) {
    const a = (k / 8) * Math.PI * 2;
    add(bell().translate(k === 8 ? 0 : Math.cos(a) * 1.2, NOZZLE, k === 8 ? 0 : Math.sin(a) * 1.2), '#7b6a5d');
  }
  // Grid fins: titanium lattices held out level, the way they are flown.
  for (let k = 0; k < 4; k++) {
    const turn = new THREE.Matrix4().makeRotationY((k / 4) * Math.PI * 2 + Math.PI / 4);
    const bar = (w: number, h: number, d: number, x: number, z: number) => add(box(w, h, d, x, 40.4, z).applyMatrix4(turn), '#77706a');
    bar(0.6, 0.26, 0.3, 2, 0);
    for (let i = 0; i <= 5; i++) {
      bar(1.7, 0.3, 0.05, 3.1, -0.75 + i * 0.3);
      bar(0.05, 0.3, 1.55, 2.25 + i * 0.34, 0);
    }
  }
  return done();
}

export function legs() {
  const { add, done } = solids();
  const shape = new THREE.Shape([new THREE.Vector2(-0.62, 0), new THREE.Vector2(0.62, 0), new THREE.Vector2(0.5, 4), new THREE.Vector2(0.2, LEG.length - 0.4), new THREE.Vector2(-0.2, LEG.length - 0.4), new THREE.Vector2(-0.5, 4)]);
  add(new THREE.ExtrudeGeometry(shape, { depth: 0.24, bevelEnabled: true, bevelThickness: 0.05, bevelSize: 0.05, bevelSegments: 2 }).translate(0, 0, -0.1), '#1d1e23');
  add(new THREE.CylinderGeometry(0.52, 0.52, 0.2, 20).rotateX(LEG.open).translate(0, LEG.length - 0.08, -0.04), '#3a3b40');
  return done();
}

function puffs() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  let seed = 7;
  const random = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  // Many soft lobes, brighter on top, thick in the middle and torn at the edge.
  ctx.globalCompositeOperation = 'lighter';
  for (let k = 0; k < 170; k++) {
    const a = random() * Math.PI * 2;
    const r = Math.sqrt(random()) * 78;
    const x = size / 2 + Math.cos(a) * r;
    const y = size / 2 + Math.sin(a) * r;
    const wide = 10 + 34 * random() * (1 - r / 110);
    const blob = ctx.createRadialGradient(x, y - wide * 0.2, 0, x, y, wide);
    const strength = 0.05 + 0.1 * random();
    blob.addColorStop(0, `rgba(255,255,255,${strength})`);
    blob.addColorStop(0.55, `rgba(255,255,255,${strength * 0.45})`);
    blob.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = blob;
    ctx.fillRect(0, 0, size, size);
  }
  return new THREE.CanvasTexture(canvas);
}

async function stencil() {
  const family = await typeface();
  const { width, height } = TEXT;
  const canvas = document.createElement('canvas');
  Object.assign(canvas, { width, height });
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.font = `800 ${height * 0.96}px ${family}`;
  ctx.textBaseline = 'alphabetic';
  const gap = 15;
  const advances = [...NAME].map((c) => (c === ' ' ? height * 0.34 : ctx.measureText(c).width + gap));
  const total = advances.reduce((a, b) => a + b, 0);
  ctx.setTransform(width / total, 0, 0, 1, 0, 0);
  let x = gap / 2;
  for (const [i, letter] of [...NAME].entries()) {
    ctx.fillText(letter, x, height * 0.85);
    // The bridges that hold a stencil's islands in place.
    if ('OCSUR'.includes(letter)) ctx.clearRect(x + (advances[i] - gap) * (letter === 'R' ? 0.4 : 0.5) - 7, 0, 14, height);
    x += advances[i];
  }
  return distanceTexture(await distances(ctx), width, height, 24);
}

/** The drone ship, the booster that lands on it, its fire and the steam. The deck's middle is the group's origin at sea level. */
export async function makeLanding() {
  const text = await stencil();
  const puff = puffs();
  const uniforms = {
    uFlame: { value: new THREE.Vector4() },
    uEmber: { value: 0 },
    uLamps: { value: 1 },
    uTime: { value: 0 },
    uSteam: { value: -1 },
    uBurn: { value: 0 },
    uLong: { value: 30 },
    uGlare: { value: 0 },
    uHeat: { value: 0 },
    /** Where the light of the open door comes from, and how much of it. */
    uDoor: { value: new THREE.Vector4() },
    uStands: { value: Array.from({ length: STANDS }, () => new THREE.Vector4(0, -99, 0, 0)) },
    uSwirl: { value: 1 },
    tName: { value: text },
    tPuff: { value: puff },
  };
  const hull = new THREE.ShaderMaterial({
    uniforms,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
attribute vec4 tone;
varying vec3 vWorld, vNormal, vLocal;
varying vec4 vTone;
uniform mat4 uBase;
void main() {
  vec4 p = modelMatrix * vec4(position, 1.0);
  vWorld = (uBase * p).xyz;
  vNormal = mat3(uBase) * mat3(modelMatrix) * normal;
  vLocal = position; vTone = tone;
  gl_Position = projectionMatrix * viewMatrix * p;
}`,
    fragmentShader: /* glsl */ `
varying vec3 vWorld, vNormal, vLocal;
varying vec4 vTone;
uniform float uSoot, uHeat;
uniform vec3 uEye;
${noiseChunk}
${lightChunk}
void main() {
  vec3 n = normalize(vNormal), view = normalize(uEye - vWorld);
  if (dot(n, view) < 0.0) n = -n;
  vec3 colour = vTone.rgb;
  float shine = 0.25;
  if (uSoot > 0.5) {
    float turn = atan(vLocal.x, vLocal.z);
    float streak = fbm(vec2(turn * 9.0, vLocal.y * 0.16)) * 0.7 + 0.3 * noise(vec2(turn * 40.0, vLocal.y * 0.5));
    float soot = smoothstep(21.0, 3.0, vLocal.y + streak * 15.0 - 5.0);
    colour *= mix(vec3(1.0), vec3(0.20, 0.17, 0.15), soot * 0.42);
    // The same capsule that is on the jukebox, painted on the black interstage.
    vec2 m = vec2(turn - 0.55, (vLocal.y - 41.9) / 1.85);
    m.y -= clamp(m.y, -0.62, 0.62);
    float mark = length(m) - 0.36;
    if (length(vLocal.xz) > 1.8 && vLocal.y > 38.8) colour = mix(colour, vec3(0.92, 0.89, 0.82), smoothstep(0.015, -0.015, mark));
    shine = 0.5 * (1.0 - soot);
  }
  vec3 c = colour * arriving(vWorld, n, 0.12, 1.0);
  if (uSoot > 0.5) {
    // Floodlights at the deck's front corners, and the engine's own light climbing the hull.
    float up = vWorld.y - ${DECK.height}.0;
    float left = max(dot(n, normalize(vec3(-0.62, -0.12, 0.78))), 0.0), right = max(dot(n, normalize(vec3(0.80, -0.12, 0.60))), 0.0);
    c += colour * vec3(1.0, 0.965, 0.91) * min(uLamps, 1.0) * (left * 0.5 + right * 0.2) * (1.0 - 0.42 * smoothstep(8.0, 48.0, up));
    c += colour * vec3(1.0, 0.60, 0.30) * uFlame.w * 1.3 * exp(-max(vLocal.y - 1.0, 0.0) * 0.075) * (0.55 + 0.45 * max(n.z, 0.0));
  }
  vec3 half1 = normalize(view + normalize(uFlame.xyz - vWorld));
  c += vec3(1.0, 0.55, 0.25) * uFlame.w * shine * pow(max(dot(n, half1), 0.0), 40.0) * 0.8 / (1.0 + distance(uFlame.xyz, vWorld) * 0.03);
  c += vec3(0.05, 0.075, 0.14) * pow(1.0 - max(dot(n, view), 0.0), 4.0) * (0.5 + shine);
  c += vTone.rgb * vTone.a * 5.0 * uLamps;
  if (uSoot > 0.5) c += vec3(1.7, 0.3, 0.05) * uHeat * smoothstep(3.6, 1.3, vLocal.y) * (0.75 + 0.25 * noise(vLocal.xz * 4.0));
  gl_FragColor = vec4(c, 1.0);
}`,
  });
  // Shading happens in the ship's own space, so the ship can be stood anywhere.
  const unbase = new THREE.Matrix4();
  const eye = new THREE.Vector3();
  Object.assign(hull.uniforms, { uBase: { value: unbase }, uSoot: { value: 0 }, uEye: { value: eye } });
  const rocketHull = hull.clone();
  rocketHull.uniforms = { ...hull.uniforms, uSoot: { value: 1 } };

  const group = new THREE.Group();
  const ship = new THREE.Mesh(vessel(), hull);
  const deck = new THREE.Mesh(
    new THREE.PlaneGeometry(DECK.width, DECK.depth).rotateX(-Math.PI / 2).translate(0, DECK.height + 0.02, 0),
    new THREE.ShaderMaterial({
      uniforms: hull.uniforms,
      vertexShader: `varying vec3 vWorld; uniform mat4 uBase; void main() { vec4 p = modelMatrix * vec4(position, 1.0); vWorld = (uBase * p).xyz; gl_Position = projectionMatrix * viewMatrix * p; }`,
      fragmentShader: /* glsl */ `
varying vec3 vWorld;
uniform sampler2D tName;
uniform vec3 uEye;
uniform float uSteam;
uniform vec4 uStands[${STANDS}];
${noiseChunk}
${lightChunk}
// Everybody on the deck stands between it and the fire: how much of that gets past them to here.
float shaded(vec3 p) {
  float open = 1.0;
  vec3 to = uFlame.xyz - p;
  float level = max(length(to.xz), 0.001);
  vec2 way = to.xz / level;
  for (int i = 0; i < ${STANDS}; i++) {
    vec4 one = uStands[i];
    if (one.y < -50.0) continue;
    vec2 off = one.xz - p.xz;
    float along = dot(off, way);
    if (along < -0.25 || along > level) continue;
    float high = p.y + along * to.y / level, aside = abs(off.x * way.y - off.y * way.x);
    float soft = 0.05 + along * 0.05;
    open *= 1.0 - (1.0 - smoothstep(0.26 - soft, 0.26 + soft, aside)) * smoothstep(one.y - 0.12 - soft, one.y + soft, high) * (1.0 - smoothstep(one.y + one.w - soft, one.y + one.w + soft, high)) * 0.92;
  }
  return open;
}
float line(float d, float w) { return clamp(0.5 + (w - abs(d)) / max(fwidth(d), 1e-4), 0.0, 1.0); }
void main() {
  vec2 p = vWorld.xz;
  float r = length(p), turn = atan(p.x, p.y);
  vec2 plate = abs(fract(p / vec2(6.2, 4.7)) - 0.5) * vec2(6.2, 4.7);
  float seam = max(line(plate.x - 3.1, 0.035), line(plate.y - 2.35, 0.035));
  float grime = fbm(p * 0.33), grit = noise(p * 5.0) * 0.6 + noise(p * 13.0) * 0.4;
  vec3 colour = mix(vec3(0.060, 0.072, 0.088), vec3(0.115, 0.125, 0.135), grime) * (0.86 + 0.28 * grit);
  colour = mix(colour, vec3(0.16, 0.085, 0.045), smoothstep(0.62, 0.84, fbm(p * 0.7 + 31.0)) * 0.5);
  colour *= 1.0 - 0.45 * seam;
  float wear = fbm(p * 1.25 + 11.0) * 0.6 + grit * 0.4;
  float kept = smoothstep(0.24, 0.40, wear);
  float paint = max(line(r - ${DECK.ring}.0, 0.42), line(r - 11.9, 0.14));
  paint = max(paint, line(r - 4.2, 0.2) * 0.9);
  vec2 q = abs(p);
  paint = max(paint, max(line(q.x - q.y, 0.42) * step(1.2, r) * step(r, 3.2), 0.0));
  paint = max(paint, max(line(q.x - 45.4, 0.22) * step(q.y, 26.6), line(q.y - 26.4, 0.22) * step(q.x, 45.6)));
  float s = turn / ${(2 * TEXT.half).toFixed(3)} + 0.5;
  float v = (${TEXT.outer} - r) / ${(TEXT.outer - TEXT.inner).toFixed(2)};
  float name = 0.0;
  if (s > 0.0 && s < 1.0 && v > 0.0 && v < 1.0) {
    float d = (texture2D(tName, vec2(s, v)).r - 0.5) * 48.0;
    // Worn through where boots and hoses drag, but never so far that a letter is lost.
    d -= smoothstep(0.42, 0.20, wear) * 5.0;
    name = clamp(0.5 + d / max(fwidth(d), 1e-3), 0.0, 1.0) * (0.80 + 0.20 * kept);
  }
  float cover = max(paint * (0.35 + 0.65 * kept), name);
  float soot = exp(-pow(r / 9.5, 2.0)) * 0.75 + 0.35 * exp(-abs(r - 12.0) / 5.0) * smoothstep(0.35, 0.7, fbm(vec2(turn * 5.0, r * 0.22)));
  colour = mix(colour, vec3(0.88, 0.85, 0.78), cover);
  colour *= 1.0 - soot * (1.0 - 0.75 * name);
  vec3 bump = normalize(vec3((noise(p * 2.2) - 0.5) * 0.10 + (grit - 0.5) * 0.08, 1.0, (noise(p * 2.2 + 40.0) - 0.5) * 0.10));
  vec3 view = normalize(uEye - vWorld);
  float open = shaded(vWorld);
  vec3 c = colour * arriving(vWorld, bump, 0.0, open);
  // Sea water on steel: the deck carries a long soft streak of the fire and the lamps.
  float wet = 0.35 + 0.65 * smoothstep(0.35, 0.65, fbm(p * 0.16 + 5.0));
  vec3 mirror = reflect(-view, bump);
  vec3 fire = normalize(uFlame.xyz - vWorld), ember = normalize(vec3(0.0, ${DECK.height + 4}.0, 0.0) - vWorld);
  c += vec3(1.0, 0.50, 0.20) * wet * ((uFlame.w * 0.55 + uGlare * 0.4) * open * pow(max(dot(mirror, fire), 0.0), 26.0) + uEmber * pow(max(dot(mirror, ember), 0.0), 14.0) * 0.10);
  if (uDoor.w > 0.0) c += vec3(1.0, 0.72, 0.36) * wet * uDoor.w * pow(max(dot(mirror, normalize(uDoor.xyz - vWorld)), 0.0), 18.0) * 0.6;
  gl_FragColor = vec4(c, 1.0);
}`,
    }),
  );
  const rocket = new THREE.Group();
  const body = new THREE.Mesh(stage(), rocketHull);
  rocket.add(body);
  const leg = legs();
  const pole = solids();
  pole.add(new THREE.CylinderGeometry(0.12, 0.16, 1, 12).translate(0, 0.5, 0), '#8d8a84');
  const strut = pole.done();
  const feet = Array.from({ length: 4 }, (_, k) => {
    const arm = new THREE.Group();
    arm.rotation.y = (k / 4) * Math.PI * 2 + Math.PI / 4;
    const blade = new THREE.Mesh(leg, hull);
    blade.position.set(0, LEG.pivot, LEG.radius);
    const brace = new THREE.Mesh(strut, hull);
    brace.position.set(0, LEG.brace, LEG.radius);
    arm.add(blade, brace);
    rocket.add(arm);
    return { blade, brace };
  });

  const fire = new THREE.Mesh(
    new THREE.PlaneGeometry(2, 1, 1, 1).translate(0, -0.5, 0),
    new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
varying vec2 vAt;
uniform float uLong;
void main() {
  vAt = vec2(position.x, -position.y);
  vec3 at = (modelMatrix * vec4(0, ${NOZZLE.toFixed(2)} + 0.3, 0, 1)).xyz;
  vec3 to = cameraPosition - at;
  vec3 side = normalize(cross(vec3(0, 1, 0), to));
  // Looking up the plume it still has width, so it leans to face the eye.
  vec3 p = at + side * position.x * 8.0 + vec3(0, position.y * uLong, 0);
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`,
      fragmentShader: /* glsl */ `
varying vec2 vAt;
uniform float uTime, uBurn, uSwirl;
${noiseChunk}
void main() {
  // Multisampling reads a little past the edge, where pow() of a negative would be NaN.
  float y = clamp(vAt.y, 0.0, 1.0);
  float rough = fbm(vec2(vAt.x * 3.0, y * 5.0 - uTime * 9.0 * uSwirl)) - 0.5;
  float x = vAt.x + rough * 0.24 * y;
  float wide = 0.13 + 0.40 * pow(y, 0.62);
  float core = exp(-pow(x / (wide * 0.42), 2.0)), body = exp(-pow(x / wide, 2.0) * 1.6);
  float fall = pow(1.0 - y, 1.35);
  float beads = 1.0 + 0.55 * exp(-y * 7.0) * cos(y * 62.0 - 0.6);
  float lick = 0.72 + 0.56 * fbm(vec2(vAt.x * 5.0 + 9.0, y * 7.0 - uTime * 13.0 * uSwirl));
  vec3 c = vec3(1.0, 0.86, 0.66) * core * beads * 5.5 * pow(1.0 - y, 2.0) + vec3(1.0, 0.36, 0.09) * body * lick * 1.9 * fall;
  gl_FragColor = vec4(c * uBurn * smoothstep(1.0, 0.82, abs(vAt.x)) * smoothstep(0.0, 0.012, y), 1.0);
}`,
    }),
  );
  rocket.add(fire);

  const cloud = new THREE.InstancedBufferGeometry();
  cloud.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0]), 3));
  cloud.setIndex([0, 1, 2, 2, 1, 3]);
  cloud.setAttribute(
    'seed',
    new THREE.InstancedBufferAttribute(
      Float32Array.from({ length: PUFFS }, (_, i) => i),
      1,
    ),
  );
  cloud.instanceCount = PUFFS;
  const steam = new THREE.Mesh(
    cloud,
    new THREE.ShaderMaterial({
      uniforms: hull.uniforms,
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
attribute float seed;
uniform float uSteam, uSwirl;
uniform mat4 uBase;
varying vec2 vUv;
varying vec3 vWorld, vLit;
varying float vThick, vFar;
${lightChunk}
float hash(float n) { return fract(sin(n * 91.3458) * 47453.5453); }
void main() {
  float born = seed / ${PUFFS}.0 * 1.75;
  float age = uSteam - born;
  float a = seed * 2.39996 + hash(seed) * 0.7;
  float push = 1.0 - exp(-max(age, 0.0) * 1.15);
  float reach = (13.0 + 27.0 * hash(seed + 3.0)) * push + 1.4 * max(age, 0.0);
  float size = 2.0 + 5.4 * sqrt(max(age, 0.0)) * (0.7 + 0.6 * hash(seed + 5.0));
  vec3 at = vec3(sin(a) * reach, ${DECK.height}.0 + size * 0.42 + max(age, 0.0) * (0.5 + 1.3 * hash(seed + 9.0)), cos(a) * reach * 0.86);
  at.x += max(age, 0.0) * 0.5;
  float front = smoothstep(0.1, 0.65, cos(a)) * smoothstep(5.0, 13.0, reach);
  // The side that carries the ship's name clears first.
  vThick = smoothstep(0.0, 0.22, age) * exp(-max(age - 0.7, 0.0) * 0.20) * (1.0 - front * smoothstep(1.0, 2.6, age) * 0.94);
  float spin = hash(seed + 7.0) * 6.28 + (hash(seed + 8.0) - 0.5) * 0.5 * age * uSwirl;
  vUv = mat2(cos(spin), -sin(spin), sin(spin), cos(spin)) * position.xy * 0.5 + 0.5;
  vec3 base = (inverse(uBase) * vec4(at, 1.0)).xyz;
  vec4 view = viewMatrix * vec4(base, 1.0);
  vec4 up = viewMatrix * vec4(0, 1, 0, 0);
  view.xyz += vec3(position.xy * size, 0.0);
  vWorld = at + vec3(0, position.y * size * up.y, 0);
  vFar = reach;
  vLit = arriving(vWorld, vec3(0, 1, 0), 1.0, 1.0);
  // Nobody has a puff of it burst flat in their face.
  vThick *= smoothstep(1.0, 7.0, -view.z);
  if (vThick <= 0.004) view.xyz = vec3(0, 0, 10);
  gl_Position = projectionMatrix * view;
}`,
      fragmentShader: /* glsl */ `
varying vec2 vUv;
varying vec3 vWorld, vLit;
varying float vThick, vFar;
uniform sampler2D tPuff;
${lightChunk}
void main() {
  float body = texture2D(tPuff, vUv).a;
  float a = smoothstep(0.03, 0.9, body) * vThick * 0.62 * smoothstep(${DECK.height - 1}.0, ${DECK.height + 2.6}, vWorld.y);
  if (a < 0.003) discard;
  float heat = exp(-vFar * 0.075);
  vec3 c = vec3(0.024, 0.030, 0.052) * (0.6 + 0.7 * body) + vLit * 0.32;
  c += vec3(1.0, 0.52, 0.22) * (uFlame.w * 1.5 + uEmber * 3.0) * heat * (0.45 + 0.75 * body);
  gl_FragColor = vec4(c, a);
}`,
    }),
  );
  // The doorway: a sheet of morning on the hull, a door that slides up off it, and the light it throws out over the deck.
  const curved = (r: number, extra: number) => new THREE.CylinderGeometry(r, r, HATCH.top - HATCH.sill + extra, 24, 1, true, -HATCH.round / 2 - extra / 2, HATCH.round + extra).translate(0, (HATCH.top + HATCH.sill) / 2, 0);
  // Whoever goes in through it looks down on the engines for a moment, so there is sun on those as well.
  const floor = new THREE.CircleGeometry(1.84, 32).rotateX(-Math.PI / 2).translate(0, 3.94, 0);
  const sun = floor.getAttribute('uv');
  for (let i = 0; i < sun.count; i++) sun.setXY(i, 0.5, 0.457);
  const morning = new THREE.Mesh(
    mergeGeometries([curved(HATCH.radius + 0.015, 0), floor]),
    new THREE.ShaderMaterial({
      uniforms,
      side: THREE.DoubleSide,
      vertexShader: 'varying vec2 vAt; void main() { vAt = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `varying vec2 vAt; uniform vec4 uDoor; uniform float uTime;
void main() {
  // Wheat to the horizon, and the sun just over it.
  vec2 at = (vAt - vec2(0.5, 0.36)) * vec2(1.0, 1.65);
  float up = at.y;
  vec3 sky = mix(vec3(1.5, 0.74, 0.3), vec3(0.42, 0.62, 0.78), smoothstep(0.0, 1.3, up));
  vec3 land = mix(vec3(1.15, 0.52, 0.12), vec3(0.34, 0.13, 0.03), smoothstep(0.0, -0.8, up)) * (0.86 + 0.14 * sin(vAt.x * 60.0 / (0.25 - up)));
  float d = length(at - vec2(0.0, 0.16));
  vec3 c = mix(land, sky, smoothstep(-0.01, 0.01, up)) + vec3(4.2, 2.7, 1.2) * smoothstep(0.11, 0.095, d) + vec3(1.5, 0.75, 0.28) * exp(-d * 4.2);
  // Its corners are round, and it is lit all the way round the edge.
  vec2 q = abs((vAt - 0.5) * vec2(3.16, 5.2)) - vec2(1.58, 2.6) + 0.7;
  float edge = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - 0.7;
  if (edge > 0.0) discard;
  c += vec3(2.6, 1.7, 0.8) * smoothstep(-0.14, -0.03, edge);
  gl_FragColor = vec4(c * (0.2 + 0.9 * uDoor.w), 1.0);
}`,
    }),
  );
  const lid = solids();
  lid.add(curved(HATCH.radius + 0.05, 0.16), '#e6e1d6');
  lid.add(box(0.9, 0.08, 0.1, 0, HATCH.sill + 0.7, HATCH.radius + 0.1), '#c4141c');
  const door = new THREE.Mesh(lid.done(), rocketHull);
  const rays = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1).translate(0, 0, 0),
    new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      vertexShader: `varying vec2 vAt; void main() { vAt = position.xy * 2.0; vec4 view = viewMatrix * modelMatrix * vec4(0.0, 0.0, 0.0, 1.0); view.xyz += vec3(position.xy * 20.0, 1.2); gl_Position = projectionMatrix * view; }`,
      fragmentShader: `varying vec2 vAt; uniform vec4 uDoor; uniform float uTime;
void main() {
  float d = length(vAt), a = atan(vAt.y, vAt.x);
  float ray = 0.6 + 0.4 * sin(a * 9.0 + uTime * 0.7) * sin(a * 14.0 - uTime * 0.5);
  vec3 c = vec3(1.0, 0.72, 0.38) * (exp(-d * 6.0) * 0.24 + exp(-d * 2.6) * 0.17 * ray) * smoothstep(1.0, 0.5, d);
  gl_FragColor = vec4(c * uDoor.w, 1.0);
}`,
    }),
  );
  rays.position.set(0, (HATCH.sill + HATCH.top) / 2, HATCH.radius);
  rays.renderOrder = 7;
  rocket.add(morning, door, rays);
  steam.frustumCulled = fire.frustumCulled = rays.frustumCulled = false;
  steam.renderOrder = 5;
  fire.renderOrder = 6;
  group.add(ship, deck, rocket, steam);
  for (const mesh of [ship, deck, body, door, steam, ...feet.flatMap(({ blade, brace }) => [blade, brace])]) {
    mesh.onBeforeRender = (_r, _s, camera) => {
      unbase.copy(group.matrixWorld).invert();
      eye.setFromMatrixPosition(camera.matrixWorld).applyMatrix4(unbase);
      mesh.material.uniformsNeedUpdate = true;
    };
  }
  const from = new THREE.Vector3();
  const to = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  return {
    group,
    rocket,
    steam,
    /** Who is on deck, for whatever else the fire throws their shadows on. */
    stands: uniforms.uStands,
    update(pose: LandingPose) {
      const { height, drift, burn, legs: open, time, tilt, yaw, hatch, swell } = pose;
      const live = 0.94 + 0.06 * Math.sin(time * 41) * Math.sin(time * 17);
      group.position.y = swell.y;
      group.rotation.set(swell.pitch, 0, swell.roll);
      rocket.position.set(drift[0], DECK.height + height - pose.gives, drift[1]);
      rocket.rotation.set(tilt[0], yaw, tilt[1], 'YXZ');
      const flameY = Math.max(DECK.height + 0.9, DECK.height + height - 5);
      uniforms.uFlame.value.set(drift[0], flameY, drift[1], burn * live);
      uniforms.uBurn.value = burn * live;
      uniforms.uGlare.value = pose.glare * live;
      uniforms.uHeat.value = pose.heat;
      uniforms.uLong.value = 30 * (0.55 + 0.45 * burn);
      door.position.y = (HATCH.top - HATCH.sill + 0.1) * hatch;
      door.visible = hatch < 0.995;
      morning.visible = rays.visible = hatch > 0.002;
      uniforms.uDoor.value.set(Math.sin(yaw) * (HATCH.radius + 1.2), DECK.height + (HATCH.sill + HATCH.top) / 2, Math.cos(yaw) * (HATCH.radius + 1.2), hatch);
      uniforms.uEmber.value = pose.ember;
      uniforms.uLamps.value = pose.lamps;
      uniforms.uSteam.value = pose.steam;
      uniforms.uTime.value = time;
      fire.visible = burn > 0.002;
      steam.visible = pose.steam > 0;
      const angle = LEG.open * open;
      for (const { blade, brace } of feet) {
        blade.rotation.x = angle;
        from.set(0, LEG.brace, LEG.radius);
        to.set(0, LEG.pivot + Math.cos(angle) * 6.4, LEG.radius + Math.sin(angle) * 6.4 + 0.1).sub(from);
        brace.scale.y = to.length();
        brace.quaternion.setFromUnitVectors(up, to.normalize());
        brace.visible = open > 0.02;
      }
    },
    /** Somebody between the fire and the deck, in the ship's own metres. */
    shade(i: number, x: number, over: number, z: number, tall: number) {
      if (i < STANDS) uniforms.uStands.value[i].set(x, DECK.height + over, z, tall);
    },
    unshade() {
      for (const one of uniforms.uStands.value) one.y = -99;
    },
    dispose() {
      for (const item of [
        morning.geometry,
        morning.material,
        door.geometry,
        rays.geometry,
        rays.material,
        ship.geometry,
        deck.geometry,
        deck.material,
        body.geometry,
        leg,
        strut,
        fire.geometry,
        fire.material,
        cloud,
        steam.material,
        hull,
        rocketHull,
        text,
        puff,
      ])
        item.dispose();
    },
  };
}
