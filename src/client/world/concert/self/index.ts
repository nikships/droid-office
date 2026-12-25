import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { release, type Self } from '../act';
import { footprint, type Owner } from '../owner';
import { ramp, type Cue } from '../score';
import { DARKENS, SHELL } from '../squad/figures';
import { under, type Footing, type Solid, type Venue } from '../venue';
import { lie, Pose } from './pose';

const { lerp } = THREE.MathUtils;
const TROUSERS = '#2b2b31';
const LEATHER = '#17171a';
const RUBBER = '#0b0b0c';
const LACE = '#8c8c94';
/** Which part of the body a vertex is on: a trouser leg, a boot or the hem of the jumper, and which paint it wears. */
const PART = { leg: 0, boot: 1, hem: 2 } as const;
/** The lamps over the hands are a little warm (`world/hands.ts`), and the jumper has to match its own sleeves. */
const LAMP = new THREE.Color('#fff5e6');
const GLOSS = { cloth: 0.05, leather: 0.32, rubber: 0.25 } as const;

/** Landings that can be seen at once, the puffs each throws up, and how long they last. */
const LANDINGS = 3;
const PUFFS = 14;
const LASTS = 0.95;
/** How long a shadow is, for as high as whatever throws it. */
const LONG = 0.92;
/** Slower than this, in owner sizes a second, nothing flies up. */
const SOFT = 4.5;
const DUST: Record<Footing, readonly [color: string, much: number]> = {
  floor: ['#d8d2c8', 0.8],
  metal: ['#c4c8d0', 0.5],
  glass: ['#d9ecfa', 0.5],
  sand: ['#d8bd8c', 1],
  grass: ['#a9b27a', 0.7],
  water: ['#e4f4ff', 0.9],
  soft: ['#f4f1ec', 0.6],
};

function part(geometry: THREE.BufferGeometry, side: number, kind: number, color: THREE.ColorRepresentation, gloss: number, glow = 0) {
  const plain = geometry.index ? geometry.toNonIndexed() : geometry;
  if (plain !== geometry) geometry.dispose();
  plain.deleteAttribute('uv');
  const count = plain.getAttribute('position').count;
  const { r, g, b } = new THREE.Color(color);
  const fill = (...values: number[]) =>
    new THREE.BufferAttribute(
      new Float32Array(count * values.length).map((_, i) => values[i % values.length]),
      values.length,
    );
  plain.setAttribute('aPart', fill(side, kind, gloss, glow));
  plain.setAttribute('aColor', fill(r, g, b));
  return plain;
}

/** A tube round a leg that is bent on the card: x and z are round it, y is how far down it, and less than 0 for its round top. */
const trouser = () => {
  const [rows, top] = [36, 4];
  const tube = new THREE.CylinderGeometry(1, 1, 1, 36, rows, true).translate(0, 0.5, 0);
  const at = tube.getAttribute('position');
  for (let i = 0; i < at.count; i++) at.setY(i, (Math.round(at.getY(i) * rows) - top) / (at.getY(i) * rows < top - 0.5 ? top : rows - top));
  return tube;
};

/** Round the edge of a sole, from the heel: narrow there, wide over the toes, and leaning in to the big one. */
function edge(turn: number, side: number, out: number): [x: number, z: number] {
  const [s, c] = [Math.sin(turn), Math.cos(turn)];
  const along = Math.sign(c) * Math.abs(c) ** 0.8;
  const z = -0.06 + along * (0.146 + out);
  const toe = THREE.MathUtils.smoothstep(-z, -0.04, 0.13);
  return [Math.sign(s) * Math.abs(s) ** 0.72 * (lerp(0.04, 0.052, toe) + out) - side * 0.007 * toe, z];
}
const AROUND = 40;
/** A skin over the sole: `rows` go from its edge up and in, each so high and so far in. */
function skin(side: number, rows: number, at: (row: number, z: number) => [y: number, out: number, close: number]) {
  const geometry = new THREE.PlaneGeometry(1, 1, AROUND, rows);
  const position = geometry.getAttribute('position');
  for (let row = 0; row <= rows; row++)
    for (let n = 0; n <= AROUND; n++) {
      const turn = (-n / AROUND) * Math.PI * 2;
      const [y, out, close] = at(row / rows, edge(turn, side, 0)[1]);
      const [x, z] = edge(turn, side, out);
      position.setXYZ(row * (AROUND + 1) + n, x * close, y, -0.045 + (z + 0.045) * close);
    }
  geometry.computeVertexNormals();
  return geometry;
}

