import * as THREE from 'three';
import type { Quarry } from '../monuments/materials';

const RIBS = 10;

/** Striped beach parasols. Furled, one is a spike; `set` opens it. Its pole stands on the origin. */
export function parasols(quarry: Quarry, count: number, stripes: readonly [string, string]) {
  const canopy = new THREE.BufferGeometry();
  const [position, color, index]: [number[], number[], number[]] = [[], [], []];
  const paint = stripes.map((s) => new THREE.Color(s));
  const [rings, across] = [7, 5];
  for (let rib = 0; rib < RIBS; rib++) {
    const start = position.length / 3;
    for (let r = 0; r <= rings; r++)
      for (let a = 0; a <= across; a++) {
        const u = r / rings;
        const v = a / across;
        const angle = ((rib + v) / RIBS) * Math.PI * 2;
        const sag = 1 - 0.09 * Math.sin(v * Math.PI) * u;
        position.push(Math.cos(angle) * u * sag, 1 - u ** 1.7 + (r === rings ? -0.07 * Math.sin(v * Math.PI * 3) ** 2 : 0), Math.sin(angle) * u * sag);
        paint[rib % 2].toArray(color, color.length);
      }
    for (let r = 0; r < rings; r++)
      for (let a = 0; a < across; a++) {
        const i = start + r * (across + 1) + a;
        index.push(i, i + 1, i + across + 1, i + 1, i + across + 2, i + across + 1);
      }
  }
  canopy.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  canopy.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
  canopy.setIndex(index);
  canopy.computeVertexNormals();
  const cloth = quarry.keep(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, side: THREE.DoubleSide, envMap: quarry.sky, envMapIntensity: 0.35 }));
  const tops = new THREE.InstancedMesh(canopy, cloth, count);
  const pole = new THREE.CylinderGeometry(0.035, 0.035, 2.5, 10).translate(0, 1.25, 0);
  const poles = new THREE.InstancedMesh(pole, quarry.paint({ color: '#e8d2a4', roughness: 0.5, baked: false }), count);
  const group = new THREE.Group();
  for (const mesh of [tops, poles]) {
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    group.add(mesh);
  }
  const local = new THREE.Matrix4();
  return {
    group,
    set(slot: number, place: THREE.Matrix4, open: number) {
      poles.setMatrixAt(slot, place);
      const reach = 0.13 + 1.35 * open;
      const rise = 1.55 - 0.95 * open;
      tops.setMatrixAt(
        slot,
        local
          .makeScale(reach, rise, reach)
          .setPosition(0, 2.52 - rise, 0)
          .premultiply(place),
      );
      poles.instanceMatrix.needsUpdate = tops.instanceMatrix.needsUpdate = true;
    },
  };
}
