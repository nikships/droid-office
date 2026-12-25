import * as THREE from 'three';
import { breathe } from '../../concert/turns';
import { ramp } from '../score';
import { mix, seeded } from '../stage/kit';
import { CURVE, type Chart, grownGlsl } from './chart';
import { F } from './when';

const MANY = 30_000;
/** How many calls of the owner's can be going out through them at once. */
export const CALLS = 4;
/** Metres a second a call travels from droid to droid, and how long until nobody hears it. */
export const CALLED = { speed: 95, fades: 1.9 } as const;

/** The pill they are in the end: metres from the middle to its side, and half the straight part. */
export const SHELL = { radius: 150, half: 70 } as const;

/** The red one and the blue one: how far to either side, metres from the middle of one to its side, and half its straight part. */
export const PILLS = { aside: 43, radius: 19, half: 21 } as const;
/** How far ahead the two of them are. They come up from the distance and go by. */
export const pillsCome = (time: number) => mix(-150, -24, ramp(time, F.red - 0.9, F.im - 0.1));
/** What thirty thousand of them make in the air, in the order the shader knows it by. */
const FORMS = ['ribbons', 'squadrons', 'curve', 'pills', 'shell'] as const;
type Form = (typeof FORMS)[number];
/** From when they are on their way into it, and how long the last of them takes. */
const FLIES: readonly (readonly [form: Form, from: number, takes: number])[] = [
  ['ribbons', -1e9, 1],
  ['squadrons', F.tips - 0.2, 2.6],
  ['curve', F.climb + 0.35, 1.9],
  ['pills', F.outcome + 1.5, 2],
  ['shell', F.im - 0.25, 2.4],
];

export type Called = { at: THREE.Vector3; time: number };
export type Flown = {
  time: number;
  beat: number;
  kick: number;
  /** The owner, whom they fly round. */
  owner: THREE.Vector3;
  /** About where they are, a little behind the times. */
  them: THREE.Vector3;
  /** Seconds since they broke the red one and the blue one, 0 while it is whole. */
  broke: readonly [red: number, blue: number];
  /** Radians they have rolled the formation round themselves. */
  twist: number;
  /** From the headliner's feet to its head, and how much room it takes. */
  lead: { feet: THREE.Vector3; head: THREE.Vector3; room: number };
  /** Lowest anybody flies, in the place's metres. */
  floor: number;
  chart: Chart;
  called: readonly Called[];
  fog: THREE.FogExp2;
  /** Towards the key light. */
  sun: THREE.Vector3;
  key: THREE.Color;
  shade: THREE.Color;
  /** How much of the light there is. */
  bright: number;
  /** 1 all there, 0 gone. */
  here: number;
};

