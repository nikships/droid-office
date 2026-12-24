import * as THREE from 'three';
import { EYE_HEIGHT } from '../../player';
import type { Act } from './act';
import { bearing } from './owner';
import type { Cue } from './score';
import type { Venue } from './venue';

/** Where the owner may stand in an act that was built for a film camera. */
export type Standing = { position: THREE.Vector3; facing: THREE.Vector3; radius: number; gravity: number };
/** An act that still has its film camera. It plays, with the owner carried along the camera's old path. */
export type FilmedAct = Pick<Act, 'id' | 'scene' | 'look' | 'update' | 'drawn' | 'dispose'> & {
  camera(cue: Cue, camera: THREE.PerspectiveCamera): void;
  standing?(cue: Cue): Standing | null;
};

export function adapt(act: Act | FilmedAct): Act {
  if (!('camera' in act)) return act;
  const { id, scene, look } = act;
  const camera = new THREE.PerspectiveCamera(40, 1.6, 0.05, 4000);
  const at = new THREE.Vector3();
  const film = (cue: Cue) => {
    camera.up.set(0, 1, 0);
    act.camera(cue, camera);
    return at.copy(camera.position).setY(camera.position.y - EYE_HEIGHT);
  };
  const focus = (cue: Cue, out: THREE.Vector3) => {
    const standing = act.standing?.(cue);
    if (standing) return out.copy(standing.facing);
    film(cue);
    return camera.getWorldDirection(out).multiplyScalar(20).add(camera.position);
  };
  return {
    id,
    scene,
    look,
    spawn(cue) {
      const spot = act.standing?.(cue)?.position ?? film(cue);
      return { at: spot.clone(), yaw: bearing(spot, focus(cue, new THREE.Vector3())) };
    },
    venue(cue): Venue {
      const standing = act.standing?.(cue);
      if (!standing) return { ground: () => -Infinity, mode: 'fly', lens: 60 };
      const { position, radius, gravity } = standing;
      return { ground: () => position.y, bounds: { x: position.x, z: position.z, radius }, gravity: gravity / 9.8 };
    },
    focus,
    play(cue, { body }) {
      if (!act.standing?.(cue)) body.hold(film(cue));
    },
    update: (cue, owner) => act.update(cue, owner),
    drawn: act.drawn && (() => act.drawn!()),
    dispose: () => act.dispose(),
  };
}
