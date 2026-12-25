import * as THREE from 'three';
import type { Deeds, Owner } from './owner';
import type { Cue, Score } from './score';
import { distance, type Solid, type Venue } from './venue';

/** How many thrown things can be in the air or still bursting at once. */
const HANDFUL = 24;
/** How often one comes back off something before it stays down. */
const BOUNCES = 3;
/** Something it came off: seconds after it left the hand, and where to and how fast from there. */
export type Hit = { after: number; at: THREE.Vector3; velocity: THREE.Vector3; on: Solid | null };
/** One throw, from the hand to the beat it bursts on. Lengths are in sizes of the owner who threw it, and `size` is theirs. */
export type Thrown = { id: number; size: number; from: THREE.Vector3; velocity: THREE.Vector3; gravity: number; at: number; burst: number; hits: readonly Hit[]; floor: number };
/** What a click throws when it has nothing better to do. `burst` is always on a beat. */
export type Throwable = { group: THREE.Group; show(thrown: readonly Thrown[], time: number): void; dispose(): void };

/** Sizes a second. Whoever is moving throws that much harder, or they would run into it. */
const THROW = 20;
/** How far off, in sizes, something can still be hit, and how much harder each size of that is thrown at. */
const REACH = 40;
const HARDER = 0.5;
const GRAVITY = 9.8;
/** Half as thick as a thrown thing is, for what it comes off. */
const THICK = 0.1;
/** Share of the speed a thing keeps into what it hits, and along it. */
const SPRINGY = 0.55;
const SLIDES = 0.85;
/** Bursts are over, and the slot free, this many seconds after the beat they land on. */
const SPENT = 4;

/** The beat a thrown thing bursts on: the next one, unless it would go off in the owner's face. */
const burstBeat = (beat: number, least = 0.6): number => Math.ceil(beat + least - 1e-6);

/** Seconds a hand takes to come past the ear. What it throws leaves it then, from wherever they have got to. */
export const RELEASE = 0.1;

const spot = new THREE.Vector3();
const normal = new THREE.Vector3();
const struck: { on: Solid | null } = { on: null };
/** Whether a point, in the place's metres, is in something, which way is out of it, and what it is. */
function inside(venue: Venue, { x, y, z }: THREE.Vector3, size: number): boolean {
  const thick = THICK * size;
  struck.on = null;
  for (const solid of venue.solids ?? []) {
    const over = solid.top + thick - y;
    const under = y + thick - (solid.bottom ?? -Infinity);
    if (over <= 0 || under <= 0) continue;
    // Most of a place is nowhere near, and this is asked hundreds of times a throw.
    const wide = thick + (solid.radius ?? solid.half![0] + solid.half![1]);
    if (Math.abs(x - solid.x) > wide || Math.abs(z - solid.z) > wide) continue;
    const beside = thick - distance(solid, x, z);
    if (beside <= 0) continue;
    struck.on = solid;
    // Out by the nearest way.
    if (over <= beside && over <= under) normal.set(0, 1, 0);
    else if (under < beside) normal.set(0, -1, 0);
    else {
      const e = 0.01 * size;
      normal.set(distance(solid, x + e, z) - distance(solid, x - e, z), 0, distance(solid, x, z + e) - distance(solid, x, z - e)).normalize();
    }
    return true;
  }
  const ground = venue.ground(x, z, y);
  if (!(y - thick < ground)) return false;
  const e = 0.2 * size;
  const slope = (a: number, b: number) => (Number.isFinite(a - b) ? (a - b) / (2 * e) : 0);
  normal.set(-slope(venue.ground(x + e, z, y), venue.ground(x - e, z, y)), 1, -slope(venue.ground(x, z + e, y), venue.ground(x, z - e, y))).normalize();
  return true;
}

/**
 * Throws something out of the owner's right hand, or their left at -1, that goes through whatever is in the middle of
 * their view and off everything solid on its way. All of it is settled here, so that a moment can be asked for again.
 */
