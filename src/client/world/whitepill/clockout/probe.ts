import * as THREE from 'three';

const CELLS = 48;

/**
 * Finds the outside of a still shape, straight in from one side: for the `z` it is first met at coming along +z, say, or
 * the `x` coming along -x. Shooting a ray looks at every triangle there is; this looks at the few behind one cell.
 */
export function probe(geometry: THREE.BufferGeometry, along: 'x' | 'z', from: 1 | -1) {
  const { position } = geometry.attributes;
  const { index } = geometry;
  geometry.computeBoundingBox();
  const { min, max } = geometry.boundingBox!;
  const across = along === 'x' ? 'z' : 'x';
  const wide = CELLS / (max[across] - min[across]);
  const tall = CELLS / (max.y - min.y);
  const cell = (value: number, low: number, scale: number) => THREE.MathUtils.clamp(Math.floor((value - low) * scale), 0, CELLS - 1);
  const cells: number[][] = Array.from({ length: CELLS * CELLS }, () => []);
  // Across, up and deep of every corner.
  const corners: number[] = [];
  const at = new THREE.Vector3();
  for (let i = 0; i < (index?.count ?? position.count); i++) {
    at.fromBufferAttribute(position, index ? index.getX(i) : i);
    corners.push(at[across], at.y, at[along]);
  }
  for (let t = 0; t < corners.length; t += 9) {
    const [a, b, c] = [corners[t], corners[t + 3], corners[t + 6]];
    const [p, q, r] = [corners[t + 1], corners[t + 4], corners[t + 7]];
    const right = cell(Math.max(a, b, c), min[across], wide);
    const top = cell(Math.max(p, q, r), min.y, tall);
    for (let y = cell(Math.min(p, q, r), min.y, tall); y <= top; y++) for (let x = cell(Math.min(a, b, c), min[across], wide); x <= right; x++) cells[y * CELLS + x].push(t);
  }
  return (u: number, v: number): number | undefined => {
    if (u < min[across] || u > max[across] || v < min.y || v > max.y) return undefined;
    let met: number | undefined;
    for (const t of cells[cell(v, min.y, tall) * CELLS + cell(u, min[across], wide)]) {
      const [ax, ay, az, bx, by, bz, cx, cy, cz] = corners.slice(t, t + 9);
      const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
      if (!area) continue;
      const j = ((u - ax) * (cy - ay) - (cx - ax) * (v - ay)) / area;
      const k = ((bx - ax) * (v - ay) - (u - ax) * (by - ay)) / area;
      if (j < 0 || k < 0 || j + k > 1) continue;
      const deep = az + j * (bz - az) + k * (cz - az);
      if (met === undefined || deep * from > met * from) met = deep;
    }
    return met;
  };
}