function boot(side: number) {
  const sole = skin(side, 4, (row) => [[0.004, 0.0, 0.026, 0.03, 0.03][Math.round(row * 4)], [-0.003, 0.002, 0.003, 0.002, -0.006][Math.round(row * 4)], 1]);
  const line = skin(side, 3, (row) => [[0.028, 0.031, 0.036, 0.038][Math.round(row * 3)], [0.0015, 0.005, 0.005, -0.002][Math.round(row * 3)], 1]);
  const upper = skin(side, 12, (row, z) => {
    const over = (row * Math.PI) / 2;
    // Low over the toes, and up the instep to the ankle.
    const high = lerp(0.036, 0.1, THREE.MathUtils.smoothstep(z, -0.17, -0.02));
    return [0.034 + high * Math.sin(over), 0, Math.max(0.02, Math.cos(over) ** 0.55)];
  });
  const laces = [0, 1, 2, 3].map((n) => new THREE.CapsuleGeometry(0.0036, 0.04 - 0.002 * n, 3, 6).rotateZ(Math.PI / 2 + 0.12 * (n % 2 ? 1 : -1)).translate(-side * 0.002, 0.134 - 0.0085 * n, -0.036 - 0.019 * n));
  return [
    part(sole, side, PART.boot, RUBBER, GLOSS.rubber),
    part(line, side, PART.boot, RUBBER, GLOSS.rubber, 1),
    part(upper, side, PART.boot, LEATHER, GLOSS.leather),
    part(new THREE.CylinderGeometry(0.044, 0.049, 0.12, 24, 1, true).translate(0, 0.125, 0.006), side, PART.boot, LEATHER, GLOSS.leather),
    ...laces.map((lace) => part(lace, side, PART.boot, LACE, GLOSS.cloth)),
  ];
}

/** Up the jumper from inside the waistband: how high above the hips, and how wide it is there. */
const JUMPER = [
  [-0.05, 0.118],
  [-0.055, 0.146],
  [-0.045, 0.153],
  [-0.004, 0.15],
  [0.012, 0.163],
  [0.05, 0.168],
  [0.12, 0.166],
  [0.19, 0.17],
  [0.25, 0.166],
  [0.29, 0.14],
  [0.312, 0.09],
  [0.32, 0],
] as const;

