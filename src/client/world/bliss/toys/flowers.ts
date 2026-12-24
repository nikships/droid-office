import * as THREE from 'three';
import { patch, seeded } from '../../whitepill/stage/kit';
import { PALETTE } from '../act';
import type { Cue } from '../score';

export type Flowers = {
  group: THREE.Group;
  /** Every flower within `radius` metres of `at` is open; the ones at the edge are just coming up. */
  update(cue: Cue, bloom: { at: THREE.Vector3; radius: number; wind: number }): void;
  dispose(): void;
};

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

const COLORS = [PALETTE.cloud, PALETTE.cloud, PALETTE.lemon, '#ffffff', '#d9a7ff', '#ff9ec4', PALETTE.lemon];
export function buildFlowers(count: number, center: THREE.Vector3, spread: number, heightAt: (x: number, z: number) => number): Flowers {
  const group = new THREE.Group();
  const uniforms = { clock: { value: 0 }, breeze: { value: 0.5 }, seat: { value: new THREE.Vector4() } };
  const material = patch(new THREE.MeshStandardMaterial({ roughness: 0.6, side: THREE.DoubleSide }), 'bliss-flower', uniforms, {
    head: 'attribute float part;\nvarying float vPart;\nuniform float clock, breeze;\nuniform vec4 seat;',
    vertex: {
      begin_vertex: /* glsl */ `
  vPart = part;
  #ifdef USE_INSTANCING
  {
    vec3 root = instanceMatrix[3].xyz;
    float lot = fract(root.x * 7.13 + root.z * 3.71);
    float open = clamp((seat.w - distance(root.xz, seat.xz)) / (1.5 + seat.w * 0.12) + 0.6 * lot, 0.0, 1.0);
    // Up past its height, then back: every flower arrives with a nod.
    open = open <= 0.0 ? 0.0 : 1.0 + 2.2 * pow(open - 1.0, 3.0) + 1.2 * pow(open - 1.0, 2.0);
    transformed *= open;
    float h = position.y * 2.0;
    transformed.x += h * h * (0.10 + 0.07 * sin(clock * 2.3 + root.x * 0.6 + lot * 6.0)) * breeze;
    transformed.z += h * h * 0.05 * sin(clock * 3.1 + root.z * 0.8 + lot * 9.0) * breeze;
  }
  #endif`,
    },
    fragmentHead: 'varying float vPart;',
    fragment: { color_fragment: 'if (vPart < 0.5) diffuseColor.rgb = vec3(0.10, 0.30, 0.03); else if (vPart > 1.5) diffuseColor.rgb = vec3(1.0, 0.62, 0.06);' },
  });
  const mesh = new THREE.InstancedMesh(geometry(), material, count);
  mesh.frustumCulled = false;
  const random = seeded(93);
  const [matrix, turn, euler, at, size, color] = [new THREE.Matrix4(), new THREE.Quaternion(), new THREE.Euler(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Color()];
  // Drifts: a few dozen patches, each mostly of one kind.
  const drifts = Array.from({ length: 46 }, () => ({ a: random() * Math.PI * 2, r: spread * Math.sqrt(random()), kind: Math.floor(random() * COLORS.length), wide: 1.2 + random() * 3.4 }));
  for (let i = 0; i < count; i++) {
    const drift = drifts[i % drifts.length];
    const [a, r] = [random() * Math.PI * 2, drift.wide * Math.sqrt(-Math.log(1 - random() * 0.95))];
    const x = center.x + Math.cos(drift.a) * drift.r + Math.cos(a) * r;
    const z = center.z + Math.sin(drift.a) * drift.r + Math.sin(a) * r;
    euler.set((random() - 0.5) * 0.5 + 0.25, random() * 6.283, (random() - 0.5) * 0.5);
    matrix.compose(at.set(x, heightAt(x, z) - 0.02, z), turn.setFromEuler(euler), size.setScalar(0.9 + random() * 0.8));
    mesh.setMatrixAt(i, matrix);
    mesh.setColorAt(i, color.set(COLORS[random() < 0.82 ? drift.kind : Math.floor(random() * COLORS.length)]));
  }
  group.add(mesh);
  return {
    group,
    update(cue, { at: from, radius, wind }) {
      uniforms.clock.value = cue.time;
      uniforms.breeze.value = wind;
      uniforms.seat.value.set(from.x, 0, from.z, radius);
      group.visible = radius > 0;
    },
    dispose() {
      mesh.dispose();
      mesh.geometry.dispose();
      material.dispose();
    },
  };
}
