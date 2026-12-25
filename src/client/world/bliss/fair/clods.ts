import * as THREE from 'three';
import { seeded } from '../../whitepill/stage/kit';
import { PALETTE } from '../act';
import { land } from './way';

const CLODS = 64;
const PETALS = 150;
const PULL = 15;
/** Metres round the blow they come out of the ground: just past the edge of the hand. */
const RIM = [3.5, 7] as const;
const LASTS = 4.2;

type Bit = { side: number; out: number; away: number; up: number; size: number; spin: THREE.Vector3; turns: number; late: number };

/** Turf and petals the size of an armchair, thrown up where something enormous strikes the hill. One lot for every blow, as the next comes before the last is down. */
export function buildClods(blows: readonly number[]) {
  const random = seeded(41);
  const bits = (count: number, fast: readonly [number, number], big: readonly [number, number]): Bit[] =>
    Array.from({ length: count }, () => ({
      side: random() * Math.PI * 2,
      out: RIM[0] + (RIM[1] - RIM[0]) * random(),
      away: 2 + 7 * random(),
      up: fast[0] + (fast[1] - fast[0]) * random() ** 1.5,
      size: big[0] + (big[1] - big[0]) * random() ** 2,
      spin: new THREE.Vector3(random() - 0.5, random() - 0.5, random() - 0.5).normalize(),
      turns: 2 + 5 * random(),
      late: 0.12 * random(),
    }));
  const turf = new THREE.IcosahedronGeometry(1, 2).scale(1, 0.62, 0.85);
  const colors: number[] = [];
  const [grass, earth] = [new THREE.Color('#5cb52b'), new THREE.Color('#6d4526')];
  const { position } = turf.attributes;
  for (let i = 0; i < position.count; i++) {
    const [x, y, z] = [position.getX(i), position.getY(i), position.getZ(i)];
    const lump = 1 + 0.16 * Math.sin(5 * x + 3 * z) + 0.12 * Math.sin(7 * y - 4 * x);
    position.setXYZ(i, x * lump, y * lump, z * lump);
    colors.push(...(y > 0.12 ? grass : earth).toArray());
  }
  turf.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  turf.computeVertexNormals();
  const petal = new THREE.SphereGeometry(1, 10, 6).scale(1, 0.14, 0.6);
  const lots = [
    { bits: bits(CLODS, [11, 27], [0.45, 1.5]), mesh: new THREE.InstancedMesh(turf, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }), CLODS * blows.length), drag: 0 },
    { bits: bits(PETALS, [14, 32], [0.45, 0.95]), mesh: new THREE.InstancedMesh(petal, new THREE.MeshStandardMaterial({ roughness: 0.6 }), PETALS * blows.length), drag: 0.9 },
  ];
  const group = new THREE.Group();
  const tints = ['#ffffff', PALETTE.lemon, '#ffffff', PALETTE.start, '#ffd3e2'].map((color) => new THREE.Color(color));
  for (let i = 0; i < PETALS * blows.length; i++) lots[1].mesh.setColorAt(i, tints[i % tints.length]);
  for (const { mesh } of lots) {
    mesh.frustumCulled = false;
    group.add(mesh);
  }
  const [matrix, turn, at, size] = [new THREE.Matrix4(), new THREE.Quaternion(), new THREE.Vector3(), new THREE.Vector3()];
  return {
    group,
    /** `from` is where each of the blows landed. */
    update(time: number, from: readonly THREE.Vector3[]) {
      group.visible = time >= blows[0] && time < blows.at(-1)! + LASTS;
      if (!group.visible) return;
      for (const { bits, mesh, drag } of lots) {
        blows.forEach((blow, n) => {
          bits.forEach((bit, i) => {
            const age = time - blow - bit.late;
            // Air holds the light ones back, and then lets them down slowly.
            const t = drag ? (1 - Math.exp(-drag * Math.max(0, age))) / drag : age;
            const side = bit.side + n * 2.1;
            const far = bit.out + bit.away * t;
            at.set(from[n].x + Math.cos(side) * far, 0, from[n].z + Math.sin(side) * far);
            at.y = land(at.x, at.z) - bit.size + bit.up * t - (drag ? 5 * Math.max(0, age - t) : 0.5 * PULL * t * t);
            const shown = age > 0 && at.y > land(at.x, at.z) - 1.2 * bit.size;
            turn.setFromAxisAngle(bit.spin, bit.turns * age);
            mesh.setMatrixAt(n * bits.length + i, matrix.compose(at, turn, size.setScalar(shown ? bit.size : 0)));
          });
        });
        mesh.instanceMatrix.needsUpdate = true;
      }
    },
    dispose() {
      for (const { mesh } of lots) mesh.dispose();
    },
  };
}
