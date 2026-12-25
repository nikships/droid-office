import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { glyphChunk, GLYPHS } from './glyphs';
import { DARK, paperChunk } from './light';
import { HALF, SIDE } from './page';

/** The basket: metres from its middle to its sides, and how high they are. Its floor is the origin of the whole balloon. */
export const BASKET = { half: 1.5, high: 1.12 };
/** Metres from the floor of the basket to the mouth of the envelope, and the size of the envelope: its widest is one of these from its middle. */
const MOUTH = 3.9;
const SIZE = 8.6;
/** Metres of the sheet that are taken up by it, from the middle outwards. */
export const TAKEN = 27;
const PROFILE: readonly (readonly [r: number, y: number])[] = [
  [0.17, 0],
  [0.25, 0.12],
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
const outline = new THREE.SplineCurve(PROFILE.map(([r, y]) => new THREE.Vector2(r * SIZE, y * SIZE)));

/** Light through painted paper: bands round it, a belt of diamonds, a star on top, and the flame inside. */
const silkChunk = /* glsl */ `
float edge(float x, float w) { return smoothstep(-w, w, x); }
vec3 silk(float turn, float s, vec3 one, vec3 two, float bands) {
  float a = turn * bands, w = max(fwidth(a), 0.004);
  if (w > 0.4) w = 0.5;
  float band = mix(edge(abs(fract(a) - 0.5) - 0.25, w), 0.5, smoothstep(0.2, 0.5, w));
  // The bands lean over, and lean back.
  vec3 c = mix(one, two, band);
  float d = abs(fract(turn * bands * 2.0) - 0.5) * 2.0;
  float belt = abs(s - 0.56) / 0.1;
  c = mix(c, mix(two, one, edge(1.0 - d - belt, 0.06)), step(belt, 1.0));
  c = mix(c, two, edge(0.012 - abs(abs(s - 0.56) - 0.105), 0.003));
  float star = s - 0.8 - 0.1 * abs(fract(turn * bands * 0.5) - 0.5) * 2.0;
  return mix(c, one, edge(star, 0.008));
}
// What the flame does to the paper it is under, by how far up it that is.
vec3 lantern(vec3 base, float s, float burn) { return base * (vec3(2.7, 1.12, 0.32) * exp(-s * 3.2) + vec3(0.75, 0.26, 0.09)) * burn; }
`;

/** Metres a second that somebody rises in the end, and how high they are over where they left the ground. */
const CLIMBS = 15;
export const risen = (since: number) => {
  const t = Math.max(0, since);
  return CLIMBS * (t - 0.9 * (1 - Math.exp(-t / 0.9)));
};

type Colours = readonly [one: string, two: string, bands: number];
const COLOURS: readonly Colours[] = [
  ['#a8121a', '#efe0c2', 8],
  ['#17336a', '#e2a23a', 10],
  ['#d98a22', '#8f1016', 6],
  ['#1c6f86', '#efe0c2', 12],
  ['#efe0c2', '#a8121a', 6],
  ['#7a1020', '#e8b04a', 10],
  ['#efe0c2', '#17336a', 8],
];
const paint = (geometry: THREE.BufferGeometry, part: number) => {
  const plain = geometry.index ? geometry.toNonIndexed() : geometry;
  plain.setAttribute('part', new THREE.BufferAttribute(new Float32Array(plain.getAttribute('position').count).fill(part), 1));
  return plain;
};

function basketParts() {
  const { half, high } = BASKET;
  const parts: THREE.BufferGeometry[] = [new THREE.BoxGeometry(half * 2, 0.1, half * 2).translate(0, -0.05, 0)];
  const wall = (side: number) => {
    const made = new THREE.BoxGeometry(half * 2, high, 0.07).translate(0, high / 2, half);
    const rim = new THREE.CylinderGeometry(0.062, 0.062, half * 2 + 0.12, 12).rotateZ(Math.PI / 2).translate(0, high, half);
    return [made, rim].map((part, i) => part.rotateY((side * Math.PI) / 2).setAttribute('hinge', new THREE.BufferAttribute(new Float32Array(part.getAttribute('position').count).fill(side + 1), 1)) && paint(part, i ? 2 : 1));
  };
  const walls = [0, 1, 2, 3].flatMap(wall);
  const lines: THREE.BufferGeometry[] = [];
  for (const x of [-1, 1])
    for (const z of [-1, 1]) {
      const [from, to] = [new THREE.Vector3(x * half, high - 0.1, z * half), new THREE.Vector3(x * 0.95, MOUTH + 0.15, z * 0.95)];
      const long = from.distanceTo(to);
      const line = new THREE.CylinderGeometry(0.022, 0.022, long, 6).rotateX(Math.PI / 2);
      line.applyMatrix4(new THREE.Matrix4().lookAt(to, from, new THREE.Vector3(0, 1, 0)).setPosition(from.clone().lerp(to, 0.5)));
      lines.push(line);
    }
  lines.push(new THREE.TorusGeometry(0.42, 0.035, 8, 28).rotateX(Math.PI / 2).translate(0, 3.05, 0), new THREE.CylinderGeometry(0.16, 0.1, 0.42, 14).translate(0, 2.86, 0));
  for (const turn of [0, 1])
    lines.push(
      new THREE.CylinderGeometry(0.018, 0.018, 2.5, 6)
        .rotateZ(Math.PI / 2)
        .rotateY((turn * Math.PI) / 2 + Math.PI / 4)
        .translate(0, 3.05, 0),
    );
  const all = [...parts.map((part) => paint(part, 3)), ...walls, ...lines.map((part) => paint(part, 4))];
  for (const part of all) if (!part.getAttribute('hinge')) part.setAttribute('hinge', new THREE.BufferAttribute(new Float32Array(part.getAttribute('position').count), 1));
  return all;
}
const wovenChunk = /* glsl */ `
// Strips of paper, over and under.
vec3 woven(vec3 p, float part, vec3 one, vec3 two, out float dent) {
  dent = 1.0;
  if (part > 5.5) return mix(one, two, step(0.5, fract(p.y * 21.0)));
  if (part > 3.5) return vec3(0.2, 0.085, 0.04);
  if (part > 2.5) {
    // A compass on the floor, printed, with its long point the way they are going.
    float a = atan(p.x, -p.z) / 6.2831853 * 8.0, r = length(p.xz), nib = abs(fract(a + 0.5) - 0.5) * 2.0;
    float tip = mod(floor(a + 0.5), 2.0) < 0.5 ? 1.12 : 0.72, w = 0.012;
    vec3 c = mix(vec3(0.5, 0.36, 0.2), vec3(0.05, 0.09, 0.2), edge(0.05 - abs(r - 1.24), w));
    c = mix(c, fract(a + 0.5) < 0.5 ? one : vec3(0.09, 0.17, 0.36), edge(mix(tip, 0.2, sqrt(nib)) - r, w));
    dent = 0.86 + 0.14 * step(0.03, fract(p.x * 2.5));
    return c;
  }
  if (part > 1.5) { dent = 0.8 + 0.2 * step(0.18, fract((p.x + p.z + p.y) * 5.0)); return one; }
  vec2 q = vec2(abs(abs(p.x) - ${BASKET.half.toFixed(2)}) < 0.06 ? p.z : p.x, p.y) / vec2(0.2, 0.13);
  vec2 cell = floor(q), f = fract(q) - 0.5;
  float over = mod(cell.x + cell.y, 2.0);
  dent = 1.0 - 0.55 * smoothstep(0.3, 0.5, abs(over > 0.5 ? f.x : f.y)) - 0.28 * smoothstep(0.42, 0.5, abs(over > 0.5 ? f.y : f.x));
  return over > 0.5 ? mix(vec3(0.68, 0.42, 0.17), vec3(0.84, 0.6, 0.3), step(0.5, fract(cell.x * 0.25))) : (mod(cell.y, 4.0) < 0.5 ? one : vec3(0.75, 0.5, 0.22));
}`;

/** `MOST` balloons at once, each with its own colours, rising out of the paper town. */
const MOST = 34;
export function buildFleet(uniforms: Record<string, THREE.IUniform>) {
  const envelope = paint(new THREE.LatheGeometry(outline.getPoints(22), 40).translate(0, MOUTH, 0), 0);
  envelope.setAttribute('hinge', new THREE.BufferAttribute(new Float32Array(envelope.getAttribute('position').count), 1));
  const parts = [envelope, ...basketParts()];
  const geometry = mergeGeometries(parts);
  for (const part of parts) part.dispose();
  const [first, second] = [new Float32Array(MOST * 4), new Float32Array(MOST * 4)];
  for (let i = 0; i < MOST; i++) {
    const [one, two, bands] = COLOURS[(i * 3 + (i >> 2)) % COLOURS.length];
    new THREE.Color(one).toArray(first, i * 4);
    new THREE.Color(two).toArray(second, i * 4);
    second[i * 4 + 3] = bands;
  }
  const burns = new THREE.InstancedBufferAttribute(first, 4);
  burns.setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('first', burns);
  geometry.setAttribute('second', new THREE.InstancedBufferAttribute(second, 4));
  const mesh = new THREE.InstancedMesh(
    geometry,
    new THREE.ShaderMaterial({
      uniforms,
      side: THREE.DoubleSide,
      vertexShader: /* glsl */ `
attribute float part; attribute vec4 first, second;
varying vec3 vWorld, vFlat, vPlace; varying vec4 vFirst, vSecond; varying float vPart;
void main() {
  vec4 p = instanceMatrix * vec4(position, 1.0);
  vWorld = p.xyz; vFlat = mat3(instanceMatrix) * normal; vPlace = position; vFirst = first; vSecond = second; vPart = part;
  gl_Position = projectionMatrix * viewMatrix * p;
}`,
      fragmentShader: /* glsl */ `
${paperChunk}
${silkChunk}
${wovenChunk}
varying vec3 vWorld, vFlat, vPlace; varying vec4 vFirst, vSecond; varying float vPart;
void main() {
  vec3 view = normalize(cameraPosition - vWorld), n = normalize(vFlat);
  if (dot(n, view) < 0.0) n = -n;
  float dent = 1.0, burn = vFirst.a, s = clamp((vPlace.y - ${MOUTH.toFixed(1)}) / ${(2.83 * SIZE).toFixed(2)}, 0.0, 1.0);
  vec3 base = vPart < 0.5 ? silk(atan(vPlace.x, vPlace.z) / 6.2831853 + 0.5, s, vFirst.rgb, vSecond.rgb, vSecond.a) : woven(vPlace, vPart, vFirst.rgb, vSecond.rgb, dent);
  vec3 c = paper(vWorld, n, view, vPlace.xy + vPlace.z, base * dent, 1.0, vPart < 0.5 ? 0.0 : 1.0);
  if (vPart < 0.5) c += lantern(base, s, burn);
  else c += base * dent * vec3(1.0, 0.45, 0.14) * burn * 0.5 * exp(-max(0.0, 3.0 - vPlace.y) * 0.4);
  gl_FragColor = vec4(airy(c, vWorld), 1.0);
}`,
    }),
    MOST,
  );
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  let count = 0;
  const pose = new THREE.Matrix4();
  const place = new THREE.Vector3();
  const turn = new THREE.Quaternion();
  const size = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  return {
    mesh,
    clear() {
      count = 0;
    },
    put(at: THREE.Vector3, yaw: number, scale: number, burn: number) {
      if (count >= MOST) return;
      mesh.setMatrixAt(count, pose.compose(place.copy(at), turn.setFromAxisAngle(up, yaw), size.setScalar(scale)));
      burns.setW(count++, burn);
    },
    commit() {
      mesh.count = count;
      mesh.visible = count > 0;
      burns.needsUpdate = mesh.instanceMatrix.needsUpdate = true;
    },
  };
}

/** A cord from the burner down to the hand, as one metre of line that the shader stretches, and a striped grip for the end of it. */
function cordParts() {
  const parts = [paint(new THREE.CylinderGeometry(0.008, 0.008, 1, 6).translate(0, 0.5, 0), 5), paint(new THREE.CapsuleGeometry(0.019, 0.11, 6, 12), 6)];
  for (const part of parts) part.setAttribute('hinge', new THREE.BufferAttribute(new Float32Array(part.getAttribute('position').count), 1));
  return parts;
}

/** What it says inside, a word to a row, over and over all the way round. */
const LAST = ['WORK', ' IS ', 'OVER'];
const RINGS = 44;
const ROUND = 72;
/** The sheet itself, for as far round them as is taken up, and what it becomes: a bowl, a bud with them inside it, and an envelope over them. */
export function buildOwn(uniforms: Record<string, THREE.IUniform>, page: THREE.Texture, now: THREE.IUniform) {
  const position = new Float32Array((RINGS + 1) * (ROUND + 1) * 3);
  const pear = new Float32Array((RINGS + 1) * (ROUND + 1) * 4);
  const at = new THREE.Vector2();
  const way = new THREE.Vector2();
  for (let j = 0, v = 0; j <= RINGS; j++) {
    const s = j / RINGS;
    outline.getPointAt(s, at);
    outline.getTangentAt(s, way);
    for (let i = 0; i <= ROUND; i++, v++) {
      position.set([(i / ROUND) * Math.PI * 2, s, 0], v * 3);
      pear.set([at.x, at.y, -way.y, way.x], v * 4);
    }
  }
  const index: number[] = [];
  for (let j = 0; j < RINGS; j++)
    for (let i = 0; i < ROUND; i++) {
      const a = j * (ROUND + 1) + i;
      index.push(a, a + 1, a + ROUND + 1, a + 1, a + ROUND + 2, a + ROUND + 1);
    }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.setAttribute('aPear', new THREE.BufferAttribute(pear, 4));
  geometry.setIndex(index);
  const own = {
    ...uniforms,
    tPage: { value: page },
    uNow: now,
    uAt: { value: new THREE.Vector4() },
    uCurl: { value: 0 },
    uUp: { value: 0 },
    uBurn: { value: 0 },
    uTime: { value: 0 },
    uCord: { value: new THREE.Vector3() },
    uSung: { value: new THREE.Vector3() },
  };
  const vertex = /* glsl */ `
uniform sampler2D tPage; uniform vec3 uNow; uniform vec4 uAt; uniform float uCurl, uUp;
attribute vec4 aPear;
varying vec3 vWorld, vFlat, vRound; varying vec2 vWhere;
void main() {
  float a = position.x, s = position.y, along = s * ${TAKEN.toFixed(1)};
  float k = max(uCurl, 0.0005) * ${(Math.PI / TAKEN).toFixed(5)};
  vec2 bud = vec2(sin(k * along), 1.0 - cos(k * along)) / k;
  vec2 in2 = vec2(-sin(k * along), cos(k * along));
  // The mouth has to come up past whoever is in the basket.
  vec2 over = aPear.xy + vec2(3.2 * sin(3.14159 * min(1.0, uUp * 1.15)) * (1.0 - s) * (1.0 - s), ${MOUTH.toFixed(1)});
  vec2 p = mix(bud, over, uUp);
  vec2 n = normalize(mix(in2, aPear.zw, uUp));
  vec2 out1 = vec2(sin(a + uAt.w), cos(a + uAt.w));
  vec3 world = vec3(uAt.x + out1.x * p.x, uAt.y + p.y, uAt.z + out1.y * p.x);
  // Before it stirs it lies on the ground, whatever shape that is in.
  float c = cos(uNow.z), r = sin(uNow.z);
  vec2 d = world.xz - uNow.xy;
  vec2 at = vec2(d.x * c - d.y * r, -d.x * r - d.y * c);
  float h = texture2D(tPage, ((at / ${HALF.toFixed(1)} * 0.5 + 0.5) * ${(SIDE - 1).toFixed(1)} + 0.5) / ${SIDE.toFixed(1)}).r;
  world.y += h * (1.0 - smoothstep(0.0, 0.3, uCurl)) + 0.05;
  vWorld = world; vFlat = vec3(out1.x * n.x, n.y, out1.y * n.x); vWhere = vec2(a / 6.2831853, s);
  vRound = vec3(out1.y, 0.0, -out1.x);
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
}`;
  const mesh = new THREE.Mesh(
    geometry,
    new THREE.ShaderMaterial({
      uniforms: own,
      side: THREE.DoubleSide,
      vertexShader: vertex,
      fragmentShader: /* glsl */ `
${paperChunk}
${silkChunk}
${glyphChunk}
const int LAST[12] = int[12](${LAST.flatMap((word) => [...word].map((letter) => (letter === ' ' ? 99 : GLYPHS.indexOf(letter)))).join(', ')});
uniform vec3 uSung;
uniform float uBurn, uUp, uCurl;
varying vec3 vWorld, vFlat, vRound; varying vec2 vWhere;
void main() {
  // Sixteen gores, each of them folded down its middle and across, that fill out when the air is hot.
  float gore = fract(vWhere.x * 16.0) - 0.5, tuck = abs(fract(vWhere.y * 9.0) - 0.5) * 2.0;
  vec3 up = normalize(cross(vFlat, vRound));
  vec3 view = normalize(cameraPosition - vWorld);
  vec3 n = normalize(normalize(vFlat) + normalize(vRound) * mix(0.42 * sign(gore), 0.9 * gore, uUp) + up * 0.2 * (1.0 - uUp) * sign(fract(vWhere.y * 9.0) - 0.5));
  if (dot(n, view) < 0.0) n = -n;
  vec3 base = silk(vWhere.x, vWhere.y, vec3(0.62, 0.03, 0.025), vec3(0.9, 0.79, 0.58), 8.0);
  // The last words are on the inside, and each lights up as it is sung. They have gone by the time it is a balloon.
  float row = (0.43 - vWhere.y) / 0.094, soft = max(1.2 * fwidth(row), 0.004), printed = 1.0 - smoothstep(0.62, 0.92, uUp);
  vec3 lit = vec3(0.0);
  if (row > -0.18 && row < 3.18 && printed > 0.0) {
    vec3 red = mix(vec3(0.62, 0.03, 0.025), vec3(0.4, 0.015, 0.02), step(0.5, fract(vWhere.x * 8.0)));
    float rim = min(row + 0.18, 3.18 - row);
    vec3 poster = mix(vec3(0.93, 0.83, 0.62), red, step(0.06, rim));
    float at = fract(-vWhere.x * 4.0 + 0.5) * 5.0 - 0.5;
    int line = int(clamp(floor(row), 0.0, 2.0));
    if (at > 0.0 && at < 4.0 && row > 0.0 && row < 3.0) {
      int which = LAST[line * 4 + int(at)];
      if (which < 90) {
        float d = glyph(which, vec2(fract(at), 1.0 - fract(row)) * vec2(1.0, 1.06) - vec2(0.0, 0.03));
        float ink = smoothstep(-soft, soft, d);
        poster = mix(poster, vec3(0.95, 0.85, 0.64), ink);
        lit = vec3(2.3, 1.25, 0.38) * (ink + 0.35 * smoothstep(-0.12, 0.0, d) * (1.0 - ink)) * uSung[line];
      }
    }
    base = mix(base, poster, printed);
    lit *= printed;
  }
  // Printed to be cut out: scissors go along the dashes.
  float dash = step(0.985, vWhere.y) * step(0.5, fract(vWhere.x * 90.0));
  base = mix(base, vec3(0.05, 0.04, 0.05), dash);
  // Creases where each panel was folded.
  float panel = abs(fract(vWhere.x * 16.0) - 0.5) * 2.0;
  float dent = 1.0 - 0.3 * smoothstep(0.93, 1.0, panel) - 0.16 * smoothstep(0.95, 1.0, tuck) * (1.0 - uUp) - 0.12 * smoothstep(0.06, 0.0, abs(gore)) * (1.0 - uUp);
  vec3 c = paper(vWorld, n, view, vWhere * vec2(60.0, 27.0), base * dent, 0.9, 0.0);
  c += lantern(base * dent, vWhere.y, uBurn) + lit * dent;
  gl_FragColor = vec4(c, 1.0);
}`,
    }),
  );
  const caster = new THREE.Mesh(geometry, new THREE.ShaderMaterial({ uniforms: own, side: THREE.DoubleSide, vertexShader: vertex, fragmentShader: DARK }));
  const parts = [...basketParts(), ...cordParts()];
  const basketGeometry = mergeGeometries(parts);
  for (const part of parts) part.dispose();
  const shut = { value: 0 };
  const rigged = { value: 1 };
  const off = { value: new THREE.Vector3() };
  const basket = new THREE.Mesh(
    basketGeometry,
    new THREE.ShaderMaterial({
      uniforms: { ...own, uShut: shut, uRig: rigged, uLoose: off },
      vertexShader: /* glsl */ `
uniform float uShut, uRig; uniform vec3 uCord, uLoose;
attribute float part, hinge;
varying vec3 vWorld, vFlat, vPlace; varying float vPart;
void main() {
  vec3 p = position, n = normal;
  if (hinge > 0.5) {
    // Four sides that lie open on the ground, and are folded up round whoever stands in the middle.
    float a = (hinge - 1.0) * 1.5707963;
    vec2 out1 = vec2(sin(a), cos(a));
    float away = dot(p.xz, out1) - ${BASKET.half.toFixed(2)}, t = (1.0 - uShut) * 1.5707963;
    float c = cos(t), s = sin(t);
    vec2 q = vec2(away * c + p.y * s, p.y * c - away * s);
    p.xz += out1 * (q.x - away);
    p.y = q.y + 0.03;
    float no = dot(n.xz, out1);
    vec2 m = vec2(no * c + n.y * s, n.y * c - no * s);
    n.xz += out1 * (m.x - no);
    n.y = m.y;
  } else if (part > 3.5) {
    if (part > 5.5) p += uCord;
    else if (part > 4.5) p = mix(uCord + vec3(0.0, 0.06, 0.0), vec3(0.12, 2.82, -0.12), p.y) + vec3(p.x, 0.0, p.z);
    // The burner and its lines are let down over their heads, and never through them.
    p = uRig > 0.0 ? p + vec3(0.0, 12.0 * (1.0 - uRig), 0.0) + uLoose : vec3(0.0);
  }
  vec4 world = modelMatrix * vec4(p, 1.0);
  vWorld = world.xyz; vFlat = mat3(modelMatrix) * n; vPlace = position; vPart = part;
  gl_Position = projectionMatrix * viewMatrix * world;
}`,
      fragmentShader: /* glsl */ `
${paperChunk}
${silkChunk}
${wovenChunk}
uniform float uBurn;
varying vec3 vWorld, vFlat, vPlace; varying float vPart;
void main() {
  vec3 view = normalize(cameraPosition - vWorld), n = normalize(vFlat);
  if (dot(n, view) < 0.0) n = -n;
  float dent;
  vec3 base = woven(vPlace, vPart, vec3(0.62, 0.03, 0.025), vec3(0.9, 0.8, 0.6), dent);
  vec3 c = paper(vWorld, n, view, vPlace.xy * 1.7 + vPlace.z, base * dent, 0.75 + 0.25 * smoothstep(0.0, 1.0, vPlace.y), 1.0);
  // The flame is over their heads.
  float up = clamp(dot(n, normalize(vec3(0.0, 3.0, 0.0) - vec3(vPlace.x, vPlace.y, vPlace.z))), 0.0, 1.0);
  c += base * dent * vec3(1.9, 0.8, 0.26) * uBurn * (0.12 + 0.88 * up);
  gl_FragColor = vec4(c, 1.0);
}`,
    }),
  );
  basket.material.side = THREE.DoubleSide;
  // The flame: a tongue of light that is wider than it is hot.
  const flame = new THREE.Mesh(
    new THREE.PlaneGeometry(1.5, 3.4).translate(0, 1.4, 0),
    new THREE.ShaderMaterial({
      uniforms: own,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: `varying vec2 vUv2; void main() {
        vec4 base = modelMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        vec3 to = cameraPosition - base.xyz;
        vec3 side = normalize(cross(vec3(0.0, 1.0, 0.0), to + vec3(0.001, 0.0, 0.002)));
        vec3 up = normalize(cross(to, side) + vec3(0.0, 0.35 * length(to), 0.0));
        vUv2 = position.xy;
        gl_Position = projectionMatrix * viewMatrix * vec4(base.xyz + side * position.x + up * position.y, 1.0);
      }`,
      fragmentShader: `uniform float uBurn, uTime; varying vec2 vUv2;
      void main() {
        float y = clamp(vUv2.y / (2.2 + 0.9 * uBurn), 0.0, 1.0);
        float lick = (0.10 * sin(vUv2.y * 2.6 - uTime * 17.0) + 0.05 * sin(vUv2.y * 5.3 - uTime * 29.0)) * y;
        float wide = 0.3 * sqrt(y + 0.03) * pow(1.0 - y, 0.9) + 0.01;
        float d = abs(vUv2.x + lick) / wide;
        float body = exp(-d * d * 1.6) * smoothstep(-0.05, 0.1, vUv2.y) * smoothstep(1.0, 0.8, y);
        vec3 c = mix(vec3(0.25, 0.5, 1.5), mix(vec3(4.2, 2.5, 0.9), vec3(2.6, 0.8, 0.14), y), smoothstep(0.03, 0.2, y)) * body;
        c += vec3(0.8, 0.3, 0.07) * exp(-dot(vUv2 - vec2(0.0, 0.9), vUv2 - vec2(0.0, 0.9)) * 3.2) * 0.5;
        gl_FragColor = vec4(c * uBurn, 1.0);
      }`,
    }),
  );
  mesh.frustumCulled = caster.frustumCulled = basket.frustumCulled = flame.frustumCulled = false;
  const group = new THREE.Group().add(mesh, basket, flame);
  return {
    group,
    caster,
    /** `ground` is where the sheet lies, `floor` the bottom of the basket. `curl` closes it over them, `up` makes an envelope of it, and `loose` is how far that has got from its basket, with the burner under it, once somebody has let it go. */
    update(
      x: number,
      z: number,
      yaw: number,
      {
        ground,
        floor,
        sides,
        curl,
        up,
        burn,
        cord,
        rig = 1,
        sung,
        time,
        loose,
      }: { ground: number; floor: number; sides: number; curl: number; up: number; burn: number; cord: THREE.Vector3; rig?: number; sung: readonly number[]; time: number; loose?: THREE.Vector3 },
    ) {
      group.visible = caster.visible = sides > 0;
      own.uAt.value.set(x + (loose?.x ?? 0), ground + (floor - ground) * up + (loose?.y ?? 0), z + (loose?.z ?? 0), yaw);
      own.uCurl.value = curl;
      own.uUp.value = up;
      own.uBurn.value = burn;
      own.uCord.value.copy(cord);
      own.uSung.value.fromArray(sung);
      own.uTime.value = time;
      mesh.visible = caster.visible = curl > 0;
      shut.value = sides;
      rigged.value = rig;
      if (loose) off.value.copy(loose);
      basket.position.set(x, floor, z);
      basket.rotation.y = yaw;
      flame.position.set(x, floor + 3.05, z);
      if (loose) flame.position.add(loose);
      flame.visible = burn > 0.01;
    },
  };
}
