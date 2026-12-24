import * as THREE from 'three';
import type { Wavers } from '../office/wavers';
import { type Cue, timeOfBar } from '../score';
import { buildRaft } from './raft';
import { passing } from './voyage';

/** Rafts that others made of their own offices, met at a bar: how far to the right, up from ours, and which way they head. */
const FLEET = [
  { bar: 11.35, x: 34, y: 5, pace: 9, turn: 0.35, size: 0.9 },
  { bar: 12.55, x: -38, y: -3, pace: 14, turn: -0.3, size: 1 },
  { bar: 13.1, x: 46, y: 9, pace: 10, turn: 0.5, size: 1.15 },
].map((it) => {
  const { x, y, z } = passing(it.bar);
  return { ...it, x: x + it.x, y: y + it.y, z, time: timeOfBar(it.bar) };
});
const CREW = 6;
/** Nobody gets nearer than thirty metres, so a few desks do for an office. */
const DESKS = 4;
export const FLEET_CREW = FLEET.length * CREW;
const SPOTS = Array.from({ length: CREW }, (_, i) => ({ x: ((i % 3) - 1) * 4.6 + (i % 2) * 1.1, z: -9 + Math.floor(i / 3) * 12 + (i % 2) }));

/** Stands in the colony. `afloat` brings the colony to where the deck is. */
export async function buildFlotilla() {
  const group = new THREE.Group();
  const raft = await buildRaft();
  const fleet = FLEET.map(() => {
    const copy = raft.group.clone();
    copy.matrixAutoUpdate = false;
    copy.traverse((node) => {
      if (node instanceof THREE.InstancedMesh) node.count = Math.min(node.count, DESKS);
    });
    group.add(copy);
    return copy;
  });
  const o = new THREE.Object3D();
  return {
    group,
    update({ time }: Cue, afloat: THREE.Matrix4, crew: Wavers) {
      for (const [i, it] of FLEET.entries()) {
        const hull = fleet[i];
        const since = time - it.time;
        hull.visible = since > -3.4 && since < 2.4;
        if (!hull.visible) continue;
        o.position.set(it.x - Math.sin(it.turn) * it.pace * since, it.y + 0.8 * Math.sin(time * 0.7 + i * 2), it.z - Math.cos(it.turn) * it.pace * since);
        o.rotation.set(0.02 * Math.sin(time * 0.6 + i), it.turn, 0.05 * Math.sin(time * 0.8 + i * 1.7));
        o.scale.setScalar(it.size);
        o.updateMatrix();
        hull.matrix.multiplyMatrices(afloat, o.matrix);
        hull.matrixWorldNeedsUpdate = true;
        for (const { x, z } of SPOTS) crew.add(hull.matrix, x, 0, z);
      }
    },
    dispose: () => raft.dispose(),
  };
}
