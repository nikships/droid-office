import * as THREE from 'three';
import type { OfficeSet } from '../../concert/office/set';
import { TOP_AT } from '../desk/place';

/** The office's own desk in the loft, its laptop, and the chair in front of it. */
export type OwnDesk = { desk: readonly THREE.Object3D[]; chair: THREE.Object3D | undefined };
export function ownDesk(set: OfficeSet): OwnDesk {
  const desk: THREE.Object3D[] = [set.boss];
  const at = new THREE.Vector3();
  let chair: THREE.Object3D | undefined;
  set.room.updateMatrixWorld(true);
  set.room.traverse((node) => {
    const it = node.userData.interact as { seatId?: string } | undefined;
    if (it?.seatId === 'boss-chair' && node !== set.boss) chair = node;
    if (node.name === 'executive-desk' && node.getWorldPosition(at).distanceTo(TOP_AT) < 1.5) desk.push(node, ...node.parent!.children.filter((child) => child instanceof THREE.Mesh));
  });
  return { desk, chair };
}

/** Takes the desk away for this frame, so that the show's own can stand there, and rolls the chair out of its way. */
export function clearDesk(set: OfficeSet, { desk, chair }: OwnDesk, rolled: number) {
  for (const part of desk) set.lease.hide(part);
  if (!chair) return;
  set.lease.set(chair.position, 'x', chair.position.x - 2.7 * rolled);
  set.lease.set(chair.position, 'z', chair.position.z + 0.95 * rolled);
  set.lease.set(chair.rotation, 'y', chair.rotation.y + 1.9 * rolled);
}