const FORM_GLSL = /* glsl */ `
#define TAU 6.2831853
uniform float uTime, uBeat, uTwist, uFloor, uRisen, uNear, uLift, uCome;
uniform vec2 uBroke;
uniform vec3 uOwner, uThem;
vec2 round2(float a) { return vec2(cos(a), sin(a)); }
// A strand of them winding down the current, thin through and wide across, like starlings.
vec3 ribbons(vec4 d, out vec3 up, out vec3 front, out float arms) {
  float strand = floor(d.x * 9.0);
  float pace = 7.0 + 6.0 * sin(strand * 2.3);
  float z = 200.0 - mod(d.y * 640.0 + pace * uTime, 640.0);
  float turn = strand * 0.698 + z * 0.0082 + uTime * 0.17 + uTwist;
  float away = 78.0 + 24.0 * sin(z * 0.016 + strand * 1.9 + uTime * 0.42);
  float lie = z * 0.021 + strand * 1.3 + uTime * 0.3;
  vec2 q = vec2((d.z * 2.0 - 1.0) * (1.0 + 0.6 * d.w), (d.w - 0.5) * 2.0);
  vec2 off = round2(lie) * q.x * 15.0 + round2(lie + 1.5708) * q.y * 2.6;
  up = normalize(vec3(-sin(turn) * 0.5, cos(turn) * 0.5, -1.0));
  front = vec3(-round2(turn), 0.0);
  arms = -0.1 + 0.5 * sin(uBeat * 1.5708 + z * 0.05);
  return vec3(round2(turn) * away + off, z);
}
// Wedges of forty-one, level, each a little faster or slower than the next.
vec3 squadrons(vec4 d, out vec3 up, out vec3 front, out float arms) {
  float n = float(gl_InstanceID);
  float wedge = floor(n / 41.0);
  float m = mod(n, 41.0) - 20.0;
  vec4 h = fract(sin(vec4(wedge, wedge + 7.0, wedge + 13.0, wedge + 29.0) * 12.9898) * 43758.5453);
  float turn = h.x * TAU + uTwist * 0.7;
  float away = 34.0 + 150.0 * sqrt(h.y);
  float z = 210.0 - mod(h.z * 640.0 + (12.0 + 14.0 * h.w) * uTime, 640.0);
  up = vec3(0.0, 0.0, -1.0);
  front = vec3(0.0, -1.0, 0.0);
  arms = 0.12 + 0.12 * sin(uTime * 5.0 + abs(m) * 0.5);
  return vec3(cos(turn) * away + m * 2.5, sin(turn) * away * 0.8 + abs(m) * 0.35, z + abs(m) * 2.0) + (d.xyz - 0.5) * 0.7;
}
${grownGlsl}
// Standing on the bars of a chart, and hanging on to the sides of them.
vec3 curve(vec4 d, out vec3 up, out vec3 front, out float arms) {
  float wide = ${((2 * CURVE.half) / CURVE.columns).toFixed(4)};
  float x = (d.x * 2.0 - 1.0) * ${CURVE.half.toFixed(1)};
  float bar = floor(x / wide + 0.5);
  float top = barTop(bar, curveAt(bar * wide), uRisen, uLift);
  float z = uNear - 2.0 - ${(CURVE.long - 4).toFixed(1)} * d.y;
  float hop = abs(sin(uBeat * 3.14159 + d.z * 0.7 + z * 0.02)) * (0.5 + 0.8 * d.w);
  up = vec3(0.0, 1.0, 0.0);
  front = normalize(vec3(-x * 0.01, 0.0, 1.0));
  arms = 1.0;
  if (d.w > 0.8) {
    float side = d.x > 0.5 ? 1.0 : -1.0;
    front = vec3(side, 0.0, 0.0);
    return vec3((bar + side * 0.52) * wide, top - 1.5 - d.z * d.z * 34.0 + hop * 0.3, z);
  }
  return vec3(bar * wide + (x - bar * wide) * 0.86, top + 1.05 + hop, z);
}
vec3 onPill(vec4 d, float radius, float straight, out vec3 out1) {
  // Even over all of the skin of it.
  float share = straight / (straight + radius);
  float a = d.x * TAU;
  if (d.y < share) {
    out1 = vec3(round2(a), 0.0);
    return vec3(round2(a) * radius, (d.y / share * 2.0 - 1.0) * straight);
  }
  float h = (d.y - share) / (1.0 - share) * 2.0 - 1.0;
  out1 = vec3(round2(a) * sqrt(max(0.0, 1.0 - h * h)), h);
  return out1 * radius + vec3(0.0, 0.0, sign(h) * straight);
}
// 1 for whoever is on the far side of a whole pill, where the near side hides them.
float unseen = 0.0;
vec3 pills(vec4 d, out vec3 up, out vec3 front, out float arms, out float half1) {
  float side = d.w < 0.5 ? -1.0 : 1.0;
  vec3 n;
  vec3 p = onPill(d, ${PILLS.radius.toFixed(1)}, ${PILLS.half.toFixed(1)}, n);
  half1 = p.z * side;
  float lean = side * 0.5 + 0.12 * sin(uTime * 0.9 + side);
  float spin1 = uTime * 0.5 * side;
  mat3 turn = mat3(cos(spin1), sin(spin1), 0.0, -sin(spin1), cos(spin1), 0.0, 0.0, 0.0, 1.0);
  // Along z, then stood up and leant over.
  mat3 stand = mat3(cos(lean), sin(lean), 0.0, 0.0, 0.0, 1.0, -sin(lean), cos(lean), 0.0);
  n = stand * turn * n;
  up = normalize(cross(n, vec3(0.3, 0.2, 1.0)));
  front = n;
  arms = 0.55;
  vec3 at = stand * turn * p + uThem + vec3(side * ${PILLS.aside.toFixed(1)}, 4.0 + 3.0 * sin(uTime * 1.1 + side), uCome);
  // Broken, and everybody in it goes their own way from whoever did it.
  float broke = side < 0.0 ? uBroke.x : uBroke.y;
  unseen = smoothstep(0.12, 0.32, dot(n, normalize(at - cameraPosition))) * (1.0 - smoothstep(0.0, 0.2, broke));
  if (broke > 0.0) {
    vec3 off = at - uOwner;
    vec3 fling = normalize(off + n * 9.0 + (d.xyz - 0.5) * 24.0);
    at += fling * (14.0 + 34.0 * d.z) * (1.0 - exp(-2.6 * broke)) + vec3(0.0, sin(uTime * 3.0 + d.x * 40.0), 0.0);
    up = normalize(mix(up, fling, 0.8));
    arms = 1.0;
  }
  return at;
}
vec3 shell(vec4 d, out vec3 up, out vec3 front, out float arms) {
  vec3 n;
  vec3 p = onPill(d, ${SHELL.radius.toFixed(1)}, ${SHELL.half.toFixed(1)}, n);
  float spin1 = uTime * 0.05;
  p.xy = mat2(cos(spin1), sin(spin1), -sin(spin1), cos(spin1)) * p.xy;
  n.xy = mat2(cos(spin1), sin(spin1), -sin(spin1), cos(spin1)) * n.xy;
  up = normalize(cross(n, vec3(0.2, 0.1, 1.0)) + vec3(0.0, 0.4, 0.0));
  front = -n;
  arms = 0.6 + 0.4 * sin(uBeat * 3.14159 + p.z * 0.03);
  return p;
}
vec3 fly(int form, vec4 d, out vec3 up, out vec3 front, out float arms, out float half1) {
  half1 = unseen = 0.0;
  if (form == 0) return ribbons(d, up, front, arms);
  // Some of them go round everybody the whole time, for whoever looks the other way.
  if (form == 1 || (form < 4 && fract(d.x * 91.7) < 0.17)) return squadrons(d, up, front, arms);
  if (form == 2) return curve(d, up, front, arms);
  if (form == 3) return pills(d, up, front, arms, half1);
  return shell(d, up, front, arms);
}`;