export function toss({ deeds, eye, ahead, size, velocity: own }: Owner, cue: Cue, venue: Venue, { beatAt, timeOfBeat }: Pick<Score, 'beatAt' | 'timeOfBeat'>, side: 1 | -1 = 1): Thrown {
  const right = new THREE.Vector3(-ahead.z, 0, ahead.x).normalize();
  const up = new THREE.Vector3().crossVectors(right, ahead);
  const hand = eye
    .clone()
    .addScaledVector(right, 0.24 * side * size)
    .addScaledVector(up, 0.03 * size)
    .addScaledVector(ahead, 0.55 * size);
  // With their nose against a wall the hand is through it, and what they throw has to start on their side.
  for (let back = 0; back < 8 && inside(venue, hand, size); back++) hand.lerp(eye, 0.25);
  let speed = THROW + Math.max(0, own.dot(ahead)) / size;
  let burst = timeOfBeat(burstBeat(cue.beat));
  // What they are looking at, or the air they are looking into as far as it gets by the next beat.
  let far = REACH;
  for (let along = 0.6; along < far; along += 0.12) if (inside(venue, spot.copy(eye).addScaledVector(ahead, along * size), size)) far = along;
  if (far < REACH) {
    speed += HARDER * far;
    burst = Math.max(burst, timeOfBeat(Math.ceil(beatAt(cue.time + far / speed) - 1e-6)));
  } else far = speed * (burst - cue.time);
  const lasts = burst - cue.time;
  const gravity = GRAVITY * (venue.gravity ?? 1);
  const takes = Math.max(0.06, far / speed);
  const from = hand.clone().divideScalar(size);
  const velocity = spot.copy(eye).divideScalar(size).addScaledVector(ahead, far).sub(from).divideScalar(takes).clone();
  velocity.y += 0.5 * gravity * takes;

  const deed = deeds.note('throw', cue.time, hand, ahead);
  const hits: Hit[] = [];
  const thrown: Thrown = { id: deed.id, size, from, velocity, gravity, at: cue.time, burst, hits, floor: -1e6 };
  const at = new THREE.Vector3();
  const pace = new THREE.Vector3();
  const metres = new THREE.Vector3();
  // In steps shorter than anything it could go through is thick.
  for (let after = 0; after < lasts && hits.length < BOUNCES; after += Math.min(1 / 240, THICK / pace.length())) {
    whereabouts(thrown, after, at, pace);
    if (!inside(venue, metres.copy(at).multiplyScalar(size), size)) continue;
    const into = pace.dot(normal);
    if (into >= 0) continue;
    pace.addScaledVector(normal, -into).multiplyScalar(SLIDES);
    // The last time it has nothing left to come up with, and runs along whatever it is on.
    if (hits.length < BOUNCES - 1) pace.addScaledVector(normal, -into * (struck.on?.bounce ?? SPRINGY));
    hits.push({ after, at: at.clone(), velocity: pace.clone(), on: struck.on });
  }
  whereabouts(thrown, lasts, at);
  metres.copy(at).multiplyScalar(size);
  // What is left of it comes down on whatever is under it then.
  let floor = venue.ground(metres.x, metres.z, metres.y);
  for (const solid of venue.solids ?? []) if (solid.top < metres.y && solid.top > floor && distance(solid, metres.x, metres.z) < 0) floor = solid.top;
  if (Number.isFinite(floor)) thrown.floor = floor / size;
  deed.thrown = thrown;
  return thrown;
}

/** Where a throw is so many seconds after it left the hand, and how fast it is going, in the sizes it is in. */
export function whereabouts({ from, velocity, gravity, hits }: Thrown, after: number, out: THREE.Vector3, pace?: THREE.Vector3): THREE.Vector3 {
  let last: Hit | null = null;
  for (const hit of hits) if (hit.after < after) last = hit;
  const t = after - (last?.after ?? 0);
  const pull = last && hits.indexOf(last) === BOUNCES - 1 ? 0 : gravity;
  const goes = last?.velocity ?? velocity;
  out.copy(last?.at ?? from).addScaledVector(goes, t);
  out.y -= 0.5 * pull * t * t;
  if (pace) pace.copy(goes).setY(goes.y - pull * t);
  return out;
}

/** Everything in the air in a place, or still bursting, from what the owner threw there. */
export function inFlight({ log }: Deeds, { time }: Pick<Cue, 'time'>): Thrown[] {
  const live: Thrown[] = [];
  for (const { thrown } of log) if (thrown && time < thrown.burst + SPENT) live.push(thrown);
  return live.slice(-HANDFUL);
}

const FLIGHT = /* glsl */ `
#ifndef PI
#define PI 3.14159265
#endif
uniform float uTime, uSoft, uSize;
uniform vec4 uFrom[${HANDFUL}], uVelocity[${HANDFUL}], uHow[${HANDFUL}], uHits[${HANDFUL * BOUNCES * 2}];
const vec4 GONE = vec4(2.0, 2.0, 2.0, 1.0);
// How fast the last one asked for was going.
vec3 went;
vec3 flight(int i, float t) {
  vec3 p = uFrom[i].xyz;
  went = uVelocity[i].xyz;
  float since = 0.0, pull = uHow[i].x;
  for (int k = 0; k < ${BOUNCES}; k++) {
    vec4 hit = uHits[(i * ${BOUNCES} + k) * 2];
    if (hit.w >= t) break;
    vec4 off = uHits[(i * ${BOUNCES} + k) * 2 + 1];
    p = hit.xyz;
    went = off.xyz;
    since = hit.w;
    pull = off.w;
  }
  t -= since;
  p += went * t - vec3(0.0, 0.5 * pull * t * t, 0.0);
  went.y -= pull * t;
  return p;
}
// A far throw would be a speck. Against a wall the hand can be pushed back almost to the eyes;
// keep the throw and its glow out of the lens until they clear it.
float seen(vec3 p) {
  float depth = -(modelViewMatrix * vec4(p, 1.0)).z / uSize;
  return smoothstep(0.1, 0.55, depth) * pow(max(1.0, depth / 8.0), 0.7);
}
// A point of something that faces the eye, off to the side of its middle and nearer.
vec4 facing(vec3 p, vec3 off) {
  vec4 view = modelViewMatrix * vec4(p, 1.0);
  view.xyz += off * uSize;
  return view;
}
attribute float aSlot, aTurn;
attribute vec4 aDice;
`;

