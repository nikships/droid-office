import * as THREE from 'three';
import { breathe } from '../../concert/turns';
import { footprint, wrap, type Owner } from '../../concert/owner';
import type { Cue } from '../score';
import { dancer, T } from './way';

/** Points along each stroke. One is laid every sixtieth of a second, from just before the floor goes black. */
const ALONG = 480;
export const EVERY = 1 / 60;
export const BEGINS = T.mirror - 0.3;
const THROWS = 12;
/** What lays a stroke, in rows of the table: the owner's hands, what they look at, each dancer's hands, and what is thrown. */
const PENS = [
  { strands: 26, tint: [1.25, 0.42, 0.85] },
  { strands: 26, tint: [0.35, 1.2, 0.85] },
  { strands: 12, tint: [0.62, 0.52, 0.36] },
  { strands: 20, tint: [1.55, 0.5, 0.11] },
  { strands: 20, tint: [1.55, 0.5, 0.11] },
  { strands: 20, tint: [0.42, 0.72, 1.35] },
  { strands: 20, tint: [0.42, 0.72, 1.35] },
  ...Array.from({ length: THROWS }, (_, i) => ({ strands: 8, tint: i % 2 ? [0.6, 1.1, 1.2] : [1.3, 0.95, 0.45] })),
] as const;
const STRANDS = PENS.reduce((sum, { strands }) => sum + strands, 0);
const DANCERS = 3;
const THROWN = DANCERS + 4;
/** Seconds a thrown line of light is on its way. */
const FLIGHT = 1.5;
/** How quickly the dance comes after the owner and round to where they look, each second, and how many seconds it is ahead of them. */
const FOLLOWS = 3;
const TURNS = 2.6;
const LEADS = 0.6;
/** Metres along their gaze at which looking about draws, a little under what they look at, in small loops. */
const GAZE = 2.6;
const EYES = 1.12;
const LOOP = 0.13;

/** The hands of one dancer at a moment, from where it stands, facing +z. */
export type Trace = (time: number, side: 1 | -1, left: THREE.Vector3, right: THREE.Vector3) => void;

/** Lorenz's attractor: two orbits that never close and never leave each other. Metres. */
const SCALE = 0.55;
const SUNK = 8.6;
/** One butterfly stands this far in front of the owner and another behind, so they are between four wings and see them face on. */
const APART = 9.5;
async function attractor(data: Float32Array) {
  const flow = (x: number, y: number, z: number, out: THREE.Vector3) => out.set(10 * (y - x), x * (28 - z) - y, x * y - (8 / 3) * z);
  const h = 0.006;
  const [a, b, c, d] = Array.from({ length: 4 }, () => new THREE.Vector3());
  let x = 0.6;
  let y = 0.9;
  let z = 14;
  const step = () => {
    flow(x, y, z, a);
    flow(x + a.x * (h / 2), y + a.y * (h / 2), z + a.z * (h / 2), b);
    flow(x + b.x * (h / 2), y + b.y * (h / 2), z + b.z * (h / 2), c);
    flow(x + c.x * h, y + c.y * h, z + c.z * h, d);
    x += (h / 6) * (a.x + 2 * b.x + 2 * c.x + d.x);
    y += (h / 6) * (a.y + 2 * b.y + 2 * c.y + d.y);
    z += (h / 6) * (a.z + 2 * b.z + 2 * c.z + d.z);
  };
  for (let i = 0; i < 4000; i++) step();
  for (let i = 0; i < ALONG * STRANDS; i++) {
    step();
    step();
    data[4 * i] = x * SCALE;
    data[4 * i + 1] = z * SCALE - SUNK;
    data[4 * i + 2] = -y * SCALE * 0.22;
    data[4 * i + 3] = 1;
    if (i % 4096 === 0) await breathe();
  }
}

const table = (data: Float32Array, width: number, height: number) => {
  const texture = new THREE.DataTexture(data as Float32Array<ArrayBuffer>, width, height, THREE.RGBAFormat, THREE.FloatType);
  texture.minFilter = texture.magFilter = THREE.NearestFilter;
  texture.needsUpdate = true;
  return texture;
};