/** The jumper from the hem up to the chest, closed over where their own neck would be: they look down on it from outside. */
function hem(shirt: THREE.ColorRepresentation) {
  const [round, up] = [192, 56];
  const line = new THREE.CatmullRomCurve3(JUMPER.map(([y, x]) => new THREE.Vector3(x, y, 0)));
  const geometry = new THREE.PlaneGeometry(1, 1, round, up);
  const position = geometry.getAttribute('position');
  const deep = new Float32Array(position.count);
  const { smoothstep } = THREE.MathUtils;
  for (let row = 0; row <= up; row++) {
    const { x: wide, y } = line.getPoint(row / up);
    const band = 1 - smoothstep(y, -0.012, 0.004);
    const cloth = smoothstep(y, 0.004, 0.03) * (1 - smoothstep(y, 0.24, 0.31));
    for (let n = 0; n <= round; n++) {
      const turn = (-n / round) * Math.PI * 2;
      const [s, c] = [Math.sin(turn), Math.cos(turn)];
      // Slack that hangs over the waistband, and pulls that run up from it to either arm.
      const slack = Math.sin(y * 105 + 1.5 * Math.sin(turn * 2 + 0.7) + 0.9 * Math.sin(turn * 3 + y * 9)) * (1 - 0.65 * smoothstep(y, 0.05, 0.16));
      const pull = Math.sin(Math.abs(s) * 11 - y * 34 + 1.2 * Math.sin(turn + 0.4)) * Math.abs(s);
      const fold = cloth * (0.62 * slack + 0.38 * pull);
      const rib = band * Math.cos(turn * 48);
      const out = wide + 0.0095 * fold + 0.0022 * rib;
      const at = row * (round + 1) + n;
      // Flat across the front, and leaning back towards the neck.
      position.setXYZ(at, Math.sign(s) * Math.abs(s) ** 0.8 * out, y, Math.sign(c) * Math.abs(c) ** 0.8 * out * 0.68 + 0.16 * Math.max(0, y));
      deep[at] = 0.9 + 0.17 * fold + 0.16 * rib - 0.3 * Math.exp(-(((y - 0.002) / 0.008) ** 2));
    }
  }
  geometry.computeVertexNormals();
  const { index } = geometry;
  const jumper = part(geometry, 0, PART.hem, shirt, GLOSS.cloth);
  const paint = jumper.getAttribute('aColor');
  for (let n = 0; n < paint.count; n++) {
    const shade = deep[index!.getX(n)];
    paint.setXYZ(n, paint.getX(n) * shade, paint.getY(n) * shade, paint.getZ(n) * shade);
  }
  return jumper;
}

/**
 * The owner's own body, for when they look down: legs, boots and the hem of their jumper, what they throw a shadow of,
 * and what flies up when they land. One call for each of the three.
 */
