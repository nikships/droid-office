import * as THREE from 'three';
import { toonUnique } from '../toon';

/** Leave a tuft of real grass growing on top of something for the rest of the session. Asking twice leaves one. */
export function leaveGrass(on: THREE.Object3D) {
  if (on.getObjectByName('bliss-grass')) return;
  const under = new THREE.Box3();
  const part = new THREE.Box3();
  // Sprites hang here too, and a ray without a camera throws on those.
  const solid: THREE.Mesh[] = [];
  on.updateWorldMatrix(true, true);
  on.traverse((node) => {
    if (node instanceof THREE.Mesh && node.parent?.name !== 'white-pill') solid.push(node);
  });
  for (const mesh of solid) under.union(part.setFromObject(mesh));
  under.applyMatrix4(on.matrixWorld.clone().invert());
  const [points, index]: [number[], number[]] = [[], []];
  const BLADES = 46;
  const RINGS = 5;
  for (let i = 0; i < BLADES; i++) {
    // A golden-angle spread, tallest in the middle.
    const away = Math.sqrt((i + 0.5) / BLADES);
    const [x, z] = [Math.cos(i * 2.4) * away * 0.07, Math.sin(i * 2.4) * away * 0.035];
    const tall = 0.15 * (1.05 - 0.55 * away) * (0.8 + 0.4 * Math.abs(Math.sin(i * 12.9)));
    const lean = tall * (0.25 + 0.6 * away);
    const turn = i * 2.4 + Math.sin(i * 7.1) * 0.8;
    const first = points.length / 3;
    for (let k = 0; k <= RINGS; k++) {
      const up = k / RINGS;
      const half = 0.0042 * (1 - up ** 1.6);
      const out = lean * up * up;
      for (const side of [-1, 1]) points.push(x + Math.cos(turn) * out - Math.sin(turn) * half * side, tall * up, z + Math.sin(turn) * out + Math.cos(turn) * half * side);
      if (k) index.push(first + k * 2 - 2, first + k * 2 - 1, first + k * 2, first + k * 2, first + k * 2 - 1, first + k * 2 + 1);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  const blade = toonUnique('#6fbf2f', 'paint');
  blade.emissive.set('#1f4a10');
  blade.side = THREE.DoubleSide;
  const tuft = new THREE.Mesh(geometry, blade);
  tuft.name = 'bliss-grass';
  const root = new THREE.Vector3(THREE.MathUtils.lerp(under.min.x, under.max.x, 0.36), under.max.y, THREE.MathUtils.lerp(under.min.z, under.max.z, 0.72));
  // The top may be curved, so plant it where it really is.
  const above = on.localToWorld(root.clone().setY(under.max.y + 0.5));
  const [ground] = new THREE.Raycaster(above, new THREE.Vector3(0, -1, 0)).intersectObjects(solid, false);
  if (ground) root.copy(on.worldToLocal(ground.point.clone()));
  tuft.position.copy(root).y -= 0.004;
  on.add(tuft);
  // The office freezes its furniture; this never moves either.
  tuft.updateMatrixWorld(true);
  tuft.matrixAutoUpdate = false;
}
