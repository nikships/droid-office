import type * as THREE from 'three';
import { installProp, metalOrPaint } from './toon';
import { furnitureFinish } from './workbench';
export const installLoungeTable = (source: THREE.Object3D, office: THREE.Object3D) =>
  installProp(source, office, 'lounge-table', 'LoungeTable', (m) => (m.name === 'TableInlay' ? furnitureFinish(m.color, 'wood') : metalOrPaint(m, 'TableRubber', 'TableSignal')));
