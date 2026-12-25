import * as THREE from 'three';
import { WORKER_PIVOTS as PIVOT } from '../../character/worker-model';
import { BONE, droidLods } from '../../concert/crowd/droid';
import type { Owner } from '../../concert/owner';
import { seeded } from '../../concert/crowd/seating';
import { ramp } from '../score';
import { GLOBE_GLSL } from './globe';
import { DOORS, KERB, lawnAt, towers } from './plan';
import { beatOf, inPark, MARKET, STREET, T } from './way';

type Point = readonly [x: number, z: number];
export type Runner = {
  /** Where they were, the corners they turn on the way, and the grass they sit down in. */
  way: readonly Point[];
  /** Metres to each corner. */
  far: readonly number[];
  /** How many of those they manage before the stars come out. Then they sit down wherever they are. */
  stops: number;
  indoors: boolean;
  /** Beats after the last landing awning gave that they hear about it, and metres a second. */
  late: number;
  pace: number;
  dice: number;
  size: number;
};
/** Lanes down a quay: none of them through a lamp or a parked car. */
const LANES = [15.9, 16.5, 18.6, 19.3, 20, 23, 23.7, 24.3] as const;
/** How many come out of each door, and how many are in the street already. */
const EACH = 16;
const ON_DECK = 96;
/** And lanes over the market, clear of the stalls for as long as those are up. */
const ALLEYS = [2.7, 3.2, 8.7, 9.3] as const;
const PLANKS = [1.4, 2.7, 4.2, 5.8, 7.4, 9.3, 11, 12.6] as const;
/** When the doors open, and when the ones in the street set off. */
const OPEN = 4.2;
const OFF = 4;
/** On deck, the furthest from the owner hear it this many beats after the nearest. */
const HEARS = 3;
/** When whoever is still running gives up and looks at the sky, in beats. */
const ENOUGH = 24.6;
/** Their own grass, just inside the railing: metres from the middle of the park, and between one and the next. */
const FRONT = { from: 66, to: 79, apart: 1.1 } as const;
/** Whether the strip of grass at the gate is theirs here. The rest of the town lies down everywhere else. */
export const theirs = (x: number, z: number) => z < 0 && Math.abs(Math.atan2(x, -z)) < 0.62 && Math.hypot(x, z) > FRONT.from - 1.2;

const between = (a: Point, b: Point) => Math.hypot(b[0] - a[0], b[1] - a[1]);
/** Everybody who runs: the ones in the market when the owner comes down, and one after another out of every door on the avenue. */
export function runners(): Runner[] {
  const random = seeded(61);
  const out: Runner[] = [];
  const seats: Point[] = [];
  /** A free place on their own side, so that nobody crosses in front of the owner. */
  const seatOn = (side: number): Point => {
    for (;;) {
      const [turn, away] = [side * (0.03 + 0.55 * random()), FRONT.from + (FRONT.to - FRONT.from) * random()];
      const seat: Point = [Math.sin(turn) * away, -Math.cos(turn) * away];
      if (seats.some((other) => between(other, seat) < FRONT.apart)) continue;
      seats.push(seat);
      return seat;
    }
  };
  const add = (start: Point, side: number, indoors: boolean, late: number) => {
    const pick = (lanes: readonly number[]) => side * lanes[Math.floor(random() * lanes.length)];
    const lane = pick(LANES);
    // The railing round the park has only the one gate.
    const gate: Point = [Math.sign(lane) * (15.8 + random() * 2.2), -KERB - 15];
    const way: Point[] = [start];
    const onto = Math.max(start[1], MARKET.to + 6);
    if (indoors ? random() < 0.55 && start[1] < MARKET.from - 24 : Math.abs(start[0]) < 14) {
      // Over the market, past the owner, and off its far corner on to the quay.
      const plank = indoors ? pick(PLANKS) : pick(ALLEYS);
      if (indoors) way.push([side * 16.4, onto + 4]);
      way.push([plank, onto + (indoors ? 16 : 3)], [plank, Math.max(onto + (indoors ? 17 : 4), MARKET.from - 20 + Math.abs(plank))]);
      way.push([Math.sign(lane) * (16 + random()), MARKET.from + 1]);
    } else way.push([lane, Math.min(-KERB - 20, start[1] + 1.5 + Math.abs(lane - start[0]) * (indoors ? 0.35 : 0.8))], [lane, -KERB - 22]);
    way.push(gate, seatOn(Math.sign(lane)));
    const far = way.map((_, i) => way.slice(1, i + 1).reduce((sum, point, k) => sum + between(way[k], point), 0));
    const pace = 9.4 + random() * 3.6;
    const seconds = beatOf(ENOUGH) - beatOf(indoors ? OPEN + late : OFF + late + HEARS);
    out.push({ way, far, stops: Math.min(far[far.length - 1], pace * (seconds - 0.25)), indoors, late, pace, dice: random(), size: 1.02 + random() * 0.2 });
  };
  for (let i = 0; i < ON_DECK; i++) {
    // In the alleys between the stalls, and along the quays.
    const row = Math.floor(random() * 10);
    const quay = i % 3 === 0;
    const x = quay ? (random() < 0.5 ? -1 : 1) * (16 + random() * 7) : (Math.floor(random() * 6) - 2.5) * 6 + (random() - 0.5) * 0.5;
    const z = quay ? MARKET.from - random() * 88 : MARKET.from - 0.8 - row * 9.5 + (random() - 0.5) * 1.6;
    add([x, z], Math.sign(x) || 1, false, random() * 0.4);
  }
  for (const {
    tiers: [{ x, z, w }],
  } of towers()) {
    if (Math.abs(x) > 60 || z > -KERB || z < -300) continue;
    const side = Math.sign(x);
    for (const door of [-DOORS, DOORS]) for (let i = 0; i < EACH; i++) add([side * (Math.abs(x) - w / 2 + 1.6), z + door + (random() - 0.5) * 0.9], side, true, i * 0.36 + random() * 0.2 + Math.max(0, -150 - z) * 0.012);
  }
  return out;
}

