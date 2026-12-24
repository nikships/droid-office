import * as THREE from 'three';
import { getWorkerMats } from '../../character/worker-model';
import type { Host } from '../act';
import { colourful } from '../crowd/crowd';
import { Droids, seated } from './droids';
import type { OfficeSet } from './set';

const COLORS = ['#ee6018', '#2f7fd0', '#f0b429', '#3aa676', '#d64a8a', '#7b5fd6', '#d8dee8', '#1ea7b8'];
const to = new THREE.Vector3();
const inverse = new THREE.Matrix4();
const m = new THREE.Matrix4();

export type Gaze = { yaw: number; pitch: number; roll?: number };
/** How a head must turn, seen from its own body, to face a point. */
export function gazeAt(body: THREE.Matrix4, point: THREE.Vector3, limit = 2.5): Gaze {
  to.copy(point).applyMatrix4(inverse.copy(body).invert());
  to.y -= 1.1;
  return { yaw: THREE.MathUtils.clamp(Math.atan2(to.x, to.z), -limit, limit), pitch: THREE.MathUtils.clamp(-Math.atan2(to.y, Math.hypot(to.x, to.z)), -0.7, 0.6) };
}

/** Droids lent to every empty chair. Desks with a real worker keep it, with its eyes tinted to match. */
export class Shift {
  readonly droids: Droids;
  constructor(
    private readonly set: OfficeSet,
    pose = seated,
    workers: Host['workers'] = [],
  ) {
    const own = workers.map((w) => w.color).filter(colourful);
    this.droids = new Droids(set.desks.length, pose, own.length > 3 ? own : COLORS);
  }
  show(eyes: THREE.Color, each: (body: THREE.Matrix4, i: number) => { gaze: Gaze; lid: number; bob?: number; lean?: number }) {
    let n = 0;
    for (const [i, { seat }] of this.set.desks.entries()) {
      if (seat.children.length) continue;
      const { gaze, lid, bob = 0 } = each(seat.matrixWorld, i);
      m.copy(seat.matrixWorld);
      m.elements[13] += bob;
      this.droids.place(n++, m, gaze, lid, eyes);
    }
    this.droids.count = n;
    const { DroidEye } = getWorkerMats();
    this.set.lease.copy(DroidEye.color, eyes);
    this.set.lease.copy(DroidEye.emissive, eyes);
  }
}
