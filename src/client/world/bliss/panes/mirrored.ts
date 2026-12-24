import * as THREE from 'three';
import type { Owner } from '../../concert/owner';
import type { Quarry } from '../../whitepill/monuments/materials';
import { type Pose, Troupe } from '../../whitepill/monuments/troupe';
import type { Cue } from '../score';
import { stride } from './stride';

const MOST = 5;
const STEP = 1.15;
const STAND: Pose = { armL: [0, 0, -0.14], armR: [0, 0, 0.14], forearmL: [-0.25, 0, 0], forearmR: [-0.25, 0, 0] };

/** The owner and their friends as the glass of the last window gives them back. `order` is when in the frame the glass is drawn. */
export function buildMirrored(droid: THREE.BufferGeometry, quarry: Quarry, order: number) {
  const troupe = new Troupe(MOST, droid, quarry);
  const material = troupe.mesh.material as THREE.MeshPhysicalMaterial;
  // Light on light: what is in the room still shows through them.
  material.blending = THREE.AdditiveBlending;
  material.opacity = 0.55;
  troupe.mesh.renderOrder = order;
  troupe.mesh.castShadow = troupe.mesh.receiveShadow = false;
  return {
    mesh: troupe.mesh,
    /** `z` is where the glass stands, facing +z. */
    update(cue: Cue, owner: Owner, z: number) {
      const speed = Math.hypot(owner.velocity.x, owner.velocity.z) / owner.size;
      const path = owner.trail.steps.at(-1)?.path ?? 0;
      const set = (slot: number, at: THREE.Vector3, yaw: number, size: number, color: string, moving: number) =>
        troupe.set(slot, { x: at.x, y: at.y, z: 2 * z - at.z, turn: -yaw, size, color }, moving > 0.8 ? stride(path / STEP + slot * 0.3, STEP, 0) : { ...STAND, lift: -0.02 * (1 + Math.sin(cue.beat * Math.PI * 2)) });
      set(0, owner.at, owner.yaw, 1.3 * owner.size, '#22d8ee', speed);
      for (let i = 1; i < MOST; i++) {
        const friend = owner.friends[i - 1];
        if (friend && friend.present > 0.5) set(i, friend.at, friend.yaw, friend.size * 1.1, friend.color, speed);
        else troupe.hide(i);
      }
      troupe.commit();
    },
    dispose: () => troupe.dispose(),
  };
}
