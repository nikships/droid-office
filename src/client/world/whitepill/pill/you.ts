import type * as THREE from 'three';
import { Person } from '../../character/person';
import type { Host } from '../../concert/act';

/** The owner as they were before they grew, waving up at themselves through the glass. */
export class You {
  private readonly person: Person;
  readonly root: THREE.Object3D;

  constructor({ shirt, avatar }: Host) {
    this.person = new Person('', shirt ?? '#35c6e6', avatar ?? { skin: 1, hair: 1, style: 0 });
    this.person.showLabel(false);
    this.root = this.person.root;
  }

  show(little: { at: THREE.Vector3; size: number } | null, eye: THREE.Vector3, t: number) {
    const { root, person } = this;
    root.visible = !!little;
    if (!little) return;
    const { at, size } = little;
    root.position.copy(at).setY(at.y + 0.05 * size * Math.abs(Math.sin(t * 9)));
    root.rotation.y = Math.atan2(eye.x - at.x, eye.z - at.z);
    root.scale.setScalar(size);
    person.armR.rotation.set(0, 0, 2.6 + 0.45 * Math.sin(t * 12));
    person.armL.rotation.set(0, 0, -0.25);
  }
}
