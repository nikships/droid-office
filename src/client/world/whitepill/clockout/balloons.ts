import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { PALETTE } from '../act';
import type { Quarry } from '../monuments/materials';
import { splice } from '../monuments/materials';

const COLORS = [PALETTE.poppy, PALETTE.gold, PALETTE.mint, PALETTE.sky, PALETTE.orange, '#f7b2a0', PALETTE.wheat, PALETTE.red];
const UP = new THREE.Vector3(0, 1, 0);

/** Balloons on strings. After dark each is a lantern. */
export function buildBalloons(quarry: Quarry, count: number) {
  const skin = new THREE.SphereGeometry(1, 18, 12);
  const p = skin.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i);
    const waist = y < 0 ? 1 - 0.2 * y * y : 1;
    p.setXYZ(i, p.getX(i) * waist, y * (y < 0 ? 1.28 : 1.06), p.getZ(i) * waist);
  }
  skin.computeVertexNormals();
  const knot = new THREE.ConeGeometry(0.13, 0.2, 10).translate(0, -1.34, 0);
  const shape = mergeGeometries([skin, knot])!;
  skin.dispose();
  knot.dispose();
  const glow = { value: 0 };
  const material = splice(
    quarry.keep(new THREE.MeshPhysicalMaterial({ roughness: 0.28, clearcoat: 1, clearcoatRoughness: 0.1, envMap: quarry.sky, envMapIntensity: 0.5 })),
    'balloon',
    { uGlow: glow },
    {
      vertexHead: 'varying float vHigh;',
      vertex: 'vHigh = position.y;',
      head: 'varying float vHigh; uniform float uGlow;',
      // A flame hangs in the neck, so the light pools low and thins toward the crown.
      emissive: 'totalEmissiveRadiance += (diffuseColor.rgb + vec3(0.25, 0.11, 0.02)) * uGlow * mix(1.5, 0.35, smoothstep(-1.2, 0.9, vHigh));',
    },
  );
  const skins = new THREE.InstancedMesh(shape, material, count);
  const strings = new THREE.InstancedMesh(new THREE.CylinderGeometry(1, 1, 1, 4, 1, true).translate(0, 0.5, 0), quarry.keep(new THREE.MeshStandardMaterial({ color: '#e9d5b0', roughness: 0.9 })), count);
  const color = new THREE.Color();
  for (let i = 0; i < count; i++) skins.setColorAt(i, color.set(COLORS[(i * 5 + (i >> 3)) % COLORS.length]));
  skins.frustumCulled = strings.frustumCulled = false;
  const matrix = new THREE.Matrix4();
  const turn = new THREE.Quaternion();
  const size = new THREE.Vector3();
  const along = new THREE.Vector3();
  const nothing = new THREE.Matrix4().makeScale(0, 0, 0);
  return {
    meshes: [skins, strings],
    material,
    /** `tie` is where the string is held, `at` the balloon's middle, `full` its radius once blown up. */
    set(i: number, tie: THREE.Vector3 | null, at: THREE.Vector3, full: number) {
      if (full < 0.01) {
        skins.setMatrixAt(i, nothing);
        strings.setMatrixAt(i, nothing);
        return;
      }
      along.copy(at);
      if (tie) along.sub(tie);
      else along.copy(UP);
      const length = along.length();
      turn.setFromUnitVectors(UP, along.divideScalar(length));
      skins.setMatrixAt(i, matrix.compose(at, turn, size.setScalar(full)));
      if (tie) strings.setMatrixAt(i, matrix.compose(tie, turn, size.set(0.035, Math.max(0.01, length - 1.3 * full), 0.035)));
      else strings.setMatrixAt(i, nothing);
    },
    commit(night: number, flying: boolean) {
      skins.visible = strings.visible = flying;
      glow.value = night;
      skins.instanceMatrix.needsUpdate = strings.instanceMatrix.needsUpdate = true;
    },
  };
}
export type Balloons = ReturnType<typeof buildBalloons>;
