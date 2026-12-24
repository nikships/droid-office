import * as THREE from 'three';
import type { Slots } from '../../sky/shaders';

type Copyable = THREE.Color | THREE.Vector3 | THREE.Euler;

const inverse = new THREE.Matrix4();

/**
 * Everything an act borrows from the live office for one frame. The rest of the
 * office runs between frames, so each change is undone, newest first, before it can look.
 */
export class Lease {
  private readonly undo: (() => void)[] = [];
  private readonly slots = new Set<Slots>();

  get open(): boolean {
    return this.undo.length > 0;
  }

  set<T extends object, K extends keyof T>(target: T, key: K, value: T[K]) {
    const was = target[key];
    if (was === value) return;
    this.undo.push(() => {
      target[key] = was;
    });
    target[key] = value;
  }

  copy<T extends Copyable>(target: T, value: T) {
    const was = target.clone();
    this.undo.push(() => target.copy(was as never));
    target.copy(value as never);
  }

  /** Stands something elsewhere, everything on it included. `by` is a move in the scene's own metres. */
  carry(object: THREE.Object3D, by: THREE.Matrix4) {
    const { matrixAutoUpdate, parent } = object;
    if (matrixAutoUpdate) object.updateMatrix();
    const was = object.matrix.clone();
    this.undo.push(() => {
      object.matrix.copy(was);
      object.matrixAutoUpdate = matrixAutoUpdate;
      object.updateMatrixWorld(true);
    });
    object.matrixAutoUpdate = false;
    if (parent) object.matrix.premultiply(parent.matrixWorld).premultiply(by).premultiply(inverse.copy(parent.matrixWorld).invert());
    else object.matrix.premultiply(by);
    object.updateMatrixWorld(true);
  }

  hide(object: THREE.Object3D) {
    this.set(object, 'visible', false);
  }

  add(parent: THREE.Object3D, ...guests: THREE.Object3D[]) {
    // Not Object3D.remove: a guest that was never added must not disturb its own parent.
    this.undo.push(() => {
      for (const guest of guests) if (guest.parent === parent) parent.remove(guest);
    });
    parent.add(...guests);
  }

  /** Slot arrays re-upload only when their version moves, so they are put back through `set`. */
  slot(slots: Slots, size: 3 | 4, i: number, x: number, y: number, z: number, w = 0) {
    if (!this.slots.has(slots)) {
      this.slots.add(slots);
      const was = slots.data.slice();
      this.undo.push(() => {
        for (let n = 0; n < was.length / size; n++) slots.set(n, was[n * size], was[n * size + 1], was[n * size + 2], size === 4 ? was[n * size + 3] : 0);
      });
    }
    slots.set(i, x, y, z, w);
  }

  restore() {
    while (this.undo.length) this.undo.pop()!();
    this.slots.clear();
  }
}
