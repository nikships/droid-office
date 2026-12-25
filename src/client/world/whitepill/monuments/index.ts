import * as THREE from 'three';
import { release } from '../act';
import type { Cue } from '../score';
import { type Assets, deliver } from './assets';
import { buildConjecture } from './conjecture';
import type { Monument } from './monument';
import { buildRace } from './race';
import { buildZero } from './zero';

const BUILDERS = { race: buildRace, zero: buildZero, conjecture: buildConjecture } as const;
export type MonumentName = keyof typeof BUILDERS;
export const MONUMENTS = Object.keys(BUILDERS) as MonumentName[];

export type Monuments = {
  each: Record<MonumentName, Monument>;
  /** What they are made from, for others to share. */
  assets: Assets;
  /** Every monument at the same point between its headline (0) and its punchline (1). */
  pose(k: number, cue: Cue): void;
  dispose(): void;
};

/** The jokes of verse 1 that the finale brings back, each a named group that stands on y = 0 and faces +z. */
export async function buildMonuments(renderer: THREE.WebGLRenderer, names: readonly MonumentName[] = MONUMENTS): Promise<Monuments> {
  const assets = await deliver(renderer, MONUMENTS);
  const each = Object.fromEntries(names.map((name) => [name, BUILDERS[name](assets)])) as Record<MonumentName, Monument>;
  return {
    each,
    assets,
    pose(k, cue) {
      for (const name of names) each[name].pose(k, cue);
    },
    dispose() {
      const root = new THREE.Group();
      for (const name of names) {
        each[name].dispose();
        root.add(each[name].group);
      }
      release(root);
      assets.dispose();
    },
  };
}