/** Everything anybody draws on the black mirror. It stays, then winds up round the owner, then goes. */
export class Strokes {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  /** Where the dance is: the owner, or where somebody running will be in a moment. */
  readonly centre = new THREE.Vector3();
  /** The way the owner looks, a little late, and the way they looked when it began. */
  facing = 0;
  began = 0;
  private readonly orbit = new Float32Array(ALONG * STRANDS * 4);
  private readonly dance = new Float32Array(ALONG * 2 * 4);
  readonly uniforms = {
    tLaid: { value: table(new Float32Array(ALONG * PENS.length * 4), ALONG, PENS.length) },
    tOrbit: { value: table(this.orbit, ALONG, STRANDS) },
    uTime: { value: 0 },
    /** 0 as it was drawn, 1 the attractor. */
    uWind: { value: 0 },
    uCentre: { value: new THREE.Vector3() },
    uTurn: { value: 0 },
    uDoor: { value: new THREE.Vector3() },
    uLean: { value: 0 },
    uRush: { value: 0 },
    uBeat: { value: 0 },
    uGain: { value: 1 },
    /** Size of a pixel at one metre, so no strand is ever thinner than it can be drawn. */
    uPixel: { value: 0.001 },
  };
  private readonly laid = this.uniforms.tLaid.value.image.data as unknown as Float32Array;
  private readonly hands = new Float32Array(ALONG * 4 * 3);
  /** The hands of one dancer who stays on the spot, for `Pairs`. */
  readonly steps = table(this.dance, ALONG, 2);
  private readonly middles = new Float32Array(ALONG * 3);
  private readonly facings = new Float32Array(ALONG);
  /** Points that are worked out and will not change, for this owner, while the song only goes forward. */
  private done = 0;
  private last = -Infinity;
  private whose: Owner | null = null;
  private readonly landed: number[] = [];
  private readonly print = footprint();
  private readonly earlier = footprint();
  private readonly at = new THREE.Vector3();
  private readonly spot = new THREE.Vector3();

  static async build(trace: Trace) {
    const strokes = new Strokes();
    await attractor(strokes.orbit);
    const left = new THREE.Vector3();
    const right = new THREE.Vector3();
    for (let i = 0; i < ALONG; i++) {
      for (const [d, side] of ([1, -1] as const).entries()) {
        trace(BEGINS + i * EVERY, side, left, right);
        left.toArray(strokes.hands, (i * 4 + d * 2) * 3);
        right.toArray(strokes.hands, (i * 4 + d * 2 + 1) * 3);
        if (!d) {
          left.toArray(strokes.dance, i * 4);
          right.toArray(strokes.dance, (ALONG + i) * 4);
        }
      }
      if (i % 16 === 0) await breathe();
    }
    return strokes;
  }

