import * as THREE from 'three';
import type { Deed } from '../../concert/owner';
import { STOREY, towers, type Tower } from './plan';

/** The beat the first storeys go dark on. */
export const FIRST = 3;
/** Beats a tower takes, and how many goes it does it in. */
const TAKES = 2;
const GOES = 8;
/** Storeys a beat that somebody's click runs up and down a face. */
const RUNS = 26;

/** The beat a tower starts to go dark on: a ring at a time, outwards from where they landed. */
export const startsAt = ({ tiers: [{ x, z }], late }: Pick<Tower, 'tiers' | 'late'>, from: { x: number; z: number }) => FIRST + Math.floor(18 * (1 - Math.exp(-Math.max(0, Math.hypot(x - from.x, z - from.z) - 48) / 230)) + late * 1.6) * 0.5;
export const darkAt = (tower: Tower, from: { x: number; z: number }) => startsAt(tower, from) + TAKES;

/**
 * `outAt(hub, about, storey)` is the beat a storey goes dark, and `shutAt(tower, side, storey)` how many beats ago somebody shut it, less than 0 if
 * nobody has. `hub` is the tower's middle and its own delay.
 */
export const HOURS_GLSL = /* glsl */ `
uniform vec2 uFrom;
uniform highp sampler2D tShut;
float ownOf(float tower) { return hash1(vec3(tower, 7.0, 3.0)); }
float outAt(vec3 hub, float tower, float storeys, float storey) {
  float start = ${FIRST.toFixed(1)} + floor(18.0 * (1.0 - exp(-max(0.0, distance(hub.xy, uFrom) - 48.0) / 230.0)) + hub.z * 1.6) * 0.5;
  float order = clamp((storeys - storey) / storeys, 0.0, 0.999);
  // Most go from the roof down, and some from the street up.
  if (ownOf(tower) > 0.7) order = 0.999 - order;
  return start + floor(order * ${GOES.toFixed(1)}) * ${(TAKES / GOES).toFixed(3)};
}
vec2 shutOf(float tower, float side) { return texelFetch(tShut, ivec2(int(side + 0.5), int(tower + 0.5)), 0).xy; }
float shutAt(vec2 shut, float storey, float beat) { return shut.x < 0.0 ? -1.0 : beat - shut.x - abs(storey - shut.y) / ${RUNS.toFixed(1)}; }`;

/** Which faces somebody has shut, for the shaders: the beat it was, and the storey they pointed at. */
export function buildShutters() {
  const rows = towers().length;
  const data = new Float32Array(rows * 4 * 2).fill(-1);
  const texture = new THREE.DataTexture(data, 4, rows, THREE.RGFormat, THREE.FloatType);
  texture.needsUpdate = true;
  let known = '';
  return {
    texture,
    update(shut: readonly Deed[], beatOf: (time: number) => number) {
      const now = shut.map(({ what, time }) => `${what}@${time}`).join();
      if (now === known) return;
      known = now;
      data.fill(-1);
      for (const { what, time } of shut) {
        const [tower, side, storey] = what!.split(' ').map(Number);
        data.set([beatOf(time), storey], (tower * 4 + side) * 2);
      }
      texture.needsUpdate = true;
    },
  };
}

export type Face = { tower: Tower; side: number; storey: number; at: THREE.Vector3 };
/** The face of a tower they look at, if there is one within `reach` metres. Sides are counted as `towers.ts` builds them: south, east, north, west. */
export function faceSeen(all: readonly Tower[], eye: THREE.Vector3, ahead: THREE.Vector3, reach = 420): Face | null {
  let near = reach;
  let found: Face | null = null;
  for (const tower of all)
    for (const { x, z, w, d, from, to } of tower.tiers) {
      const low = [x - w / 2, from, z - d / 2];
      const high = [x + w / 2, to, z + d / 2];
      let enter = 0;
      let leave = near;
      let through = -1;
      for (const [axis, key] of (['x', 'y', 'z'] as const).entries()) {
        const go = ahead[key] || 1e-9;
        const [a, b] = [(low[axis] - eye[key]) / go, (high[axis] - eye[key]) / go];
        if (Math.min(a, b) > enter) [enter, through] = [Math.min(a, b), axis];
        leave = Math.min(leave, Math.max(a, b));
      }
      if (enter >= leave || through < 0) continue;
      near = enter;
      const at = ahead.clone().multiplyScalar(enter).add(eye);
      const side = through === 2 ? (ahead.z < 0 ? 0 : 2) : ahead.x < 0 ? 1 : 3;
      // A roof is in the way, but there is nothing on it to shut.
      found = through === 1 ? null : { tower, side, storey: Math.floor(at.y / STOREY), at };
    }
  return found;
}
