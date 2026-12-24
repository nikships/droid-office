import * as THREE from 'three';

/** The same vertices with fewer triangles: every vertex in a cell of the grid becomes one of them. For things seen small or reflected. */
export function coarse(from: THREE.BufferGeometry, cell: number) {
  const at = from.attributes.position;
  const kind = from.attributes.kind;
  const first = new Map<string, number>();
  const stands = Array.from({ length: at.count }, (_, i) => {
    const key = [Math.round(at.getX(i) / cell), Math.round(at.getY(i) / cell), Math.round(at.getZ(i) / cell), kind?.getX(i) ?? 0].join();
    const known = first.get(key);
    if (known !== undefined) return known;
    first.set(key, i);
    return i;
  });
  const index: number[] = [];
  const seen = new Set<string>();
  const old = from.index!;
  for (let i = 0; i < old.count; i += 3) {
    const [a, b, c] = [stands[old.getX(i)], stands[old.getX(i + 1)], stands[old.getX(i + 2)]];
    if (a === b || b === c || a === c) continue;
    const low = Math.min(a, b, c);
    const key = low === a ? `${a},${b},${c}` : low === b ? `${b},${c},${a}` : `${c},${a},${b}`;
    if (seen.has(key)) continue;
    seen.add(key);
    index.push(a, b, c);
  }
  const geometry = new THREE.BufferGeometry();
  for (const [name, attribute] of Object.entries(from.attributes)) geometry.setAttribute(name, attribute);
  geometry.setIndex(index);
  return geometry;
}
