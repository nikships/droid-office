import type * as THREE from 'three';
import type { Cue } from '../score';

export type Monument = {
  /** Faces +z with its foot at y = 0. */
  group: THREE.Group;
  /** The monument's own scene in verse 1, on the words. */
  play(cue: Cue): void;
  /** For the finale: 0 is the headline, 1 the punchline, dancing to the beat once it is there. */
  pose(k: number, cue: Cue): void;
  dispose(): void;
};