const vertexShader = /* glsl */ `
${FORM_GLSL}
uniform int uFrom, uTo;
uniform float uSince, uTakes, uKick, uHere, uRoom, uDensity, uWhite, uBright;
uniform vec3 uFeet, uHead, uSun, uKey, uShade, uAir;
uniform vec4 uCalled[${CALLS}];
attribute vec4 aDice;
attribute vec3 aTint;
varying vec2 vAt;
flat varying vec3 vTint;
flat varying vec4 vPose;
varying vec3 vLit;
varying vec4 vAir;
void main() {
  vec3 up, front, up1, front1;
  float arms, arms1, half0, half1;
  vec3 at = fly(uTo, aDice, up, front, arms, half1);
  float k = 1.0;
  float gone = unseen;
  float late = fract(aDice.x * 7.31 + aDice.w * 3.7);
  if (uSince < uTakes) {
    k = clamp((uSince - late * uTakes * 0.5) / (uTakes * 0.5), 0.0, 1.0);
    k = k * k * (3.0 - 2.0 * k);
    vec3 was = fly(uFrom, aDice, up1, front1, arms1, half0);
    gone = mix(unseen, gone, k);
    // Nobody goes anywhere in a straight line.
    vec3 way = at - was;
    float bow = sin(k * 3.14159) * min(0.22, 14.0 / (length(way) + 1.0));
    at = mix(was, at, k) + cross(way, normalize(vec3(aDice.z - 0.5, aDice.y - 0.5, 0.6))) * bow;
    up = normalize(mix(up1, up, k) + normalize(way + 1e-3) * sin(k * 3.14159) * 1.2);
    front = normalize(mix(front1, front, k) + vec3(1e-3, 0.0, 0.0));
    arms = mix(mix(arms1, arms, k), 0.05, sin(k * 3.14159));
  }
  // Nobody flies through the headliner,
  vec3 spine = uHead - uFeet;
  vec3 off = at - uFeet - spine * clamp(dot(at - uFeet, spine) / dot(spine, spine), 0.0, 1.0);
  float near = length(off);
  at += off / max(near, 0.01) * max(0.0, uRoom - near) * (uTo == 2 ? 0.0 : 1.0);
  // between it and the owner while it sings to them,
  if (uTo > 2) {
    vec3 sight = uHead - uOwner;
    float on = clamp(dot(at - uOwner, sight) / dot(sight, sight), 0.0, 1.0);
    vec3 beside = at - uOwner - sight * on;
    float gap = length(beside);
    float room = mix(9.0, 30.0, on);
    at += beside / max(gap, 0.01) * max(0.0, room - gap) * (1.0 - smoothstep(0.96, 1.0, on));
  }
  // into the ground,
  float low = uFloor + 7.0;
  if (uTo < 2 && at.y < low) at.y = low + (low - at.y) * 0.8;
  // or into the owner, who has a clearing that goes where they go.
  vec3 from = at - uOwner;
  float d = max(length(from), 0.01);
  at += from / d * vec3(1.0, uTo == 2 ? 0.0 : 1.0, 1.0) * (uTo == 2 ? 5.0 : 13.0) * exp(-d * d / (uTo == 2 ? 60.0 : 190.0));
  float hears = 0.0;
  for (int i = 0; i < ${CALLS}; i++) {
    float age = uTime - uCalled[i].w;
    if (age < 0.0 || age > ${CALLED.fades.toFixed(1)}) continue;
    vec3 far = at - uCalled[i].xyz;
    float r = length(far);
    float w = (r - age * ${CALLED.speed.toFixed(1)}) / 9.0;
    float hit = exp(-w * w) * (1.0 - age / ${CALLED.fades.toFixed(1)});
    hears = max(hears, hit);
    at += far / max(r, 0.1) * hit * 5.0;
  }
  arms = mix(arms, 1.0, hears);
  vec3 eye = cameraPosition - at;
  float away = length(eye);
  eye /= away;
  vec3 right = normalize(cross(up, eye) + vec3(1e-4, 0.0, 0.0));
  vec3 tall = cross(eye, right);
  float along = dot(up, eye);
  float seen = max(0.34, sqrt(max(0.0, 1.0 - along * along)));
  // Never so small that they flicker.
  float size = max(1.25 + 0.35 * aDice.w, away * 0.0035);
  if (uFrom + uTo < 2) size *= smoothstep(200.0, 150.0, at.z) * smoothstep(-440.0, -360.0, at.z);
  size *= uHere * smoothstep(1.6, 3.2, away) * (1.0 - gone);
  vAt = position.xy * vec2(0.78, 1.02);
  vPose = vec4(arms, dot(front, eye), hears, seen);
  bool red = aDice.w < 0.5;
  vec3 pill = half1 > 0.0 ? vec3(0.95, 0.86, 0.72) : red ? vec3(0.86, 0.05, 0.035) : vec3(0.035, 0.2, 0.72);
  vTint = uTo == 3 ? mix(aTint, pill, k) : uFrom == 3 && k < 1.0 ? mix(half0 > 0.0 ? vec3(0.95, 0.86, 0.72) : red ? vec3(0.86, 0.05, 0.035) : vec3(0.035, 0.2, 0.72), aTint, k) : aTint;
  vTint = mix(vTint, vec3(1.0, 0.93, 0.82), uWhite);
  // Packed that close, the pale half of a pill is brighter than anything is.
  if (uTo == 3 && half1 > 0.0) vTint *= mix(1.0, 0.62, k);
  vLit = uBright * (uShade * (1.25 + 0.45 * tall.y) + uKey * vec3(max(0.0, dot(normalize(eye * 0.7 + tall * 0.45), uSun))) * 1.7);
  float thick = 1.0 - exp(-pow(away * uDensity, 2.0));
  vAir = vec4(uAir, thick);
  gl_Position = size < 0.02 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * viewMatrix * vec4(at + (right * vAt.x + tall * vAt.y * seen) * size, 1.0);
}`;

