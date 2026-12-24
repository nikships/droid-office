import * as THREE from 'three';
import { sweep } from './forge';

/** The wire runs over the table: out of the library's roof, round the sides, and one straight across the road. */
const RUNS: readonly (readonly (readonly [x: number, y: number, z: number])[])[] = [
  [
    [8, 31, 3],
    [30, 29, 16],
    [43, 24, 44],
    [31, 20, 74],
    [42, 17, 100],
    [35, 13, 124],
    [48, 7, 146],
  ],
  [
    [-8, 31, 4],
    [-27, 30, 20],
    [-36, 25, 50],
    [-25, 20, 80],
    [-42, 16, 104],
    [-34, 12, 128],
    [-48, 7, 148],
  ],
  [
    [22, 34, -14],
    [44, 30, 20],
    [30, 25, 58],
    [2, 21, 78],
    [-22, 19, 96],
    [-30, 24, 122],
    [-54, 20, 134],
  ],
];
const SAMPLES = 220;
/** From the middle of a ball on the wires to each of them. */
const GIRTH = 1.15;
const EACH = 5;
/** Beats a ball takes from one end to the other. */
const TAKES = 5;

/** What the wire runs are built of, and where the balls on them are on any beat. */
export function wires() {
  const paths = RUNS.map((points) => {
    const curve = new THREE.CatmullRomCurve3(
      points.map((p) => new THREE.Vector3(...p)),
      false,
      'centripetal',
    );
    return curve.getSpacedPoints(SAMPLES);
  });
  const parts: THREE.BufferGeometry[] = [];
  const dir = new THREE.Vector3();
  const side = new THREE.Vector3();
  const up = new THREE.Vector3();
  const UP = new THREE.Vector3(0, 1, 0);
  for (const path of paths) {
    for (const a of [-0.35, 0.35, 1.05, -1.05]) {
      const [x, y] = [Math.sin(a * 1.5) * GIRTH, -Math.cos(a * 1.5) * GIRTH];
      parts.push(
        sweep(
          path,
          Array.from({ length: 7 }, (_, i) => [x + 0.13 * Math.cos((i / 6) * Math.PI * 2), y + 0.13 * Math.sin((i / 6) * Math.PI * 2)] as const),
        ),
      );
    }
    for (let i = 3; i < SAMPLES; i += 5) {
      dir.subVectors(path[i + 1] ?? path[i], path[i - 1]).normalize();
      side.crossVectors(dir, UP).normalize();
      up.crossVectors(side, dir);
      // Three quarters of a ring, open at the top.
      const rib = new THREE.TorusGeometry(GIRTH + 0.14, 0.11, 6, 20, Math.PI * 1.3).rotateZ(-Math.PI * 1.15);
      parts.push(rib.applyMatrix4(new THREE.Matrix4().makeBasis(side, up, dir.negate()).setPosition(path[i])));
    }
  }
  return {
    parts,
    count: paths.length * EACH,
    /** Where one of the balls is. They leave the top on the beat, one after another. */
    ball(i: number, beat: number, out: THREE.Vector3): THREE.Vector3 {
      const path = paths[i % paths.length];
      // The place is drawn before its first beat, on the way in.
      const x = THREE.MathUtils.euclideanModulo((beat + (Math.floor(i / paths.length) * TAKES) / EACH + (i % paths.length) * 0.5) / TAKES, 1) * SAMPLES;
      const k = Math.min(SAMPLES - 1, Math.floor(x));
      return out.lerpVectors(path[k], path[k + 1], x - k);
    },
  };
}
