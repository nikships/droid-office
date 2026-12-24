import * as THREE from 'three';
import type { Handle } from '../../concert/act';
import type { Kit } from '../act';
import { buildCage } from '../ex/cage';
import type { Cue } from '../score';

/** A box round somebody, in their own sizes: how far it stands off from them, facing the way it pulls. */
export type Room = { left: number; right: number; ahead: number; behind: number; tall: number };
export const ALONE: Room = { left: 0.68, right: 0.68, ahead: 0.68, behind: 0.68, tall: 2.3 };
/** Once it has hold of them it closes up, until its top edge is a bar to hang from. */
const BAR = { ahead: 0.4, up: 2 } as const;
const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const { lerp } = THREE.MathUtils;

const bar: Handle = { grip: 'hang', at: v(0, 0, 0), yaw: 0, apart: 0.5 };
/** The owner's hands on the top edge of the box. */
export function hanging(at: THREE.Vector3, size: number, toward: number): Handle {
  bar.at.set(at.x - Math.sin(toward) * BAR.ahead * size, at.y + BAR.up * size, at.z - Math.cos(toward) * BAR.ahead * size);
  bar.yaw = toward;
  return bar;
}

export type Grabbed = {
  at: THREE.Vector3;
  size: number;
  /** The way it pulls, as somebody's yaw. */
  toward: number;
  /** How much of the box there is. */
  drawn: number;
  /** How far it has closed on them. */
  held: number;
  /** How far off the arrow is, in their sizes, before there is a box and after it lets go. */
  away: number;
  gone?: number;
  light: number;
  room?: Room;
  /** The arrow's own size against theirs. */
  arrow?: number;
};

/** The arrow, and the box it draws round people. Both are as big as whoever they are for. */
export function buildGrab({ ex }: Kit) {
  const cage = buildCage({ thick: 0.013, handle: 0.075 });
  const [low, high, tip] = [v(0, 0, 0), v(0, 0, 0), v(0, 0, 0)];
  const turn = new THREE.Euler();
  return {
    group: cage.group,
    show(cue: Cue, { at, size, toward, drawn, held, away, light, gone = 0, room = ALONE, arrow = 1.75 }: Grabbed) {
      // It starts at the near corner on their right and pulls out to the far one on their left, over their head.
      low.set(room.right, 0.03, room.behind);
      high.set(-room.left, lerp(room.tall, BAR.up, held), -lerp(room.ahead, BAR.ahead, held));
      tip.copy(low).lerp(high, drawn);
      cage.group.position.copy(at);
      cage.group.scale.setScalar(size);
      cage.group.rotation.y = toward;
      cage.update(low, tip, drawn > 0 ? light : 0, cue.time);
      const { group } = ex;
      // Then it takes the box by the middle of that edge, as anybody would.
      tip.x = lerp(tip.x, (room.right - room.left) / 2, held);
      tip.x -= 0.35 * away;
      tip.y += away + gone;
      tip.z -= 0.5 * away + 0.4 * gone;
      group.position
        .copy(tip)
        .applyEuler(turn.set(0, toward, 0))
        .multiplyScalar(size)
        .add(at);
      group.scale.setScalar(size * arrow);
      // Belly to whoever it is holding, tip down.
      group.rotation.set(0, toward, 2.35, 'YXZ');
      group.visible = away < 60;
      ex.update(cue, { mood: away > 0.2 ? 'hover' : 'grab', was: 'grab', energy: 0.6, press: drawn > 0 && drawn < 1 ? 0.8 : 0 });
    },
    dispose() {
      cage.group.removeFromParent();
    },
  };
}
export type Grab = ReturnType<typeof buildGrab>;
