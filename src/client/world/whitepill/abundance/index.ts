import type * as THREE from 'three';
import { release } from '../act';
import type { Cue } from '../score';
import { buildBed } from './bed';
import { buildCar } from './car';
import { buildCastle } from './castle';
import { PaintBox } from './paint';
import { buildRack } from './rack';
import { buildSchool } from './school';

/**
 * A monument from verse 2. Its foot is at the origin of `group` and its front faces +z.
 * `pose(k, cue)` runs from 0, not there, to 1, complete and dancing to `cue`.
 */
export type SetPiece = { group: THREE.Group; pose(k: number, cue: Cue): void; dispose(): void };

const CREW = ['#ee6018', '#35c6e6', '#a673ff', '#ff6399', '#9fd65a', '#ffc861', '#f4efe2', '#4d7cff'];

function keep<T extends Record<string, SetPiece>>(pieces: T, box: PaintBox) {
  return {
    ...pieces,
    box,
    dispose() {
      for (const piece of Object.values(pieces)) {
        piece.group.removeFromParent();
        release(piece.group);
        piece.dispose();
      }
      box.dispose();
    },
  };
}

/** `lite` builds the same pieces at about a third of the detail, for scenes that float them all together. */
export async function buildAbundance(renderer: THREE.WebGLRenderer, workers: readonly { color: string }[] = [], lite = false) {
  const box = new PaintBox(renderer, lite);
  const colors = workers.length ? [...workers.map((w) => w.color), ...CREW] : CREW;
  const [castle, car, schoolhouse, bed, nineToFive] = await Promise.all([buildCastle(box, colors), buildCar(box, colors[0]), buildSchool(box, [colors[1], colors[5]]), buildBed(box, colors[4], colors[3]), buildRack(box)]);
  return keep({ castle, car, schoolhouse, bed, nineToFive }, box);
}

export type Abundance = Awaited<ReturnType<typeof buildAbundance>>;
