import * as THREE from 'three';
import type { Colony, ColonyLight } from '../colony';
import { cueAt, ramp, timeOfBar } from '../score';
import { mix } from '../stage/kit';

/** Where the office floor hangs in the colony when its walls fall, and which way it is turned: its west is the bow. */
export const RAFT = { x: 0, y: 74, z: 150, yaw: -Math.PI / 2 } as const;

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