/**
 * Everything thrown, posed in the vertex shader. Slot `int(aSlot + 0.5)` leaves the hand at `uFrom[i].w` and bursts at
 * `uVelocity[i].w`; `uHow[i]` is gravity and the height of the floor under the burst. `flight(i, t)` says where it is `t`
 * seconds after it left the hand, bounces and all, and leaves its speed in `went`. `aTurn` counts the instances of a slot
 * from 0. Lengths are in sizes: add to `facing(p, off)` rather than to a view position, which is in metres, and multiply by
 * `seen(p)` whatever should still show from far away.
 */
export function buildThrowable(soft: boolean, random: () => number) {
  const group = new THREE.Group();
  const shapes = new Set<THREE.BufferGeometry>();
  const vectors = (each = 1) => Array.from({ length: HANDFUL * each }, () => new THREE.Vector4(0, 0, 0, 1e9));
  const uniforms = { uTime: { value: 0 }, uSoft: { value: soft ? 1 : 0 }, uSize: { value: 1 }, uFrom: { value: vectors() }, uVelocity: { value: vectors() }, uHow: { value: vectors() }, uHits: { value: vectors(BOUNCES * 2) } };
  /** Draw `each` copies of a shape for every slot. */
  function add(shape: THREE.BufferGeometry, each: number, vertexShader: string, fragmentShader: string, order: number, glow = false) {
    shapes.add(shape);
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.index = shape.index;
    for (const [name, attribute] of Object.entries(shape.attributes)) geometry.setAttribute(name, attribute);
    const count = HANDFUL * each;
    const numbers = (size: number, value: (i: number) => number) =>
      new THREE.InstancedBufferAttribute(
        Float32Array.from({ length: count * size }, (_, i) => value(i)),
        size,
      );
    geometry.setAttribute(
      'aSlot',
      numbers(1, (i) => Math.floor(i / each)),
    );
    geometry.setAttribute(
      'aTurn',
      numbers(1, (i) => i % each),
    );
    geometry.setAttribute('aDice', numbers(4, random));
    geometry.instanceCount = count;
    const material = new THREE.ShaderMaterial({
      uniforms,
      vertexShader: FLIGHT + vertexShader,
      fragmentShader,
      side: THREE.DoubleSide,
      ...(glow ? { transparent: true, depthWrite: false, forceSinglePass: true, blending: THREE.AdditiveBlending } : {}),
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    mesh.renderOrder = order;
    group.add(mesh);
  }
  const throwable: Throwable = {
    group,
    show(thrown: readonly Thrown[], time: number) {
      uniforms.uTime.value = time;
      uniforms.uSize.value = group.scale.x;
      for (let i = 0; i < HANDFUL; i++) {
        const one = thrown[i];
        if (!one) {
          uniforms.uFrom.value[i].set(0, 0, 0, 1e9);
          continue;
        }
        // Somebody who has grown since is drawn with a bigger group, and what they threw has not grown.
        const scale = one.size / group.scale.x;
        const set = (out: THREE.Vector4, { x, y, z }: THREE.Vector3, w: number) => out.set(x * scale, y * scale, z * scale, w);
        set(uniforms.uFrom.value[i], one.from, one.at);
        set(uniforms.uVelocity.value[i], one.velocity, one.burst);
        uniforms.uHow.value[i].set(one.gravity * scale, one.floor * scale, 0, 0);
        for (let k = 0; k < BOUNCES; k++) {
          const hit = one.hits[k];
          const [at, off] = [uniforms.uHits.value[(i * BOUNCES + k) * 2], uniforms.uHits.value[(i * BOUNCES + k) * 2 + 1]];
          if (!hit) at.w = 1e9;
          else void (set(at, hit.at, hit.after), set(off, hit.velocity, k === BOUNCES - 1 ? 0 : one.gravity * scale));
        }
      }
    },
    dispose() {
      for (const mesh of group.children as THREE.Mesh[]) {
        mesh.geometry.dispose();
        (mesh.material as THREE.Material).dispose();
      }
      for (const shape of shapes) shape.dispose();
      group.removeFromParent();
      group.clear();
    },
  };
  return { add, throwable };
}
