import * as THREE from 'three';
import { patch, seeded } from '../../whitepill/stage/kit';
import { PALETTE } from '../act';
import type { Cue } from '../score';

const PETALS = 7;
/** A daisy-headed wildflower half a metre tall. `part` is 0 stem, 1 petal, 2 heart. */
function geometry(): THREE.BufferGeometry {
  const position: number[] = [];
  const part: number[] = [];
  const tri = (kind: number, ...points: number[]) => {
    position.push(...points);
    part.push(kind, kind, kind);
  };
  for (const turn of [0, Math.PI / 2]) {
    const [x, z] = [Math.cos(turn) * 0.006, Math.sin(turn) * 0.006];
    tri(0, -x, 0, -z, x, 0, z, x, 0.5, z);
    tri(0, -x, 0, -z, x, 0.5, z, -x, 0.5, -z);
  }
  const ring = (a: number, r: number, y: number): [number, number, number] => [Math.cos(a) * r, 0.5 + y, Math.sin(a) * r];
  for (let i = 0; i < PETALS; i++) {
    const a = (i / PETALS) * Math.PI * 2;
    const w = (Math.PI / PETALS) * 0.96;
    const [root, left, right, tip] = [ring(a, 0.012, 0), ring(a - w, 0.062, 0.016), ring(a + w, 0.062, 0.016), ring(a, 0.09, 0.008)];
    tri(1, ...root, ...right, ...left);
    tri(1, ...left, ...right, ...tip);
    const b = ((i + 1) / PETALS) * Math.PI * 2;
    tri(2, ...ring(a, 0.026, 0.012), 0, 0.53, 0, ...ring(b, 0.026, 0.012));
  }
  const made = new THREE.BufferGeometry();
  made.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  made.setAttribute('part', new THREE.Float32BufferAttribute(part, 1));
  made.computeVertexNormals();
  return made;
}

const COLORS = [PALETTE.cloud, PALETTE.lemon, '#ff9ec4', PALETTE.cloud, '#d9a7ff', '#ff7a5c', PALETTE.lemon].map((color) => new THREE.Color(color));

/** Somewhere flowers come up: from its middle outwards, `radius` metres of them, beginning at `born`. */
export type Bloom = { id: number; at: THREE.Vector3; radius: number; born: number };
export type Flowers = {
  mesh: THREE.InstancedMesh;
  /** The blooms there are right now. The last `spots` of them count. */
  update(cue: Cue, blooms: readonly Bloom[], wind: number): void;
  dispose(): void;
};

/** Wildflowers that come up out of the grass wherever they are asked to, `each` of them in up to `spots` places. */
export function buildFlowers(spots: number, each: number, heightAt: (x: number, z: number) => number): Flowers {
  const uniforms = { clock: { value: 0 }, breeze: { value: 0.5 } };
  const count = spots * each;
  const mesh = new THREE.InstancedMesh(
    geometry(),
    patch(new THREE.MeshStandardMaterial({ roughness: 0.6, side: THREE.DoubleSide }), 'bliss-flower', uniforms, {
      head: 'attribute float part, born;\nvarying float vPart;\nuniform float clock, breeze;',
      vertex: {
        begin_vertex: /* glsl */ `
  vPart = part;
  #ifdef USE_INSTANCING
  {
    vec3 root = instanceMatrix[3].xyz;
    float lot = fract(root.x * 7.13 + root.z * 3.71);
    float open = clamp((clock - born) * 2.2, 0.0, 1.0);
    // Up past its height, then back: every flower arrives with a nod.
    open = open <= 0.0 ? 0.0 : 1.0 + 2.6 * pow(open - 1.0, 3.0) + 1.6 * pow(open - 1.0, 2.0);
    transformed *= open;
    float h = position.y * 2.0;
    transformed.x += h * h * (0.10 + 0.07 * sin(clock * 2.3 + root.x * 0.6 + lot * 6.0)) * breeze;
    transformed.z += h * h * 0.05 * sin(clock * 3.1 + root.z * 0.8 + lot * 9.0) * breeze;
  }
  #endif`,
      },
      fragmentHead: 'varying float vPart;',
      fragment: {
        color_fragment: 'if (vPart < 0.5) diffuseColor.rgb = vec3(0.10, 0.30, 0.03); else if (vPart > 1.5) diffuseColor.rgb = vec3(1.0, 0.62, 0.06);',
        emissivemap_fragment: 'totalEmissiveRadiance += diffuseColor.rgb * 0.16;',
      },
    }),
    count,
  );
  const born = new THREE.InstancedBufferAttribute(new Float32Array(count).fill(1e6), 1);
  mesh.geometry.setAttribute('born', born);
  mesh.frustumCulled = false;
  const random = seeded(93);
  const lots = Array.from({ length: each }, (_, i) => {
    const r = Math.sqrt((i + 0.4) / each);
    const a = i * 2.39996 + random() * 0.5;
    return { x: Math.cos(a) * r, z: Math.sin(a) * r, r, tilt: (random() - 0.5) * 0.5, yaw: random() * 6.283, size: 0.55 + random() * 0.55 };
  });
  const [matrix, turn, euler, at, size] = [new THREE.Matrix4(), new THREE.Quaternion(), new THREE.Euler(), new THREE.Vector3(), new THREE.Vector3()];
  const gone = new THREE.Matrix4().makeScale(0, 0, 0);
  for (let i = 0; i < count; i++) {
    mesh.setMatrixAt(i, gone);
    mesh.setColorAt(i, COLORS[i % COLORS.length]);
  }
  /** The bloom each place was last laid out for. */
  const laid: (number | null)[] = new Array(spots).fill(null);
  return {
    mesh,
    update(cue, blooms, wind) {
      uniforms.clock.value = cue.time;
      uniforms.breeze.value = wind;
      const seen = blooms.slice(-spots);
      const wanted: (Bloom | null)[] = new Array(spots).fill(null);
      for (const bloom of seen) wanted[bloom.id % spots] = bloom;
      let moved = false;
      wanted.forEach((bloom, slot) => {
        const key = bloom ? bloom.id : null;
        if (laid[slot] === key) return;
        laid[slot] = key;
        moved = true;
        lots.forEach((lot, i) => {
          const n = slot * each + i;
          if (!bloom) return mesh.setMatrixAt(n, gone);
          const [x, z] = [bloom.at.x + lot.x * bloom.radius, bloom.at.z + lot.z * bloom.radius];
          euler.set(lot.tilt + 0.2, lot.yaw + bloom.id, lot.tilt);
          matrix.compose(at.set(x, heightAt(x, z) - 0.02, z), turn.setFromEuler(euler), size.setScalar(lot.size));
          mesh.setMatrixAt(n, matrix);
          born.setX(n, bloom.born + lot.r * bloom.radius * 0.16);
          mesh.setColorAt(n, COLORS[(bloom.id * 3 + (i % 5 ? 0 : i)) % COLORS.length]);
        });
      });
      if (!moved) return;
      mesh.instanceMatrix.needsUpdate = born.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    },
    dispose() {
      mesh.dispose();
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
    },
  };
}
