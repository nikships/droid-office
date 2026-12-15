import type * as THREE from 'three';
import { metalOnly, restyle, toon } from './toon';
import { furnitureFinish } from './workbench';
export function installTaskChairs(source: THREE.Object3D, chairs: Iterable<THREE.Group>): void {
  const model = restyle(source.clone(true), (m) => {
    if (m.name === 'ChairFabric') return furnitureFinish(m.color, 'fabric');
    if (m.name === 'ChairShell') return toon(m.color, { finish: 'rubber' });
    if (m.name === 'ChairStitch') return toon(m.color, { emissive: '#84300c' });
    return metalOnly(m);
  });
  model.name = 'task-chair';
  for (const chair of chairs) void (chair.clear(), chair.add(model.clone(true)));
}
