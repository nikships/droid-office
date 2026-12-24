import * as THREE from 'three';
import type { Handle } from '../../concert/act';
import { type Kit, release } from '../act';
import { TILT } from '../ex';
import { buildCage } from '../ex/cage';
import type { Cue } from '../score';

/** A box round somebody, in their own sizes: how far it stands off from them, facing the way it pulls. */
export type Room = { left: number; right: number; ahead: number; behind: number; tall: number };
export const ALONE: Room = { left: 0.68, right: 0.68, ahead: 0.68, behind: 0.68, tall: 2.3 };
/** Once it has hold of them it closes up, until its top edge is a bar to hang from. */
const BAR = { ahead: 0.4, up: 2 } as const;
const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const { clamp, lerp } = THREE.MathUtils;
/** How much of the drawing is of a flat box in front of them. */
const FLAT = 0.7;

const bar: Handle = { grip: 'hang', at: v(0, 0, 0), yaw: 0, apart: 0.5 };
/** The owner's hands on the top edge of the box. */
export function hanging(at: THREE.Vector3, size: number, toward: number): Handle {
  bar.at.set(at.x - Math.sin(toward) * BAR.ahead * size, at.y + BAR.up * size, at.z - Math.cos(toward) * BAR.ahead * size);
  bar.yaw = toward;
  return bar;
}

/** Out in front, in the metres of whoever looks along the line to where it is taking them: how far off its tip is, to the left of that line and above it. */
const TOWS = { far: 4.1, left: 0.95, up: 0.62 } as const;
const frame = (along: THREE.Vector3, face: THREE.Vector3) => {
  face.addScaledVector(along, -face.dot(along)).normalize();
  return new THREE.Matrix4().makeBasis(along, face, new THREE.Vector3().crossVectors(along, face));
};
/** The way it is made: which way its tip points and its face looks. */
const MADE = frame(v(-Math.sin(TILT), Math.cos(TILT), 0), v(0, 0, 1)).invert();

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
  /** Draws it as anybody would on a screen, this far in front of their eyes, and then pulls it over them. */
  front?: number;
  /** The arrow's own size against theirs. */
  arrow?: number;
  /** Out in front instead of over them, towing the box by its tail: how much so, 0 to 1, and to what. */
  tow?: { much: number; to: THREE.Vector3 };
};

/** The arrow, and the box it draws round people. Both are as big as whoever they are for. */
export function buildGrab({ ex }: Kit) {
  const cage = buildCage({ thick: 0.013, handle: 0.075 });
  const [low, high, tip] = [v(0, 0, 0), v(0, 0, 0), v(0, 0, 0)];
  const turn = new THREE.Euler();
  const round = new THREE.Quaternion();
  const [eye, ahead, right, up, face] = [v(0, 0, 0), v(0, 0, 0), v(0, 0, 0), v(0, 0, 0), v(0, 0, 0)];
  /** Where its tail lies when it tows: over its shoulder and round the bar. */
  const tail = [v(0, 0, 0), v(0, 0, 0), v(0, 0, 0)];
  return {
    group: cage.group,
    show(cue: Cue, { at, size, toward, drawn, held, away, light, gone = 0, room = ALONE, front, arrow = 1.75, tow }: Grabbed) {
      // It starts at the near corner on their right and pulls out to the far one on their left, over their head.
      low.set(room.right, 0.03, room.behind);
      high.set(-room.left, lerp(room.tall, BAR.up, held), -lerp(room.ahead, BAR.ahead, held));
      tip.copy(low).lerp(high, drawn);
      if (front !== undefined) {
        const [flat, over] = [clamp(drawn / FLAT, 0, 1), clamp((drawn - FLAT) / (1 - FLAT), 0, 1)];
        low.set(room.right, lerp(0.95, 0.03, over), lerp(-front, room.behind, over));
        tip.set(lerp(room.right, high.x, flat), lerp(0.95, high.y, flat), lerp(-front, high.z, over));
      }
      cage.group.position.copy(at);
      cage.group.scale.setScalar(size);
      cage.group.rotation.y = toward;
      cage.update(low, tip, drawn > 0 ? light : 0, cue.time);
      const { group } = ex;
      // Then it takes the box by the middle of that edge, as anybody would, or stays where it was while the box goes over them.
      if (front === undefined) tip.x = lerp(tip.x, (room.right - room.left) / 2, held);
      else tip.z = -front;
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
      group.rotation.set(0, toward, front === undefined ? 2.35 : 0, 'YXZ');
      const much = tow?.much ?? 0;
      if (tow && much > 0) {
        eye.copy(at).y += 1.4 * size;
        ahead.subVectors(tow.to, eye).normalize();
        right.set(Math.cos(toward), 0, -Math.sin(toward));
        up.crossVectors(right, ahead).normalize();
        const out = (far: number, left: number, high: number, to: THREE.Vector3) =>
          to
            .copy(eye)
            .addScaledVector(ahead, far * size)
            .addScaledVector(right, -left * size)
            .addScaledVector(up, high * size);
        group.position.lerp(out(TOWS.far, TOWS.left, TOWS.up + gone, tip), much);
        // Turned enough across them that they see it is an arrow, and what it is pointing at.
        tip.copy(ahead).addScaledVector(right, 0.85).addScaledVector(up, -0.5).normalize();
        group.quaternion.slerp(round.setFromRotationMatrix(frame(tip, face.copy(ahead).multiplyScalar(-1).addScaledVector(up, 0.35)).multiply(MADE)), much);
        out(2.1, 1.5, 0.95, tail[0]);
        tail[1].set(at.x, at.y + BAR.up * size, at.z).addScaledVector(right, -0.62 * size);
        tail[1].x -= Math.sin(toward) * BAR.ahead * size;
        tail[1].z -= Math.cos(toward) * BAR.ahead * size;
        tail[2].copy(tail[1]).addScaledVector(right, 0.3 * size).y -= 0.12 * size;
      }
      group.visible = away < 60;
      ex.update(cue, { mood: away > 0.2 ? 'hover' : 'grab', was: 'grab', energy: 0.6, press: drawn > 0 && drawn < 1 ? 0.8 : 0, arm: much > 0 ? { through: tail, hold: much * (gone > 0 ? 0 : 1) } : undefined });
    },
    dispose() {
      cage.group.removeFromParent();
      release(cage.group);
    },
  };
}
export type Grab = ReturnType<typeof buildGrab>;