const spot = { x: 0, z: 0 };
/** Where somebody is so many metres along, with the corners taken off. */
function along({ way, far, stops }: Runner, metres: number): { x: number; z: number } {
  const s = Math.max(0, Math.min(stops, metres));
  let i = 1;
  while (i < far.length - 1 && s > far[i]) i++;
  const k = (s - far[i - 1]) / Math.max(0.01, far[i] - far[i - 1]);
  spot.x = way[i - 1][0] + (way[i][0] - way[i - 1][0]) * k;
  spot.z = way[i - 1][1] + (way[i][1] - way[i - 1][1]) * k;
  return spot;
}
export type Running = {
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** From 0 to 1: how much they are running, whether they have sat down, how glad they are, and whether they can be seen at all. */
  run: number;
  sit: number;
  joy: number;
  shown: number;
};
const ROUND = 1.7;
/** And from the middle of the giant's hand or arm. */
const ARM = 8;
/** Where one of them is at a moment, stepping round whoever is at `me`. Nothing here depends on the moment before. */
export function runningAt(runner: Runner, time: number, me: { x: number; y: number; z: number }, hand: { x: number; z: number } | null, out: Running): Running {
  const { way, stops, indoors, late, pace, dice } = runner;
  const [startX, startZ] = way[0];
  // The nearest to the owner hear it first.
  const leaves = indoors ? OPEN + late : OFF + late + Math.min(HEARS, Math.hypot(startX - me.x, startZ - me.z) * 0.02);
  const since = Math.max(0, time - beatOf(leaves));
  const gone = pace * (since < 0.5 ? since * since : since - 0.25);
  const left = stops - gone;
  const ahead = along(runner, gone + 1.4);
  const [ax, az] = [ahead.x, ahead.z];
  const behind = along(runner, gone - 1.4);
  out.x = gone < 1.4 ? startX + ((ax - startX) * gone) / 1.4 : (ax + behind.x) / 2;
  out.z = gone < 1.4 ? startZ + ((az - startZ) * gone) / 1.4 : (az + behind.z) / 2;
  out.run = ramp(gone, 0, 1.2) * ramp(left, 0, 2.2);
  const heading = Math.atan2(ax - behind.x, az - behind.z);
  const facing = indoors ? heading : Math.atan2(me.x - out.x, me.z - out.z);
  const settled = 1 - ramp(left, -6, 0.5);
  // In the grass they all turn to the north, where the light went.
  const target = settled > 0 ? Math.PI + (dice - 0.5) * 0.7 : heading;
  const from = settled > 0 ? heading : facing;
  const by = settled > 0 ? settled : ramp(gone, 0, 1.6);
  out.yaw = from + Math.atan2(Math.sin(target - from), Math.cos(target - from)) * by;
  out.sit = 1 - ramp(left, -14, -5);
  out.joy = settled > 0 ? 1 - out.sit : out.run > 0.02 ? (dice > 0.62 ? 1 : 0.12) : 0.35 + 0.65 * dice;
  out.shown = indoors && since <= 0 ? 0 : 1;
  const [dx, dz] = [out.x - me.x, out.z - me.z];
  const close = Math.hypot(dx, dz);
  if (close < ROUND * 2 && Math.abs(me.y - STREET) < 4) {
    const wide = Math.max(0.05, close);
    const push = ROUND * (1 - close / (ROUND * 2)) ** 2 * 1.6;
    out.x += ((close > 0.05 ? dx : 1) / wide) * push;
    out.z += (dz / wide) * push;
  }
  if (hand && !inPark(out.x, out.z)) {
    // Round the ends of its fingers, and never through its arm.
    const past = ramp(hand.z + 15 - out.z, 0, 9);
    const side = out.x - hand.x || dice - 0.5;
    if (past > 0 && Math.abs(side) < ARM) out.x += Math.sign(side) * (ARM - Math.abs(side)) * past;
  }
  out.y = inPark(out.x, out.z) ? lawnAt(out.x, out.z) : STREET;
  if (hand && Math.abs(out.x) < 16 && out.z < MARKET.from) {
    // Everybody on the planks goes up with them when the hand comes down.
    const off = Math.hypot(out.x - hand.x, out.z - hand.z);
    const up = (time - T.slap - off / 70) / (0.35 + 0.3 * dice);
    if (up > 0 && up < 1) {
      out.y += 4 * up * (1 - up) * (1 + 2.2 * dice) * Math.exp(-off * 0.03);
      out.joy = Math.max(out.joy, 1);
    }
  }
  return out;
}

