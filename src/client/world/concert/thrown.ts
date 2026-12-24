import * as THREE from 'three';
import type { Deeds, Owner } from './owner';
import type { Cue } from './score';
import type { Venue } from './venue';

/** How many thrown things can be in the air or still bursting at once. */
const HANDFUL = 24;
export type Thrown = { id: number; from: THREE.Vector3; velocity: THREE.Vector3; gravity: number; floor: number; at: number; burst: number };
/** What a click throws when it has nothing better to do. `burst` is always on a beat. */
export type Throwable = { group: THREE.Group; show(thrown: readonly Thrown[], time: number): void; dispose(): void };

const THROW = 16;
/** Bursts are over, and the slot free, this many seconds after the beat they land on. */
const SPENT = 4;

/** The beat a thrown thing bursts on: the next one, unless it would go off in the owner's face. */
export const burstBeat = (beat: number, least = 0.6): number => Math.ceil(beat + least - 1e-6);

/** Seconds a hand takes to come past the ear. What it throws leaves it then, from wherever they have got to. */
export const RELEASE = 0.1;
/** Leaves the owner's right hand, or their left at -1. */
export function toss({ deeds, eye, ahead, size }: Owner, cue: Cue, side: 1 | -1 = 1) {
  const right = new THREE.Vector3(-ahead.z, 0, ahead.x).normalize();
  const up = new THREE.Vector3().crossVectors(right, ahead);
  const hand = eye
    .clone()
    .addScaledVector(right, 0.24 * side * size)
    .addScaledVector(up, 0.03 * size)
    .addScaledVector(ahead, 0.55 * size);
  deeds.note('throw', cue.time, hand, ahead);
}

/** Everything in the air in a place, from what the owner threw there. Lengths come back in owner sizes, for `Throwable`'s group to scale. */
export function inFlight(deeds: Deeds, cue: Cue, venue: Venue, size: number, beatAt: (time: number) => number, timeOfBeat: (beat: number) => number): Thrown[] {
  const thrown: Thrown[] = [];
  for (const { id, kind, time, at, toward } of deeds.log) {
    if (kind !== 'throw' || cue.time > time + SPENT + 1.5) continue;
    // No two throws are quite alike, so a quick handful fans out.
    const velocity = new THREE.Vector3(Math.sin(id * 2.4), Math.cos(id * 3.7) * 0.5, Math.cos(id * 1.9)).multiplyScalar(1.1).addScaledVector(toward, THROW);
    velocity.y += 2.4;
    const floor = venue.ground(at.x + toward.x * 6 * size, at.z + toward.z * 6 * size, at.y);
    thrown.push({ id, from: at.clone().divideScalar(size), velocity, gravity: 9.8 * (venue.gravity ?? 1), floor: Number.isFinite(floor) ? floor / size : -1e6, at: time, burst: timeOfBeat(burstBeat(beatAt(time))) });
  }
  return thrown.slice(-HANDFUL);
}

const FLIGHT = /* glsl */ `
#ifndef PI
#define PI 3.14159265
#endif
uniform float uTime, uSoft;
uniform vec4 uFrom[${HANDFUL}], uVelocity[${HANDFUL}], uHow[${HANDFUL}];
const vec4 GONE = vec4(2.0, 2.0, 2.0, 1.0);
vec3 flight(int i, float t) {
  vec3 p = uFrom[i].xyz + uVelocity[i].xyz * t - vec3(0.0, 0.5 * uHow[i].x * t * t, 0.0);
  p.y = max(p.y, uHow[i].y + 0.1);
  return p;
}
attribute float aSlot, aTurn;
attribute vec4 aDice;
`;

/**
 * Everything thrown, posed in the vertex shader. Slot `int(aSlot + 0.5)` leaves the hand at `uFrom[i].w` and bursts at
 * `uVelocity[i].w`; `uHow[i]` is gravity and the height of the floor. `aTurn` counts the instances of a slot from 0.
 */
export function buildThrowable(soft: boolean, random: () => number) {
  const group = new THREE.Group();
  const shapes = new Set<THREE.BufferGeometry>();
  const vectors = () => Array.from({ length: HANDFUL }, () => new THREE.Vector4(0, 0, 0, 1e9));
  const uniforms = { uTime: { value: 0 }, uSoft: { value: soft ? 1 : 0 }, uFrom: { value: vectors() }, uVelocity: { value: vectors() }, uHow: { value: vectors() } };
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
      for (let i = 0; i < HANDFUL; i++) {
        const one = thrown[i];
        const { x, y, z } = one?.from ?? { x: 0, y: 0, z: 0 };
        uniforms.uFrom.value[i].set(x, y, z, one?.at ?? 1e9);
        if (!one) continue;
        uniforms.uVelocity.value[i].set(one.velocity.x, one.velocity.y, one.velocity.z, one.burst);
        uniforms.uHow.value[i].set(one.gravity, one.floor, 0, 0);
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