const fragmentShader = /* glsl */ `
uniform float uKick, uBright;
varying vec2 vAt;
flat varying vec3 vTint;
flat varying vec4 vPose;
varying vec3 vLit;
varying vec4 vAir;
float slab(vec2 p, vec2 half1, float r) {
  vec2 d = abs(p) - half1 + r;
  return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - r;
}
float limb(vec2 p, vec2 a, vec2 b, float r) {
  vec2 e = b - a;
  return length(p - a - e * clamp(dot(p - a, e) / dot(e, e), 0.0, 1.0)) - r;
}
void main() {
  vec2 p = vAt;
  vec2 q = vec2(abs(p.x), p.y);
  float px = max(max(fwidth(p.x), fwidth(p.y)), 0.0005);
  vec4 ink = vec4(0.0);
  vec3 glow = vec3(0.0);
  float k;
  #define LAY(shape, tone) k = clamp(0.5 - (shape) / px, 0.0, 1.0) * (1.0 - ink.a); ink += vec4((tone) * k, k);
  bool face = vPose.y > 0.0;
  float far = 1.0 - 0.7 * smoothstep(0.03, 0.12, px);
  // From far off there are no dark hands and boots, only a colour.
  float plain = smoothstep(0.04, 0.16, px);
  if (face) {
    LAY(length((q - vec2(0.085, 0.565)) * vec2(1.1, 0.9)) - 0.05, vec3(0.75, 0.9, 1.0))
    glow += vec3(0.56, 0.77, 0.9) * k * far;
  }
  LAY(slab(q - vec2(0.0, 0.56), vec2(0.185, 0.105), 0.04), mix(vec3(0.016, 0.023, 0.04) * (face ? 1.0 : 1.7), vTint, 0.75 * plain))
  LAY(slab(q - vec2(0.0, 0.58), vec2(0.25, 0.145), 0.07), vTint)
  LAY(length(p - vec2(0.0, 0.8)) - 0.05, vTint)
  glow += vTint * (0.5 + 3.0 * uKick * (1.0 - 0.7 * plain * uBright) + 6.0 * vPose.z) * k;
  float a = vPose.x * 1.35;
  vec2 hand = vec2(0.25 + 0.5 * cos(a), 0.3 + 0.5 * sin(a));
  vec2 bend = mix(vec2(0.25, 0.3), hand, 0.5) + vec2(0.0, -0.05);
  LAY(min(limb(q, vec2(0.23, 0.3), bend, 0.062), limb(q, bend, hand, 0.052)), q.x > 0.52 * abs(cos(a)) + 0.12 ? mix(vec3(0.2, 0.24, 0.32), vTint, plain) : vTint * 0.9)
  LAY(slab(q - vec2(0.0, 0.2), vec2(0.2, 0.21), 0.07), face && abs(p.y - 0.24) < 0.1 && q.x < 0.09 ? vec3(0.05, 0.03, 0.02) : vTint * mix(0.74, 1.0, plain))
  if (face && ink.a > 0.9 && length(q - vec2(0.0, 0.24)) < 0.06) glow += vec3(1.0, 0.3, 0.05) * far;
  LAY(limb(q, vec2(0.1, 0.0), vec2(0.15, -0.72), 0.066), p.y > -0.4 ? vTint * mix(0.62, 0.95, plain) : mix(vec3(0.075, 0.11, 0.17), vTint * 0.9, plain))
  if (ink.a < 0.3) discard;
  ink.rgb /= ink.a;
  // The low sun is in all of their edges, and the far ones are little but edge.
  float edge = smoothstep(0.0, 0.5, p.x * 0.6 + p.y * 0.5 + 0.2);
  vec3 c = ink.rgb * vLit * (1.0 + 0.5 * p.x) + ink.rgb * uBright * (0.18 + 0.75 * plain) + vec3(1.0, 0.8, 0.5) * uBright * edge * 0.3 * (0.4 + plain) + glow * mix(2.4, 0.35, uBright) + ink.rgb * vec3(1.0, 0.72, 0.4) * vPose.z * 1.6;
  gl_FragColor = vec4(mix(c, vAir.rgb, vAir.a), ink.a);
}`;

