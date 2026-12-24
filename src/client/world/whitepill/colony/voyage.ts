import * as THREE from 'three';
import { FLOOR } from '../../../../shared/layout';
import type { Owner } from '../../concert/owner';
import type { Arrival } from '../../concert/seam';
import type { Colony, ColonyLight } from '../colony';
import { cueAt, ramp, timeOfBar } from '../score';
import { clamp01, mix } from '../stage/kit';

/** The raft stops with its bow at the head of the boulevard, its deck a doorstep above the road. */
const ASHORE = { y: 0.12, z: 19 } as const;
const HIGH = 74;
/** Metres a second, bar by bar. It leaves from a standstill, so nothing jolts as the walls go. */
const PACE = (
  [
    [9, 0],
    [10, 14],
    [12, 22],
    [13.5, 34],
    [15, 30],
    [15.5, 15],
    [15.75, 13],
    [16.1, 0],
  ] as const
).map(([bar, speed]) => ({ time: timeOfBar(bar), speed }));

/** Metres sailed, and how fast it is going. */
export function sailed(time: number): { gone: number; speed: number } {
  let gone = 0;
  let speed: number = PACE[0].speed;
  for (let i = 1; i < PACE.length && time > PACE[i - 1].time; i++) {
    const [a, b] = [PACE[i - 1], PACE[i]];
    const k = Math.min(1, (time - a.time) / (b.time - a.time));
    speed = mix(a.speed, b.speed, k);
    gone += (b.time - a.time) * k * ((a.speed + speed) / 2);
  }
  return { gone, speed };
}

/** Where the office floor hangs in the colony when its walls fall, and which way it is turned: its west is the bow. */
export const RAFT = { x: 0, y: HIGH, z: ASHORE.z + sailed(Number.POSITIVE_INFINITY).gone, yaw: -Math.PI / 2 } as const;

/** It hangs in the clouds, dives for the lake, skims it, and settles into the wheat. */
const SKIM = 1.1;
const height = (time: number) => {
  const dive = clamp01((time - timeOfBar(12)) / (timeOfBar(14) - timeOfBar(12)));
  return mix(mix(HIGH, SKIM, dive ** 3 * (dive * (dive * 6 - 15) + 10)), ASHORE.y, ramp(time, timeOfBar(15.4), timeOfBar(15.75)));
};

const place = new THREE.Vector3();
const turn = new THREE.Quaternion();
const lean = new THREE.Euler(0, RAFT.yaw, 0, 'YXZ');
const ONE = new THREE.Vector3(1, 1, 1);
/** From metres on the deck, which are the office's own, to metres in the colony. */
export function aboard(time: number, soft: boolean, out: THREE.Matrix4): THREE.Matrix4 {
  const { gone, speed } = sailed(time);
  const y = height(time);
  const riding = soft ? 0 : ramp(time, timeOfBar(9), timeOfBar(10)) * (1 - ramp(time, timeOfBar(15.4), timeOfBar(15.75)));
  const climb = (height(time + 0.05) - height(time - 0.05)) / 0.1;
  // Its bow is the office's west, so it pitches about z and rolls about x.
  lean.z = riding * (0.3 * Math.atan2(-climb, Math.max(8, speed)) + 0.012 * Math.sin(gone * 0.062));
  lean.x = riding * 0.018 * Math.sin(gone * 0.047);
  place.set(RAFT.x, y + riding * 0.5 * Math.sin(gone * 0.053) * ramp(y, SKIM, 12), RAFT.z - gone);
  return out.compose(place, turn.setFromEuler(lean), ONE);
}

/** The lake it skims, on the flat. */
export const LAKE = { x: 0, z: 101, half: [43, 62] } as const;
const TOUCHES = timeOfBar(15.6);
/** What the hull does to the wheat: it can't stand where the deck is, nor behind it once it is on the ground. */
export function ploughed(time: number) {
  if (height(time) > 4) return undefined;
  const z = RAFT.z - sailed(time).gone;
  const [bow, stern] = [z + FLOOR.minX, z + FLOOR.maxX];
  return { x: RAFT.x, half: FLOOR.maxZ + 0.2, from: bow - 0.3, to: time < TOUCHES ? stern + 0.3 : RAFT.z - sailed(TOUCHES).gone + FLOOR.maxX };
}
/** How hard it hits the water, 0 to 1. */
export const skims = (time: number) => ramp(time, timeOfBar(13.85), timeOfBar(14.05)) * (1 - ramp(time, timeOfBar(14.75), timeOfBar(14.95)));

/** The road beside the raft once it has stopped, in the deck's metres. */
export const ROAD = -ASHORE.y;
/** It has stopped by then, a little before the next place comes in, so the two can be laid over one another. */
export const STOPPED = timeOfBar(16.1);
/** The same spot in the colony for somebody on the deck of the stopped raft. */
export const landfall = ({ at, yaw }: Pick<Owner, 'at' | 'yaw'>): Arrival => ({
  at: at.clone().applyMatrix4(aboard(STOPPED, false, new THREE.Matrix4())),
  yaw: yaw + RAFT.yaw,
  from: { at: at.clone(), yaw },
});

/** Share of the office's gravity on board: they are nearer the middle of the drum, where nothing weighs much. */
export const ADRIFT = 0.33;

/** The day over the voyage. The picture outside the falling walls and the place itself share it, or the join would show. */
export const daylight = (time: number): ColonyLight => ({
  day: 0.92,
  gold: mix(0.35, 0.8, ramp(time, timeOfBar(11), timeOfBar(13))) - 0.45 * ramp(time, timeOfBar(15) - 0.05, timeOfBar(15) + 0.05),
  haze: time < timeOfBar(15) ? 1 : 0.7,
  clouds: time < timeOfBar(15) ? 1 : 0.55,
  wind: time < timeOfBar(15) ? 0.7 : mix(0.7, 0.2, ramp(time, timeOfBar(15), timeOfBar(15) + 1.2)),
});

/** The whole colony as it looks from the raft at the moment it opens. */
export function vista(renderer: THREE.WebGLRenderer, colony: Colony, soft: boolean): THREE.WebGLCubeRenderTarget {
  const picture = new THREE.WebGLCubeRenderTarget(2048, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
  const scene = new THREE.Scene();
  scene.fog = colony.fog;
  scene.add(colony.group);
  const camera = new THREE.CubeCamera(1, 4000, picture);
  camera.position.set(RAFT.x, RAFT.y + 3, RAFT.z);
  const cue = cueAt(timeOfBar(9), soft);
  colony.update(cue, { ...daylight(cue.time), path: 2.2, clear: [] });
  camera.update(renderer, scene);
  colony.group.removeFromParent();
  return picture;
}