const f = (x: number) => x.toFixed(4);
const v = ({ x, y, z }: THREE.Vector3) => `vec3(${f(x)}, ${f(y)}, ${f(z)})`;
const vertexShader = /* glsl */ `
attribute vec4 aPaint, aJoint, aPlace, aHow, aCoat;
varying vec3 vPaint, vEmit, vN, vAt;
uniform float uBeat, uTime, uShoes;
mat3 rx(float a) { float s = sin(a), c = cos(a); return mat3(1.0, 0.0, 0.0, 0.0, c, s, 0.0, -s, c); }
mat3 ry(float a) { float s = sin(a), c = cos(a); return mat3(c, 0.0, -s, 0.0, 1.0, 0.0, s, 0.0, c); }
mat3 rz(float a) { float s = sin(a), c = cos(a); return mat3(c, s, 0.0, -s, c, 0.0, 0.0, 0.0, 1.0); }
void turn(inout vec3 p, inout vec3 n, vec3 pivot, mat3 m) { p = m * (p - pivot) + pivot; n = m * n; }
void main() {
  float run = aHow.x, sit = aHow.y, joy = aHow.z, dice = aHow.w;
  int bone = int(aJoint.x + 0.5);
  float side = position.x < 0.0 ? -1.0 : 1.0;
  vec3 mirror = vec3(side, 1.0, 1.0);
  vec3 p = position, n = normal;
  // A step on every half beat, and a hop on the beat for whoever is only watching.
  float stride = 3.14159265 * (2.0 * uBeat + dice * 2.0);
  float swing = sin(stride) * run, cross1 = cos(stride) * run * side;
  float hop = pow(abs(sin(3.14159265 * (uBeat + dice * 0.2))), 1.4) * joy * (1.0 - run) * (1.0 - sit);
  float wave = sin(uTime * (7.0 + 3.0 * dice) + dice * 40.0) * 0.25 * joy;
  bool arm = bone >= ${BONE.armL} && bone <= ${BONE.foreR};
  bool leg = bone >= ${BONE.thighL} && bone <= ${BONE.footR};
  if (arm) {
    float up = joy * (1.0 - sit);
    float elbow = mix(mix(-0.3, -1.5, run), -0.4, up);
    float shoulder = mix(0.85 * swing * side - 0.1, -2.7, up);
    float spread = side * mix(0.16, 0.42, up) + wave * up;
    // Sat back on their hands.
    elbow = mix(elbow, -0.05, sit); shoulder = mix(shoulder, 0.85, sit); spread = mix(spread, side * 0.3, sit);
    if (bone >= ${BONE.foreL}) turn(p, n, ${v(PIVOT.forearmR)} * mirror, rx(elbow));
    turn(p, n, ${v(PIVOT.armR)} * mirror, rz(spread) * rx(shoulder));
  }
  if (bone == ${BONE.eye}) p.y = mix(p.y, ${f(PIVOT.eyeL.y)}, 0.9 * step(0.985, sin(uTime * 0.9 + dice * 60.0)));
  if (bone == ${BONE.head} || bone == ${BONE.eye}) turn(p, n, ${v(PIVOT.neck)}, rx(-0.12 * run - 0.55 * sit - 0.3 * joy * (1.0 - run)) * ry(0.5 * sin(uTime * 0.5 + dice * 50.0) * (1.0 - run)));
  if (bone == ${BONE.rotor}) turn(p, n, ${v(PIVOT.rotor)}, rz(uTime * 9.0));
  if (!leg) turn(p, n, vec3(0.0, ${f(PIVOT.thighL.y)}, 0.0), rx(0.2 * run - 0.42 * sit) * ry(0.14 * swing));
  else {
    float thigh = mix(-0.8 * swing * side - 0.24 * run, -1.42 - 0.1 * side * dice, sit);
    float shin = mix(run * (0.35 + 1.0 * pow(max(0.0, cross1), 1.2)) + hop * 0.5, 0.25 + 0.4 * dice, sit);
    float foot = mix(-0.12 + 0.3 * max(0.0, -swing * side), -0.2, sit);
    if (bone >= ${BONE.footL}) turn(p, n, ${v(PIVOT.footR)} * mirror, rx(foot));
    if (bone >= ${BONE.shinL}) turn(p, n, ${v(PIVOT.shinR)} * mirror, rx(shin));
    turn(p, n, ${v(PIVOT.thighR)} * mirror, rx(thigh - 0.25 * hop));
  }
  p.y += 0.13 * abs(sin(stride + 0.6)) * run - 0.04 * run + 0.3 * hop - ${f(PIVOT.thighL.y - 0.17)} * sit;
  mat3 facing = ry(aPlace.w);
  vec4 at = vec4(facing * p * aCoat.a + aPlace.xyz, 1.0);
  vAt = at.xyz;
  vN = facing * n;
  vec3 own = aPaint.rgb / 255.0; own *= own;
  int kind = int(aPaint.a + 0.5);
  vPaint = kind == 1 || kind == 4 ? aCoat.rgb * own : kind == 2 ? vec3(0.55, 0.6, 0.68) : own;
  // Shoes off, once they are on the grass.
  if (bone >= ${BONE.footL} && length(aPlace.xz) < ${KERB.toFixed(1)}) vPaint = mix(aCoat.rgb, vec3(1.0), 0.4);
  vEmit = kind == 3 ? vec3(0.62, 0.85, 1.0) : kind == 4 ? aCoat.rgb : vec3(0.0);
  gl_Position = projectionMatrix * viewMatrix * at;
}`;
const fragmentShader = /* glsl */ `
varying vec3 vPaint, vEmit, vN, vAt;
uniform vec3 uAir, uHigh;
uniform float uStars, uTown, uDoors;
${GLOBE_GLSL}
void main() {
  vec3 n = normalize(vN);
  vec3 eye = normalize(cameraPosition - vAt);
  float grass = smoothstep(${(KERB + 14).toFixed(1)}, ${(KERB - 4).toFixed(1)}, length(vAt.xz));
  // The lobbies are the last lights in the street, on either side of them.
  float door = uDoors * (1.0 - grass) * max(0.0, 0.35 + 0.65 * n.x * sign(vAt.x)) * 1.5 / (1.0 + 0.06 * pow(max(0.0, 27.0 - abs(vAt.x)), 2.0));
  vec3 light = uHigh * (1.3 + 0.7 * n.y) + uAir * 0.7 + vec3(1.0, 0.7, 0.4) * (0.35 * uTown + door + 0.12 * grass) + vec3(0.08, 0.11, 0.18) * uStars * (0.7 + 0.3 * n.y);
  light += dayOn(vAt, n);
  float rim = pow(1.0 - max(0.0, dot(n, eye)), 2.6);
  vec3 c = vPaint * light + rim * (0.2 + vPaint) * (uHigh * 1.4 + uAir * 0.5 + vec3(1.0, 0.7, 0.4) * door * 0.7 + vec3(0.1, 0.15, 0.24) * uStars);
  c = mix(c, uAir * 0.9, 0.7 * (1.0 - exp(-max(0.0, length(cameraPosition - vAt) - 60.0) / 420.0)));
  gl_FragColor = vec4(c + vEmit, 1.0);
}`;