export type Flock = Awaited<ReturnType<typeof buildFlock>>;
/** Thirty thousand droids that fly together, on two triangles each, and what they make in the air. */
export async function buildFlock(workers: readonly { color: string }[]) {
  const random = seeded(3141);
  const dice = new Float32Array(MANY * 4);
  const tints = new Float32Array(MANY * 3);
  // None of the colours of the fields they are seen against.
  const strangers = ['#ff3a1c', '#ff3a1c', '#ffd02e', '#ffe7bd', '#ffe7bd', '#12a9e8', '#2348ff', '#ff4b98', '#ff7a14', '#79e03e', '#9a55ff'];
  const own = workers.map(({ color }) => color);
  const color = new THREE.Color();
  for (let i = 0; i < MANY; i++) {
    dice.set([random(), random(), random(), random()], i * 4);
    const from = own.length && random() < 0.3 ? own : strangers;
    color.set(from[Math.floor(random() * from.length)]).offsetHSL((random() - 0.5) * 0.02, 0, (random() - 0.5) * 0.08);
    tints.set([color.r, color.g, color.b], i * 3);
    if (i % 2048 === 0) await breathe();
  }
  const card = new THREE.PlaneGeometry(2, 2);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.index = card.index;
  geometry.setAttribute('position', card.attributes.position);
  geometry.setAttribute('aDice', new THREE.InstancedBufferAttribute(dice, 4));
  geometry.setAttribute('aTint', new THREE.InstancedBufferAttribute(tints, 3));
  geometry.instanceCount = MANY;
  const uniforms = {
    uTime: { value: 0 },
    uBeat: { value: 0 },
    uKick: { value: 0 },
    uTwist: { value: 0 },
    uFloor: { value: -1e4 },
    uRisen: { value: 0 },
    uNear: { value: 0 },
    uLift: { value: 0 },
    uCome: { value: 0 },
    uBroke: { value: new THREE.Vector2() },
    uThem: { value: new THREE.Vector3() },
    uFrom: { value: 0 },
    uTo: { value: 0 },
    uSince: { value: 0 },
    uTakes: { value: 1 },
    uHere: { value: 1 },
    uRoom: { value: 1 },
    uDensity: { value: 0 },
    uWhite: { value: 0 },
    uBright: { value: 1 },
    uOwner: { value: new THREE.Vector3() },
    uFeet: { value: new THREE.Vector3() },
    uHead: { value: new THREE.Vector3(0, 1, 0) },
    uSun: { value: new THREE.Vector3(0, 1, 0) },
    uKey: { value: new THREE.Color() },
    uShade: { value: new THREE.Color() },
    uAir: { value: new THREE.Color() },
    uCalled: { value: Array.from({ length: CALLS }, () => new THREE.Vector4(0, 0, 0, -1e3)) },
  };
  const mesh = new THREE.Mesh(geometry, new THREE.ShaderMaterial({ uniforms, vertexShader, fragmentShader, side: THREE.DoubleSide, alphaToCoverage: true }));
  mesh.frustumCulled = false;
  return {
    mesh,
    update({ time, beat, kick, owner, them, broke, twist, lead, floor, chart, called, fog, sun, key, shade, bright, here }: Flown) {
      const n = FLIES.findLastIndex(([, from]) => time >= from);
      const [form, from, takes] = FLIES[n];
      mesh.visible = here > 0.01;
      uniforms.uTime.value = time;
      uniforms.uBeat.value = beat;
      uniforms.uKick.value = kick;
      uniforms.uTwist.value = twist;
      uniforms.uFloor.value = floor;
      uniforms.uRisen.value = chart.risen;
      uniforms.uNear.value = chart.near;
      uniforms.uLift.value = chart.lift;
      uniforms.uTo.value = FORMS.indexOf(form);
      uniforms.uFrom.value = FORMS.indexOf(FLIES[Math.max(0, n - 1)][0]);
      uniforms.uSince.value = time - from;
      uniforms.uTakes.value = takes;
      uniforms.uHere.value = here;
      uniforms.uRoom.value = lead.room;
      uniforms.uFeet.value.copy(lead.feet);
      uniforms.uHead.value.copy(lead.head);
      uniforms.uOwner.value.copy(owner);
      uniforms.uThem.value.copy(them);
      uniforms.uCome.value = pillsCome(time);
      uniforms.uBroke.value.set(...broke);
      uniforms.uDensity.value = fog.density;
      uniforms.uAir.value.copy(fog.color).multiplyScalar(bright);
      uniforms.uSun.value.copy(sun);
      uniforms.uKey.value.copy(key);
      uniforms.uShade.value.copy(shade);
      uniforms.uBright.value = bright;
      uniforms.uWhite.value = ramp(time, F.im, F.white + 0.5);
      for (const [i, slot] of uniforms.uCalled.value.entries()) {
        const call = called.at(-1 - i);
        if (call) slot.set(call.at.x, call.at.y, call.at.z, call.time);
        else slot.w = -1e3;
      }
    },
  };
}
