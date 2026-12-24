import * as THREE from 'three';
import { PALETTE } from '../act';
import { painted } from './kit';

export type Capsule = {
  group: THREE.Group;
  /** The coloured half. Lift it to open the capsule. */
  cap: THREE.Group;
  /** The light inside, seen when it opens. */
  glow: THREE.MeshBasicMaterial;
  shell: THREE.MeshPhysicalMaterial;
};

/** A hard gelatin capsule, standing up: 1 unit in radius, 6 tall, its foot at the origin. */
export function capsule(color: string, imprint: string, foot: string = PALETTE.white): Capsule {
  const half = (radius: number, straight: number, up: boolean) => {
    const points: THREE.Vector2[] = [];
    // A rolled lip where the cap overlaps the body catches the light as a bright ring.
    if (up) for (let i = 0; i <= 5; i++) points.push(new THREE.Vector2(radius - 0.025 + 0.025 * Math.sin((i / 5) * (Math.PI / 2)), 0.025 - 0.025 * Math.cos((i / 5) * (Math.PI / 2))));
    else points.push(new THREE.Vector2(radius, 0));
    points.push(new THREE.Vector2(radius, straight));
    for (let i = 1; i <= 20; i++) {
      const a = (i / 20) * (Math.PI / 2);
      points.push(new THREE.Vector2(Math.max(0, Math.cos(a) * radius), straight + Math.sin(a) * radius));
    }
    const geometry = new THREE.LatheGeometry(points, 72);
    return up ? geometry : geometry.rotateX(Math.PI);
  };
  const gloss = { roughness: 0.16, clearcoat: 1, clearcoatRoughness: 0.04, side: THREE.DoubleSide, envMapIntensity: 0.9 } as const;
  const shell = new THREE.MeshPhysicalMaterial({ color, ...gloss });
  const base = new THREE.MeshPhysicalMaterial({ color: foot, ...gloss });
  const group = new THREE.Group();
  const lower = new THREE.Mesh(half(0.965, 1.95, false), base);
  lower.position.y = 3;
  const cap = new THREE.Group();
  cap.position.y = 2.75;
  cap.add(new THREE.Mesh(half(1, 2.25, true), shell));
  const mark = new THREE.Mesh(
    new THREE.CylinderGeometry(1.004, 1.004, 1.1, 48, 1, true, -0.85, 1.7).translate(0, 1.2, 0),
    new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      map: painted(1024, 660, (c) => {
        c.fillStyle = '#fff';
        c.font = '700 330px "Helvetica Neue", Arial, sans-serif';
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillText(imprint, 512, 350);
      }),
    }),
  );
  cap.add(mark);
  const glow = new THREE.MeshBasicMaterial({ color: '#fff' });
  const light = new THREE.Mesh(new THREE.CapsuleGeometry(0.8, 1.7, 12, 32).translate(0, 2.7, 0), glow);
  group.add(lower, cap, light);
  return { group, cap, glow, shell };
}
