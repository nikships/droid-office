import * as THREE from 'three';

type Far = (x: number, y: number, z: number) => number;

/** Two distances as one, with the crease between them filled in over `k` metres. */
export const melt = (a: number, b: number, k: number) => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
};
/** Roughly how far a point is from a ball that has been squeezed to three radii. */
export const egg = (x: number, y: number, z: number, a: number, b: number, c: number) => {
  const k = Math.hypot(x / a, y / b, z / c);
  return k < 1e-6 ? -Math.min(a, b, c) : (k * (k - 1)) / Math.hypot(x / (a * a), y / (b * b), z / (c * c));
};

/** The skin of whatever `far` says the distance to, below 0 inside it: one corner for every cell it runs through. Stops after each slice. */
export function* skin(far: Far, lo: THREE.Vector3Tuple, hi: THREE.Vector3Tuple, cell: number): Generator<void, THREE.BufferGeometry> {
  const [nx, ny, nz] = lo.map((low, i) => Math.ceil((hi[i] - low) / cell) + 1);
  const at = (i: number, j: number, k: number) => (k * ny + j) * nx + i;
  const value = new Float32Array(nx * ny * nz);
  for (let k = 0; k < nz; k++) {
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) value[at(i, j, k)] = far(lo[0] + i * cell, lo[1] + j * cell, lo[2] + k * cell);
    if (k % 3 === 2) yield;
  }
  const corner = new Int32Array(value.length).fill(-1);
  const spots: number[] = [];
  const index: number[] = [];
  const around = [0, 1, 2, 3, 4, 5, 6, 7].map((n) => [n & 1, (n >> 1) & 1, n >> 2] as const);
  const edges = around.flatMap((a, n) => [1, 2, 4].filter((bit) => !(n & bit)).map((bit) => [a, around[n | bit], n, n | bit] as const));
  const near = new Float32Array(8);
  for (let k = 0; k < nz - 1; k++)
    for (let j = 0; j < ny - 1; j++)
      for (let i = 0; i < nx - 1; i++) {
        let inside = 0;
        for (let n = 0; n < 8; n++) {
          near[n] = value[at(i + around[n][0], j + around[n][1], k + around[n][2])];
          if (near[n] < 0) inside++;
        }
        if (inside === 0 || inside === 8) continue;
        let [x, y, z, count] = [0, 0, 0, 0];
        for (const [a, b, from, to] of edges) {
          if (near[from] < 0 === near[to] < 0) continue;
          const share = near[from] / (near[from] - near[to]);
          x += a[0] + (b[0] - a[0]) * share;
          y += a[1] + (b[1] - a[1]) * share;
          z += a[2] + (b[2] - a[2]) * share;
          count++;
        }
        corner[at(i, j, k)] = spots.length / 3;
        spots.push(lo[0] + (i + x / count) * cell, lo[1] + (j + y / count) * cell, lo[2] + (k + z / count) * cell);
      }
  yield;
  // Every edge of the grid that goes through the skin has four cells round it, and they make a square.
  const steps = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ] as const;
  for (let k = 1; k < nz - 1; k++)
    for (let j = 1; j < ny - 1; j++)
      for (let i = 1; i < nx - 1; i++)
        for (let axis = 0; axis < 3; axis++) {
          const [here, there] = [value[at(i, j, k)], value[at(i + steps[axis][0], j + steps[axis][1], k + steps[axis][2])]];
          if (here < 0 === there < 0) continue;
          const [u, v] = [steps[(axis + 1) % 3], steps[(axis + 2) % 3]];
          const a = corner[at(i - u[0] - v[0], j - u[1] - v[1], k - u[2] - v[2])];
          const b = corner[at(i - v[0], j - v[1], k - v[2])];
          const c = corner[at(i, j, k)];
          const d = corner[at(i - u[0], j - u[1], k - u[2])];
          if (here < 0) index.push(a, b, c, a, c, d);
          else index.push(a, c, b, a, d, c);
        }
  const made = new THREE.BufferGeometry();
  made.setAttribute('position', new THREE.Float32BufferAttribute(spots, 3));
  made.setIndex(index);
  made.computeVertexNormals();
  return made;
}
