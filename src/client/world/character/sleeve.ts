import * as THREE from 'three';

const AROUND = 32;
const THREAD = 0.023;
/** Where the seam runs, in radians up from the outside of the right arm. The owner looks down on it. */
const SEAM = 0.95;
const HEM = 0.021;
const { lerp, smoothstep } = THREE.MathUtils;

type Cut = {
  /** Metres along the arm from the wrist, or from the elbow for an upper arm. */
  from: number;
  long: number;
  /** Half its thickness at either end. */
  wide: readonly [number, number];
  side: 1 | -1;
  /** Turned up and stitched at the near end. */
  hem?: boolean;
  /** How deep the cloth creases: 1 for an arm that is always bending, less for one that is mostly held out. */
  creased?: number;
  /** How much of the shirt's own colour there is at either end. It gets darker towards the shoulder: what matters is the hand. */
  shade?: readonly [number, number];
};

/** A sleeve along +z: a hem, a seam down the outside, and cloth that has been bent at the elbow all day. */
export function sleeve({ from, long, wide: [near, far], side, hem = true, creased = 1, shade: [bright, dim] = hem ? [0.74, 0.26] : [0.24, 0.24] }: Cut): THREE.BufferGeometry {
  const rows = Math.round(long / 0.008);
  const [at, tint, uv, index]: number[][] = [[], [], [], []];
  const tiles = Math.round((Math.PI * 2 * near) / THREAD);
  // A little past either end, closing up, so no open edge is ever seen from behind.
  const stations: [z: number, share: number][] = [[0.004, 0.72], ...Array.from({ length: rows + 1 }, (_, i): [number, number] => [(long * i) / rows, 1]), [long + near * 0.45, 0.8], [long + near * 0.75, 0.35], [long + near * 0.8, 0]];
  for (const [z, share] of stations) {
    const k = z / long;
    const pulled = 1 - smoothstep(k, 0.05, 0.4);
    const bent = smoothstep(k, 0.5, 0.92);
    for (let j = 0; j <= AROUND; j++) {
      const turn = ((j % AROUND) / AROUND) * Math.PI * 2;
      // Creases run round the arm on a slant and die out on the outside, where the cloth is stretched.
      const inside = 0.55 - 0.45 * Math.sin(turn);
      const rings = Math.sin(z * 128 + 1.6 * Math.sin(turn + 0.6) + 0.9) * (0.3 + 0.5 * pulled + bent * inside);
      const folds = 0.6 * Math.sin(z * 71 - turn * 2 + 2.1) * (0.5 + 0.4 * bent);
      // On a straight arm the rings break up into a fold here and there.
      const here = lerp(smoothstep(Math.sin(z * 37 + turn + 0.4), -0.5, 1), 1, creased);
      const crease = creased * (rings * here + folds);
      const off = Math.abs(Math.atan2(Math.sin(turn - SEAM), Math.cos(turn - SEAM))) * near;
      const seam = 1 - smoothstep(off, 0.0012, 0.0052);
      const turned = hem ? 1 - smoothstep(z, HEM - 0.001, HEM + 0.003) : 0;
      const stitched = hem ? 1 - smoothstep(Math.abs(z - HEM + 0.0045), 0.0008, 0.0026) : 0;
      const r = (lerp(near, far, k) + 0.0042 * crease * (1 - turned) + 0.0016 * turned + 0.0011 * seam - 0.0009 * stitched) * share;
      at.push(side * Math.cos(turn) * r, Math.sin(turn) * r, from + z);
      const shade = lerp(bright, dim, k) * (1 - 0.6 * Math.max(0, -crease) * (1 - turned)) * (1 - 0.6 * seam * (1 - turned)) * (1 - 0.55 * stitched) * (0.8 + 0.2 * share);
      tint.push(shade, shade, shade);
      uv.push((j / AROUND) * tiles, z / THREAD);
    }
  }
  const ring = AROUND + 1;
  for (let i = 0; i < stations.length - 1; i++)
    for (let j = 0; j < AROUND; j++) {
      const [a, b] = [i * ring + j, (i + 1) * ring + j];
      const quad = side === 1 ? [a, a + 1, b, b, a + 1, b + 1] : [a, b, a + 1, b, b + 1, a + 1];
      index.push(...quad);
    }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(at, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(tint, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  const normal = geometry.getAttribute('normal');
  const [first, last] = [new THREE.Vector3(), new THREE.Vector3()];
  for (let i = 0; i < stations.length; i++) {
    first
      .fromBufferAttribute(normal, i * ring)
      .add(last.fromBufferAttribute(normal, i * ring + AROUND))
      .normalize();
    for (const j of [0, AROUND]) normal.setXYZ(i * ring + j, first.x, first.y, first.z);
  }
  return geometry;
}
