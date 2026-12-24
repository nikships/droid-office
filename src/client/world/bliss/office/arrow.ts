import * as THREE from 'three';
import { type Kit, release } from '../act';
import { buildCage } from '../ex/cage';
import type { Cue } from '../score';

/** How far the box stands off from whoever is in it, and its height, in their own sizes. */
export const HELD = { half: 0.95, tall: 2.3 } as const;
const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** The arrow, and the box it draws round people. Both are as big as whoever they are for. */
export function buildGrab({ ex }: Kit) {
  const cage = buildCage({ thick: 0.013, handle: 0.075, glazed: false });
  const [low, high, tip] = [v(0, 0, 0), v(0, 0, 0), v(0, 0, 0)];
  return {
    group: cage.group,
    /**
     * The box round `at`, as far drawn as `drawn`, with the arrow's tip on the corner it is drawing. `toward` is the way it
     * pulls. Before there is a box, `away` is how far off the arrow still is, in their sizes, and `arrow` is its own size against theirs.
     */
    show(cue: Cue, { at, size, toward, drawn, away, light, gone = 0, arrow = 1.75 }: { at: THREE.Vector3; size: number; toward: number; drawn: number; away: number; light: number; gone?: number; arrow?: number }) {
      const { half, tall } = HELD;
      const [sx, sz] = [-Math.sin(toward), -Math.cos(toward)];
      // It starts at the near corner on their left and pulls out to the far one on their right, over their head.
      const [ax, az] = [-sx - sz, -sz + sx];
      const [bx, bz] = [sx + sz, sz - sx];
      low.set((ax * half) / 1.4, 0.03, (az * half) / 1.4);
      high.set((bx * half) / 1.4, tall, (bz * half) / 1.4);
      tip.copy(low).lerp(high, drawn);
      cage.group.position.copy(at);
      cage.group.scale.setScalar(size);
      cage.update(low, tip, drawn > 0 ? light : 0, cue.time);
      const { group } = ex;
      tip.addScaledVector(v(0.5 * sx + 0.35 * sz, 1, 0.5 * sz - 0.35 * sx), away);
      if (gone > 0) tip.addScaledVector(v(0.4 * sx, 1, 0.4 * sz), gone);
      group.position.copy(at).addScaledVector(tip, size);
      group.scale.setScalar(size * arrow);
      // Belly to whoever it is holding, tip down.
      group.rotation.set(0, toward, 2.35, 'YXZ');
      group.visible = away < 60;
      ex.update(cue, { mood: away > 0.2 ? 'hover' : 'grab', was: 'grab', energy: 0.6, press: drawn > 0 && drawn < 1 ? 0.8 : 0 });
    },
    dispose() {
      cage.group.removeFromParent();
      release(cage.group);
    },
  };
}
export type Grab = ReturnType<typeof buildGrab>;