export function buildSelf(shirt: THREE.ColorRepresentation, trim: THREE.ColorRepresentation) {
  const pose = new Pose();
  const group = new THREE.Group();
  const lit = new THREE.Color(trim);
  const vectors = (count: number) => Array.from({ length: count }, () => new THREE.Vector3());
  const uniforms = {
    uSize: { value: 1 },
    uShown: { value: 1 },
    uHip: { value: vectors(2) },
    uKnee: { value: vectors(2) },
    uAnkle: { value: vectors(2) },
    uFoot: { value: [new THREE.Matrix4(), new THREE.Matrix4()] },
    uHips: { value: new THREE.Matrix4() },
    uRight: { value: new THREE.Vector3(1, 0, 0) },
    uTrim: { value: lit.clone() },
    uLight: { value: new THREE.Color(1, 1, 1) },
    uFrom: { value: new THREE.Vector3(0.3, 0.8, 0.5) },
    uKick: { value: 0 },
  };
  const legs = [-1, 1].flatMap((side) => [part(trouser(), side, PART.leg, TROUSERS, GLOSS.cloth), ...boot(side)]);
  const parts = [...legs, hem(shirt)];
  const flesh = mergeGeometries(parts)!;
  for (const item of parts) item.dispose();
  const body = new THREE.Mesh(
    flesh,
    new THREE.ShaderMaterial({
      uniforms,
      side: THREE.DoubleSide,
      vertexShader: /* glsl */ `
uniform float uSize, uShown, uKick;
uniform vec3 uHip[2], uKnee[2], uAnkle[2], uRight, uTrim;
uniform mat4 uFoot[2], uHips;
attribute vec4 aPart;
attribute vec3 aColor;
varying vec3 vPaint, vGlow, vNormalW, vAt;
varying float vGloss, vDeep, vSolid;
void main() {
  int side = aPart.x > 0.0 ? 1 : 0;
  vPaint = aColor; vGloss = aPart.z; vSolid = 1.0; vDeep = 1.0;
  vGlow = uTrim * aPart.w * (0.35 + 0.9 * uKick);
  vec3 p, n;
  if (aPart.y < 0.5) {
    float t = max(0.0, position.y), over = max(0.0, -position.y) * 1.5708;
    vec3 hip = uHip[side], knee = uKnee[side], ankle = uAnkle[side];
    // Round the knee in a curve.
    const float E = 0.13;
    vec3 a = mix(hip, knee, 1.0 - 2.0 * E), b = mix(knee, ankle, 2.0 * E);
    float k = clamp((t - 0.5 + E) / (2.0 * E), 0.0, 1.0);
    vec3 way = normalize(mix(knee - a, b - knee, k) + 1e-6 * (ankle - hip));
    vec3 middle = t < 0.5 - E ? mix(hip, knee, 2.0 * t) : t > 0.5 + E ? mix(knee, ankle, 2.0 * t - 1.0) : mix(mix(a, knee, k), mix(knee, b, k), k);
    vec3 right = normalize(uRight - way * dot(uRight, way)), fore = cross(right, way);
    vec3 round = right * position.x + fore * position.z;
    float bent = 1.0 - clamp(dot(normalize(knee - hip), normalize(ankle - knee)), 0.0, 1.0);
    float r = mix(0.094, 0.073, smoothstep(0.0, 0.5, t)) - 0.008 * smoothstep(0.5, 0.85, t) + 0.006 * smoothstep(0.86, 1.0, t);
    // Cloth gathers behind a bent knee and on top of the boot.
    float gathers = (0.25 + 1.6 * bent) * exp(-pow((t - 0.5) / 0.09, 2.0)) * (0.5 - 0.5 * position.z) + 0.9 * smoothstep(0.76, 0.97, t);
    float fold = t * 74.0 + 1.7 * sin(atan(position.z, position.x) * 2.0 + aPart.x);
    r += 0.006 * gathers * sin(fold);
    // The seam down the outside.
    float seam = exp(-pow(position.z / 0.09, 2.0)) * step(0.0, position.x * aPart.x);
    // Closed at the top, inside the jumper: a thigh out to one side would show its end.
    n = round * cos(over) - way * (0.34 * gathers * cos(fold) + sin(over));
    p = middle + (round * cos(over) - way * sin(over)) * r * uSize;
    vDeep = 1.0 - 0.45 * (1.0 - smoothstep(0.0, 0.3, t)) - 0.25 * gathers * (0.5 - 0.5 * sin(fold)) - 0.2 * max(0.0, -position.x * aPart.x) * (1.0 - t) - 0.3 * seam;
  } else {
    mat4 bone = aPart.y < 1.5 ? uFoot[side] : uHips;
    p = (bone * vec4(position, 1.0)).xyz;
    n = mat3(bone) * normal;
    if (aPart.y < 1.5) vDeep = 0.62 + 0.38 * smoothstep(0.0, 0.05, position.y);
  }
  vec4 world = modelMatrix * vec4(p, 1.0);
  vNormalW = mat3(modelMatrix) * n;
  vAt = world.xyz;
  gl_Position = uShown < 0.5 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * viewMatrix * world;
}`,
      fragmentShader: SHELL,
    }),
  );
  body.name = 'self';

  const quad = new THREE.PlaneGeometry(1, 1);
  const flat = (count: number) => {
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.index = quad.index;
    geometry.setAttribute('position', quad.attributes.position);
    geometry.instanceCount = count;
    return geometry;
  };
  // Under the body, under each foot, and what the light throws behind them.
  const cast = {
    uPrint: { value: [0, 1, 2].map(() => new THREE.Vector4()) },
    uWide: { value: [1, 1, 1] },
    /** Where the long one starts, which way it goes, how far it gets, and how dark it is. */
    uFeet: { value: new THREE.Vector3() },
    uAway: { value: new THREE.Vector2(0, 1) },
    uLong: { value: new THREE.Vector2(1, 0) },
    uSlope: { value: new THREE.Vector2() },
    uSize: uniforms.uSize,
    /** Who throws it: each foot and hip, the hips and the chest, and the head. Across, and how far along. */
    uStance: { value: [new THREE.Vector4(), new THREE.Vector4()] },
    uTrunk: { value: new THREE.Vector4() },
    /** And how far they are curled up. */
    uHead: { value: new THREE.Vector3() },
    /** Where all of that starts and ends, and how far it gets to either side. */
    uRoom: { value: new THREE.Vector3() },
  };
  const shade = new THREE.Mesh(
    flat(4),
    new THREE.ShaderMaterial({
      ...DARKENS,
      uniforms: cast,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
      vertexShader: /* glsl */ `
uniform vec4 uPrint[3];
uniform float uWide[3], uSize;
uniform vec3 uFeet, uRoom;
uniform vec2 uAway, uLong, uSlope;
varying vec2 vAt; varying float vDark, vCast;
void main() {
  vec3 p;
  if (gl_InstanceID < 3) {
    vec4 at = uPrint[gl_InstanceID];
    vAt = position.xy * 2.0; vDark = at.w; vCast = 0.0;
    vec2 off = vec2(position.x, -position.y) * uWide[gl_InstanceID];
    p = at.xyz + vec3(off.x, dot(off, uSlope), off.y);
  } else {
    vCast = 1.0; vDark = uLong.y;
    vAt = vec2(position.x * 2.0 * uRoom.z, mix(uRoom.x, uRoom.y, position.y + 0.5));
    vec2 off = (uAway * vAt.y * ${LONG} + vec2(-uAway.y, uAway.x) * vAt.x) * uSize;
    p = uFeet + vec3(off.x, dot(off, uSlope), off.y);
  }
  p.y += 0.012 * uSize;
  gl_Position = vDark <= 0.0 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}`,
      fragmentShader: /* glsl */ `
uniform vec2 uLong;
uniform vec3 uHead;
uniform vec4 uStance[2], uTrunk;
varying vec2 vAt; varying float vDark, vCast;
float limb(vec2 a, vec2 b, float r) {
  vec2 d = b - a, q = vAt - a;
  return length(q - d * clamp(dot(q, d) / max(1e-5, dot(d, d)), 0.0, 1.0)) - r;
}
void main() {
  float dark;
  if (vCast < 0.5) {
    float d = 1.0 - dot(vAt, vAt);
    if (d <= 0.0) discard;
    dark = d * d;
  } else {
    float far = min(limb(uStance[0].xy, uStance[0].zw, 0.075), limb(uStance[1].xy, uStance[1].zw, 0.075));
    vec2 chest = uTrunk.zw;
    far = min(far, limb(uTrunk.xy, chest, 0.19));
    far = min(far, min(length(vAt - uHead.xy) - 0.12, limb(chest, uHead.xy, 0.055)));
    // Arms hang at their sides, and are round their knees in a roll.
    vec2 hand = vec2(mix(0.27, 0.17, uHead.z), -0.34);
    far = min(far, min(limb(chest + vec2(-0.2, 0.02), chest + vec2(-hand.x, hand.y), 0.05), limb(chest + vec2(0.2, 0.02), chest + hand, 0.05)));
    // Sharp at the feet, and softer the further off the part that throws it.
    float soft = 0.022 + 0.05 * clamp(vAt.y, 0.0, 1.5);
    dark = (1.0 - smoothstep(-soft, soft, far)) * (1.0 - 0.3 * smoothstep(0.3, 1.5, vAt.y)) * (1.0 - smoothstep(uLong.x - 0.12, uLong.x, vAt.y));
  }
  dark *= vDark;
  if (dark < 0.004) discard;
  gl_FragColor = vec4(1.0 - dark * vec3(1.0, 0.98, 0.93), 1.0);
}`,
    }),
  );
  shade.renderOrder = 1;

  const flown = {
    /** Where each landing was, and how long ago. */
    uLand: { value: Array.from({ length: LANDINGS }, () => new THREE.Vector4(0, 0, 0, -1)) },
    /** How hard, a number of its own, and how much there is to fly up. */
    uHard: { value: vectors(LANDINGS) },
    /** How the ground slopes there. */
    uLies: { value: Array.from({ length: LANDINGS }, () => new THREE.Vector2()) },
    uDust: { value: new THREE.Color() },
    uSize: uniforms.uSize,
  };
  const dust = new THREE.Mesh(
    flat(LANDINGS * (PUFFS + 1)),
    new THREE.ShaderMaterial({
      uniforms: flown,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
      vertexShader: /* glsl */ `
uniform vec4 uLand[${LANDINGS}];
uniform vec3 uHard[${LANDINGS}];
uniform vec2 uLies[${LANDINGS}];
uniform float uSize;
varying vec2 vAt; varying float vThick, vRing, vSeed, vHigh;
float dice(float n) { return fract(sin(n * 91.3458) * 47453.5453); }
void main() {
  int which = gl_InstanceID / ${PUFFS + 1}, i = gl_InstanceID - which * ${PUFFS + 1};
  vec4 land = uLand[which];
  vec3 hard = uHard[which];
  float age = land.w / ${LASTS.toFixed(2)};
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  vAt = position.xy * 2.0;
  vThick = 0.0; vRing = 0.0; vSeed = 0.0; vHigh = 1.0;
  if (age < 0.0 || age >= 1.0) return;
  float out_ = 1.0 - exp(-5.0 * age);
  if (i == ${PUFFS}) {
    // Turned over to lie down, or only its back would be seen from above.
    vec2 off = vec2(vAt.x, -vAt.y) * (0.3 + (0.7 + 1.6 * hard.x) * out_) * uSize;
    vRing = 1.0;
    vSeed = hard.y;
    vThick = hard.z * (0.7 + 0.3 * hard.x) * pow(1.0 - age, 1.6);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(land.xyz + vec3(off.x, 0.02 * uSize + dot(off, uLies[which]), off.y), 1.0);
    return;
  }
  float seed = hard.y * 17.0 + float(i);
  vSeed = dice(seed + 3.0);
  float a = (float(i) + 0.8 * dice(seed)) * ${((Math.PI * 2) / PUFFS).toFixed(5)};
  float quick = 0.6 + 0.8 * dice(seed + 7.0);
  float far = 0.2 + (0.25 + 1.1 * hard.x) * quick * out_;
  float high = 0.05 + (0.1 + 0.34 * hard.x) * dice(seed + 11.0) * out_;
  float wide = (0.07 + 0.12 * hard.x) * (0.7 + 0.6 * vSeed) * (0.5 + 1.7 * out_);
  vec2 off = vec2(cos(a), sin(a)) * far;
  vec4 view = modelViewMatrix * vec4(land.xyz + vec3(off.x, high + dot(off, uLies[which]), off.y) * uSize, 1.0);
  // How far over the ground each corner of it is, to fade it out before it is cut off there.
  vHigh = high + (vAt.x * viewMatrix[1][0] + vAt.y * viewMatrix[1][1]) * wide;
  // Nothing hangs right in front of the eyes.
  float near = smoothstep(0.35, 0.8, -view.z / uSize);
  vThick = hard.z * (0.42 + 0.4 * hard.x) * pow(1.0 - age, 1.5) * near;
  view.xy += vAt * wide * uSize;
  if (vThick > 0.004) gl_Position = projectionMatrix * view;
}`,
      fragmentShader: /* glsl */ `
uniform vec3 uDust;
varying vec2 vAt; varying float vThick, vRing, vSeed, vHigh;
void main() {
  float d = length(vAt);
  if (d >= 1.0) discard;
  float a, lit = 0.85 + 0.3 * vAt.y;
  if (vRing > 0.5) {
    float turn = atan(vAt.y, vAt.x);
    d += 0.02 * sin(turn * 9.0 + vSeed) + 0.012 * sin(turn * 23.0 - vSeed * 2.0);
    float wisps = 0.5 + 0.5 * sin(turn * 37.0 + 2.0 * sin(turn * 11.0 + vSeed) + d * 9.0);
    a = smoothstep(0.5, 0.9, d) * (1.0 - smoothstep(0.88, 0.97, d)) * (0.75 + 0.2 * sin(turn * 5.0 + vSeed * 3.0)) * (1.0 - 0.45 * wisps * (1.0 - smoothstep(0.8, 0.9, d)));
    // Bright along the crest and dark behind it, so that it shows on pale ground and on black.
    lit = mix(0.6, 1.25, smoothstep(0.68, 0.88, d));
  } else {
    float turn = atan(vAt.y, vAt.x) + vSeed * 6.0;
    a = (1.0 - smoothstep(0.25, 0.86 + 0.1 * sin(turn * 3.0) + 0.05 * sin(turn * 5.0), d)) * smoothstep(0.0, 0.14, vHigh);
  }
  gl_FragColor = vec4(uDust * lit, a * vThick);
}`,
    }),
  );
  dust.renderOrder = 2;
  for (const item of [body, shade, dust]) item.frustumCulled = false;
  group.add(body, shade, dust);

  const step = footprint();
  const slope = { x: 0, z: 0 };
  const foot: { y: number; on: Solid | null } = { y: 0, on: null };
  const turn = new THREE.Euler();
  const spin = new THREE.Quaternion();
  const tall = new THREE.Vector3();
  const tint = new THREE.Color();
  let venue: Venue | null = null;
  let who: Owner | null = null;

  /** How far off a shadow can lie flat before the ground does something else, in owner sizes. */
  function room(x: number, z: number, most: number) {
    const { at, floor, slope, size } = pose;
    const fits = (far: number) => {
      const [dx, dz] = [x * far * size, z * far * size];
      return Math.abs(under(venue!, at.x + dx, at.z + dz, Math.max(floor, at.y), size, foot).y - floor - slope.x * dx - slope.z * dz) < 0.09 * size;
    };
    let [good, bad] = [0, most];
    for (let far = most / 6; far <= most + 1e-6; far += most / 6) {
      if (!fits(far)) {
        bad = far;
        for (let n = 0; n < 5; n++) {
          const half = (good + bad) / 2;
          if (fits(half)) good = half;
          else bad = half;
        }
        return good;
      }
      good = far;
    }
    return good;
  }

  return {
    group,
    pose,
    /** Works out how they stand. Runs in the place the body is in, once it has moved. */
    follow(cue: Cue, owner: Owner, ground: Venue, self: Self | null) {
      venue = ground;
      who = owner;
      pose.follow(cue, owner, ground, self);
      const { size, hips, yaw } = pose;
      uniforms.uShown.value = pose.shown ? 1 : 0;
      uniforms.uSize.value = size;
      uniforms.uRight.value.set(Math.cos(yaw), 0, -Math.sin(yaw));
      pose.legs.forEach(({ hip, knee, ankle, sole, toes, yaw: way }, i) => {
        uniforms.uHip.value[i].copy(hip);
        uniforms.uKnee.value[i].copy(knee);
        uniforms.uAnkle.value[i].copy(ankle).y += 0.02 * size;
        uniforms.uFoot.value[i].compose(sole, spin.setFromEuler(turn.set(toes, way, 0, 'YXZ')), tall.setScalar(size));
      });
      uniforms.uHips.value.compose(hips, spin.setFromEuler(turn.set(0, yaw, 0, 'YXZ')), tall.setScalar(size));

      const landings = self?.dust === false ? [] : owner.deeds.log.filter(({ kind, time, strength }) => kind === 'land' && strength > SOFT && time <= cue.time && time > cue.time - LASTS).slice(-LANDINGS);
      const now = owner.trail.seen(cue.time, step)?.carried;
      const [drift, across, down] = now ? [now.x, now.z, now.y] : [0, 0, 0];
      flown.uLand.value.forEach((land, i) => {
        const deed = landings[i];
        if (!deed) return void land.set(0, 0, 0, -1);
        // Whatever they came down on has gone on since, and the dust with it.
        const then = owner.trail.seen(deed.time, step)!.carried;
        land.set(deed.at.x + drift - then.x, deed.at.y + down - then.y, deed.at.z + across - then.z, cue.time - deed.time);
        lie(ground, land.x, land.z, land.y, size, slope);
        flown.uLies.value[i].set(slope.x, slope.z);
        flown.uHard.value[i].set(ramp(deed.strength, SOFT, 22), deed.id % 97, DUST[owner.body.footing][1] * ramp(deed.strength, SOFT, 7));
      });
    },
    /** `from` points towards the brightest thing about, in the metres of the place the body is in. */
    show(light: THREE.Color, from: THREE.Vector3, kick: number) {
      uniforms.uLight.value.copy(light).multiply(LAMP);
      uniforms.uFrom.value.copy(from).normalize();
      uniforms.uKick.value = kick;
      // In the dark a line this bright would be all there is to see of them.
      uniforms.uTrim.value.copy(lit).multiplyScalar(0.16 + 0.84 * Math.min(1, 0.2126 * light.r + 0.7152 * light.g + 0.0722 * light.b));
      flown.uDust.value.copy(tint.set(DUST[who?.body.footing ?? 'floor'][0])).multiply(light);
      const { at, size, floor, up, slope, legs } = pose;
      const on = pose.shown && Number.isFinite(floor) && !!venue;
      const near = 1 / (1 + 1.6 * up);
      cast.uSlope.value.set(slope.x, slope.z);
      if (!on) {
        for (const print of cast.uPrint.value) print.w = 0;
        cast.uLong.value.y = 0;
        return;
      }
      cast.uPrint.value[0].set(at.x, floor, at.z, 0.42 * near);
      cast.uWide.value[0] = size * (0.85 + 0.35 * Math.min(4, up));
      legs.forEach(({ sole, down }, i) => {
        const high = Math.max(0, (sole.y - floor) / size);
        cast.uPrint.value[i + 1].set(sole.x, Math.min(sole.y, floor + slope.x * (sole.x - at.x) + slope.z * (sole.z - at.z)), sole.z, (0.55 * down) / (1 + 9 * high));
        cast.uWide.value[i + 1] = size * (0.27 + 0.5 * Math.min(1, high));
      });
      const level = Math.hypot(from.x, from.z);
      const [ax, az] = level > 1e-3 ? [-from.x / level, -from.z / level] : [0, 1];
      cast.uAway.value.set(ax, az);
      // Off the ground it slides away from the feet, along the light.
      const gone = Math.min(3, up) * LONG;
      cast.uFeet.value.set(at.x + ax * gone * size, floor + (slope.x * ax + slope.z * az) * gone * size, at.z + az * gone * size);
      const long = room(ax, az, gone + 1.5) - gone;
      cast.uLong.value.set(Math.max(0.01, long / LONG), long > 0.05 && up < 3 ? 0.42 * near : 0);
      const base = Math.max(at.y, floor);
      const side = (p: THREE.Vector3) => ((p.x - at.x) * -az + (p.z - at.z) * ax) / size;
      const along = (p: THREE.Vector3) => (((p.x - at.x) * ax + (p.z - at.z) * az) / LONG + Math.max(0, p.y - base)) / size;
      const { hips, chest, head } = pose;
      cast.uTrunk.value.set(side(hips), along(hips), side(chest), along(chest));
      cast.uHead.value.set(side(head), along(head), pose.curled);
      const ends = cast.uRoom.value.set(along(chest) - 0.4, along(head) + 0.22, Math.max(0.38, 0.25 + Math.abs(side(hips)), 0.38 + Math.abs(side(chest))));
      legs.forEach(({ sole, hip }, i) => {
        const [x, y] = [side(sole), along(sole)];
        cast.uStance.value[i].set(x, y, 0.7 * side(hip), along(hip));
        ends.set(Math.min(ends.x, y - 0.12), Math.max(ends.y, y + 0.12), Math.max(ends.z, Math.abs(x) + 0.12));
      });
    },
    dispose() {
      group.removeFromParent();
      quad.dispose();
      release(group);
    },
  };
}