  private constructor() {
    const geometry = new THREE.InstancedBufferGeometry();
    const strip = new Float32Array(ALONG * 2 * 3);
    const index = new Uint32Array((ALONG - 1) * 6);
    for (let i = 0; i < ALONG; i++) {
      strip.set([i, -1, 0, i, 1, 0], i * 6);
      if (i < ALONG - 1) index.set([i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2], i * 6);
    }
    geometry.setAttribute('position', new THREE.BufferAttribute(strip, 3));
    geometry.setIndex(new THREE.BufferAttribute(index, 1));
    const strands = PENS.flatMap(({ strands: n }, row) => Array.from({ length: n }, (_, i) => [row, (i + 0.5) / n - 0.5]));
    geometry.setAttribute('strand', new THREE.InstancedBufferAttribute(new Float32Array(strands.flat()), 2));
    geometry.setAttribute('tint', new THREE.InstancedBufferAttribute(new Float32Array(PENS.flatMap(({ strands: n, tint }) => Array.from({ length: n }, () => tint).flat())), 3));
    geometry.instanceCount = STRANDS;
    this.mesh = new THREE.Mesh(
      geometry,
      new THREE.ShaderMaterial({
        uniforms: this.uniforms,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneFactor,
        vertexShader: VERTEX,
        fragmentShader: /* glsl */ `
uniform float uGain;
varying float vAcross, vLight;
varying vec3 vTint;
void main() {
  // Multisampling can carry vAcross a little past the edge, and a negative number has no power of six.
  float core = max(1.0 - vAcross * vAcross, 0.0);
  gl_FragColor = vec4((vTint + 0.25 * pow(core, 6.0)) * core * vLight * uGain, 1.0);
}`,
      }),
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
  }

  /** Lays down whatever has been drawn by now. Call it before anything reads `centre`. */
  follow(time: number, owner: Owner) {
    if (owner !== this.whose || time < this.last || time - this.last > 0.25) this.done = 0;
    this.whose = owner;
    this.last = time;
    if (time < BEGINS) {
      this.centre.copy(owner.at).setY(0);
      this.facing = this.began = owner.yaw;
      return;
    }
    this.began = owner.trail.seen(BEGINS, this.print)?.yaw ?? owner.yaw;
    const drawn = THREE.MathUtils.clamp(Math.floor((time - BEGINS) / EVERY) + 1, 0, ALONG);
    for (let i = this.done; i < drawn; i++) this.lay(i, BEGINS + i * EVERY, owner);
    this.done = drawn;
    if (drawn < ALONG) {
      // The rest of every stroke is at the tip of the pen.
      this.lay(drawn, Math.max(time, BEGINS), owner);
      for (let row = 0; row < THROWN; row++) {
        const tip = (row * ALONG + drawn) * 4;
        for (let i = drawn + 1; i < ALONG; i++) this.laid.copyWithin((row * ALONG + i) * 4, tip, tip + 4);
      }
    }
    this.centre.fromArray(this.middles, Math.min(drawn, ALONG - 1) * 3);
    this.facing = this.facings[Math.min(drawn, ALONG - 1)];
  }

  show(cue: Cue, owner: Owner) {
    const { time } = cue;
    this.follow(time, owner);
    if (time < BEGINS) return;
    this.fling(time, owner);
    this.uniforms.tLaid.value.needsUpdate = true;
    this.uniforms.uTime.value = time;
    this.uniforms.uCentre.value.copy(this.centre);
  }

  private put(row: number, i: number, at: THREE.Vector3, time: number) {
    at.toArray(this.laid, (row * ALONG + i) * 4);
    this.laid[(row * ALONG + i) * 4 + 3] = time;
  }

  private lay(i: number, time: number, owner: Owner) {
    const { print, at, spot, middles } = this;
    const seen = owner.trail.seen(time, print);
    const feet = seen?.at ?? owner.at;
    const yaw = seen?.yaw ?? owner.yaw;
    const size = seen?.size ?? owner.size;
    const [s, c] = [Math.sin(yaw), Math.cos(yaw)];
    const swing = Math.sin(seen?.stride ?? 0) * 0.16;
    for (const [row, side] of [-1, 1].entries()) {
      const [across, up, ahead] = [0.46 * side, 1.04 + 0.5 * side * swing, 0.72 + side * swing];
      at.set(feet.x + (across * c - ahead * s) * size, feet.y + up * size, feet.z - (across * s + ahead * c) * size);
      this.put(row, i, at, time);
    }
    const pitch = seen?.pitch ?? owner.pitch;
    const flat = Math.cos(pitch) * GAZE;
    const across = LOOP * Math.cos(time * 8);
    const up = feet.y + EYES * size + Math.sin(pitch) * GAZE + LOOP * Math.sin(time * 8);
    this.put(2, i, at.set(feet.x - s * flat + c * across, Math.max(0.05, up), feet.z - c * flat - s * across), time);

    const gap = i ? Math.max(0, time - BEGINS - (i - 1) * EVERY) : Infinity;
    const before = owner.trail.seen(time - 0.1, this.earlier)?.at ?? feet;
    at.subVectors(feet, before)
      .multiplyScalar(LEADS / 0.1)
      .clampLength(0, 6)
      .add(feet)
      .setY(0);
    spot.fromArray(middles, Math.max(0, i - 1) * 3).lerp(at, 1 - Math.exp(-FOLLOWS * gap));
    spot.toArray(middles, i * 3);
    const was = i ? this.facings[i - 1] : yaw;
    const facing = was + wrap(yaw - was) * (1 - Math.exp(-TURNS * gap));
    this.facings[i] = facing;
    for (const [d, side] of ([1, -1] as const).entries()) {
      const turn = dancer(time, side, spot, facing, at);
      const [sin, cos] = [Math.sin(turn), Math.cos(turn)];
      for (const hand of [0, 1]) {
        const from = (i * 4 + d * 2 + hand) * 3;
        const [x, y, z] = [this.hands[from], this.hands[from + 1], this.hands[from + 2]];
        this.print.at.set(at.x + x * cos + z * sin, at.y + y, at.z - x * sin + z * cos);
        this.put(DANCERS + d * 2 + hand, i, this.print.at, time);
      }
    }
  }

  /** A line of light for each click: out of the hand, curling as it goes, and skipping off the mirror like a stone. */
  private fling(time: number, owner: Owner) {
    const thrown = owner.deeds.all('line').slice(-THROWS);
    const { at, spot } = this;
    for (let n = 0; n < THROWS; n++) {
      const deed = thrown[n];
      // A line that has landed does not change, and neither does one that was never thrown.
      const key = deed ? (time > deed.time + FLIGHT ? deed.id : NaN) : -1;
      if (this.landed[n] === key) continue;
      this.landed[n] = key;
      for (let i = 0; i < ALONG; i++) {
        if (!deed) {
          this.put(THROWN + n, i, at.set(0, -50, 0), time);
          continue;
        }
        const laid = Math.min(time, deed.time + (i / (ALONG - 1)) * FLIGHT);
        const u = laid - deed.time;
        const { toward } = deed;
        const gone = 11 * (1 - Math.exp(-1.5 * u));
        const curl = 0.14 + 0.75 * u;
        const turn = u * 9 + deed.id;
        const flat = Math.hypot(toward.x, toward.z) || 1;
        const [rx, rz] = [-toward.z / flat, toward.x / flat];
        spot.copy(toward).multiplyScalar(gone);
        at.copy(deed.at).add(spot);
        at.x += rx * Math.cos(turn) * curl;
        at.z += rz * Math.cos(turn) * curl;
        at.y = Math.abs(at.y + Math.sin(turn) * curl) + 0.02;
        this.put(THROWN + n, i, at, laid);
      }
    }
  }

  dispose() {
    this.uniforms.tLaid.value.dispose();
    this.uniforms.tOrbit.value.dispose();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}

const VERTEX = /* glsl */ `
attribute vec2 strand;
attribute vec3 tint;
uniform highp sampler2D tLaid, tOrbit;
uniform float uTime, uWind, uTurn, uLean, uRush, uBeat, uPixel;
uniform vec3 uCentre, uDoor;
varying float vAcross, vLight;
varying vec3 vTint;
float chance(float n) { return fract(sin(n * 91.345) * 47453.5453); }
vec3 place(float at, int id, out float laid) {
  float u = at / ${ALONG - 1}.0, v = strand.y;
  vec4 pen = texelFetch(tLaid, ivec2(int(at + 0.5), int(strand.x)), 0);
  laid = pen.w;
  float age = max(uTime - laid, 0.0);
  // Light left hanging in the air drifts apart like silk let go, and rises off whoever stands still.
  float loose = age / (0.5 + age);
  vec3 p = pen.xyz;
  p += vec3(sin(laid * 2.1 + v * 2.6 + strand.x), 1.6 * v + 0.35 * sin(laid * 1.3 + v * 4.0), cos(laid * 1.7 - v * 3.1)) * (0.03 * v + 0.34 * loose * abs(v) * 2.0);
  p.y = max(p.y + 0.12 * age, 0.015);
  float k = clamp(uWind * 1.6 - 0.6 * (1.0 - u), 0.0, 1.0);
  k = k * k * (3.0 - 2.0 * k);
  if (k > 0.0) {
    vec3 b = texelFetch(tOrbit, ivec2(int(at + 0.5), id), 0).xyz;
    float turn = uTurn + (1.0 - k) * 3.0;
    b.z += (id % 8 < 5 ? -1.0 : 1.0) * ${APART.toFixed(1)};
    b.xz = mat2(cos(turn), -sin(turn), sin(turn), cos(turn)) * b.xz;
    p = mix(p, uCentre + b, k * k);
  }
  vec3 way = uDoor - uCentre;
  p += normalize(vec3(way.x, 0.0, way.z) + 1e-4) * uLean * 0.03 * p.y * p.y;
  // Each strand is drawn out into a line, its near end still where it was and its far end through the door.
  float q = clamp(uRush * 2.4 - (1.0 - u) * 0.9 - 0.5 * chance(float(id) + 3.0), 0.0, 1.0);
  vec3 through = uDoor + vec3(chance(float(id)) - 0.5, 0.5 + chance(float(id) + 5.0), chance(float(id) + 7.0) - 0.5) * vec3(3.0, 5.0, 3.0) + way * 0.4;
  return mix(p, through, q * q);
}
void main() {
  int id = gl_InstanceID;
  float at = position.x, laid, other;
  vec3 world = place(at, id, laid);
  vec3 here = (viewMatrix * vec4(world, 1.0)).xyz;
  vec3 ahead = (viewMatrix * vec4(place(min(at + 1.0, ${ALONG - 1}.0), id, other), 1.0)).xyz;
  vec3 behind = (viewMatrix * vec4(place(max(at - 1.0, 0.0), id, other), 1.0)).xyz;
  vec3 side = cross(ahead - behind, here);
  float size = length(side);
  side = size > 1e-6 ? side / size : vec3(0.0);
  float away = max(-here.z, 0.05);
  float u = at / ${ALONG - 1}.0;
  float want = mix(0.011, 0.017, uWind) * (0.6 + 0.9 * chance(float(id) + 9.0));
  float wide = max(want, uPixel * away * 0.9);
  gl_Position = projectionMatrix * vec4(here + side * position.y * wide, 1.0);
  float age = uTime - laid;
  float drawn = mix(step(0.0005, age) * (0.11 + 0.5 * exp(-age * 1.4)) * smoothstep(0.0, 0.03, u), 1.0, smoothstep(0.0, 0.35, uWind));
  float pulse = fract(u * 2.0 - uTime * 0.42 + chance(float(id)));
  float flow = mix(1.0, 0.05 + 0.62 * pow(pulse, 9.0) + 0.16 * uBeat * pow(1.0 - abs(pulse * 2.0 - 1.0), 3.0), smoothstep(0.2, 0.9, uWind));
  float ends = smoothstep(0.0, 0.05, u) * smoothstep(1.0, 0.95, u);
  // On the way into the wings all of it crosses one place. Share the light out.
  float crowded = mix(1.0, 0.12, smoothstep(0.0, 0.16, uWind) * (1.0 - smoothstep(0.72, 1.0, uWind)));
  vLight = crowded * drawn * flow * mix(1.0, ends, uWind) * min(1.0, want / wide) * smoothstep(0.25, 1.5, away) * (1.0 + 1.6 * clamp(uRush, 0.0, 1.0));
  // One wing burns tangerine and the other blue-white. What the owner drew keeps half of its own colour, so they can find it.
  float c = cos(uTurn), s = sin(uTurn);
  float wing = smoothstep(-3.0, 3.0, (world.x - uCentre.x) * c - (world.z - uCentre.z) * s);
  vec3 wings = mix(vec3(0.42, 0.72, 1.35), vec3(1.55, 0.5, 0.11), wing);
  vTint = mix(tint, wings, smoothstep(0.2, 1.0, uWind) * (strand.x < 2.5 ? 0.5 : 1.0));
  vTint = mix(vTint, vec3(1.3, 1.2, 1.1), 0.45 * clamp(uRush, 0.0, 1.0));
  vAcross = position.y;
}`;
