import * as THREE from 'three';
import { buildAbundance } from '../abundance';
import { makeKeepsakes } from '../endings/keepsakes';
import { buildMonuments } from '../monuments';
import { cueAt, type Cue } from '../score';
import { clamp01, pop, seeded } from './kit';
import { breathe } from '../../concert/turns';

/** Metres ahead at which a piece appears. */
const SIGHT = 250;

export type Adrift = { group: THREE.Group; update(cue: Cue, z: number): void; dispose(): void };

/** Everything the song has shown so far, loose in the middle of the colony. `from` to `to` is the stretch of axis they hang along. */
export async function adrift(renderer: THREE.WebGLRenderer, workers: readonly { color: string }[], axis: number, from: number, to: number): Promise<Adrift> {
  const [monuments, abundance] = await Promise.all([buildMonuments(renderer, ['race', 'zero', 'conjecture']), buildAbundance(renderer, workers, true)]);
  const random = seeded(214);
  const group = new THREE.Group();
  const { race, zero, conjecture } = monuments.each;
  const { castle, car, schoolhouse, bed, nineToFive } = abundance;
  await breathe();
  const { shapes, materials, dispose: discard } = makeKeepsakes();
  await breathe();
  const still = (geometry: THREE.BufferGeometry, material: THREE.Material) => ({ group: new THREE.Group().add(new THREE.Mesh(geometry, material)), pose() {} });
  const pieces = [
    { piece: zero, size: 56 },
    { piece: car, size: 44 },
    { piece: castle, size: 64 },
    { piece: bed, size: 50 },
    { piece: race, size: 78 },
    { piece: still(shapes.fortyTwo, materials.fortyTwo), size: 40 },
    { piece: nineToFive, size: 50 },
    { piece: schoolhouse, size: 62 },
    { piece: still(shapes.landed, materials.landed), size: 70 },
    { piece: conjecture, size: 60 },
  ].map(({ piece, size }, i, all) => {
    piece.pose(1, cueAt(190, false));
    piece.group.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(piece.group);
    const pivot = new THREE.Group();
    piece.group.position.sub(box.getCenter(new THREE.Vector3()));
    pivot.add(piece.group);
    const scale = size / Math.max(...box.getSize(new THREE.Vector3()).toArray());
    // Alternate sides, low to high, never on the line down the middle.
    const side = i % 2 ? 1 : -1;
    const height = [0.1, -0.5, 0.55][i % 3];
    const reach = piece === castle ? 92 : 66 + i * 4;
    pivot.position.set(side * Math.cos(height) * reach, axis + Math.sin(height) * reach, from + ((to - from) * (i + 0.5)) / all.length);
    group.add(pivot);
    return { piece, pivot, scale, side, tilt: (random() - 0.5) * 0.9, lean: (random() - 0.5) * 0.5, rate: 0.05 + 0.06 * random() };
  });
  return {
    group,
    update(cue, z) {
      for (const { piece, pivot, scale, side, tilt, lean, rate } of pieces) {
        // Each springs into being as the camera comes within reach of it.
        const near = pop(clamp01((SIGHT - (z - pivot.position.z)) / 45));
        pivot.visible = near > 0.001 && pivot.position.z < z + 20;
        if (!pivot.visible) continue;
        pivot.scale.setScalar(scale * near);
        piece.pose(1, cue);
        const turn = cue.soft ? 0 : cue.beat * rate;
        pivot.rotation.set(lean + 0.25 * Math.sin(turn), -side * 0.45 + 0.35 * Math.sin(turn * 0.7 + tilt * 9), tilt + 0.3 * Math.sin(turn * 0.9));
      }
    },
    dispose() {
      monuments.dispose();
      abundance.dispose();
      discard();
    },
  };
}