/** Metres within which somebody has rivets, and a face. */
const NEAR = 11;
const MIDDLE = 30;
export type Street = {
  group: THREE.Group;
  /** `hand` is the middle of the headliner's, while it lies in the street. */
  update(time: number, owner: Owner, shown: boolean, hand: THREE.Vector3 | null): void;
};

/** Everybody running for the park, posed in the shader and put in their places here. */
export function buildRunners(shared: Record<string, THREE.IUniform>, colors: readonly string[]): Street {
  const all = runners();
  const coats = all.map(({ size }, i) => [...new THREE.Color(colors[(i * 7) % colors.length]).toArray(), size]);
  const group = new THREE.Group();
  const material = new THREE.ShaderMaterial({ uniforms: shared, vertexShader, fragmentShader });
  const [full, middle, , far] = droidLods();
  const tiers = [
    { geometry: full, most: 40, within: NEAR },
    { geometry: middle, most: 160, within: MIDDLE },
    { geometry: far, most: all.length, within: Infinity },
  ].map(({ geometry, most, within }) => {
    const drawn = new THREE.InstancedBufferGeometry();
    drawn.index = geometry.index;
    for (const [name, attribute] of Object.entries(geometry.attributes)) drawn.setAttribute(name, attribute);
    const lists = ['aPlace', 'aHow', 'aCoat'].map((name) => {
      const list = new THREE.InstancedBufferAttribute(new Float32Array(most * 4), 4).setUsage(THREE.DynamicDrawUsage);
      drawn.setAttribute(name, list);
      return list;
    });
    drawn.instanceCount = 0;
    const mesh = new THREE.Mesh(drawn, material);
    mesh.frustumCulled = false;
    group.add(mesh);
    return { geometry: drawn, lists, most, within };
  });
  const now: Running = { x: 0, y: 0, z: 0, yaw: 0, run: 0, sit: 0, joy: 0, shown: 0 };
  return {
    group,
    update(time, { at, eye, ahead }, shown, hand) {
      group.visible = shown;
      if (!shown) return;
      for (const tier of tiers) tier.geometry.instanceCount = 0;
      all.forEach((runner, i) => {
        runningAt(runner, time, at, hand, now);
        if (!now.shown) return;
        const [dx, dy, dz] = [now.x - eye.x, now.y - eye.y, now.z - eye.z];
        const away = Math.hypot(dx, dy, dz);
        // Well behind them, nobody has to be drawn.
        if (away > 6 && dx * ahead.x + dy * ahead.y + dz * ahead.z < -0.1 * away) return;
        const tier = tiers.find(({ within, most, geometry }) => away < within && geometry.instanceCount < most);
        if (!tier) return;
        const slot = tier.geometry.instanceCount++ * 4;
        const [place, how, coat] = tier.lists.map(({ array }) => array as Float32Array);
        place.set([now.x, now.y, now.z, now.yaw], slot);
        how.set([now.run, now.sit, now.joy, runner.dice], slot);
        coat.set(coats[i], slot);
      });
      for (const { lists, geometry } of tiers)
        for (const list of lists) {
          list.clearUpdateRanges();
          list.addUpdateRange(0, geometry.instanceCount * 4);
          list.needsUpdate = true;
        }
    },
  };
}
