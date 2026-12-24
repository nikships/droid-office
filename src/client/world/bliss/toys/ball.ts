import * as THREE from 'three';
import { patch } from '../../whitepill/stage/kit';
import { PALETTE } from '../act';

export type Ball = {
  mesh: THREE.Mesh;
  /** `beat` counts bounces: whole numbers are landings. It travels in a line and turns as it goes. */
  bounce(beat: number, from: THREE.Vector3, to: THREE.Vector3, height: number, heightAt: (x: number, z: number) => number): void;
  dispose(): void;
};
/** The pinball, let out: a beach ball `radius` metres across the middle, six gores of glossy vinyl with welded seams and a valve. */
export function buildBall(radius: number): Ball {
  const colors = ['#e64f9c', PALETTE.cloud, PALETTE.luna, PALETTE.cloud, PALETTE.lemon, PALETTE.cloud].map((c) => new THREE.Color(c));
  const mesh = new THREE.Mesh(
    new THREE.SphereGeometry(1, 72, 48),
    patch(
      new THREE.MeshPhysicalMaterial({ roughness: 0.2, clearcoat: 1, clearcoatRoughness: 0.06 }),
      'bliss-ball',
      { gores: { value: colors } },
      {
        head: 'varying vec3 vBall;',
        vertex: { begin_vertex: 'vBall = position;\n  { float g = abs(fract(atan(position.z, position.x) / 6.2831853 * 6.0) - 0.5) * 2.0; transformed *= 1.0 - 0.022 * smoothstep(0.75, 1.0, g) * (1.0 - position.y * position.y); }' },
        fragmentHead: 'varying vec3 vBall;\nuniform vec3 gores[6];',
        fragment: {
          color_fragment: `{
          vec3 q = normalize(vBall);
          float turn = fract(atan(q.z, q.x) / 6.2831853 + 1.0) * 6.0;
          diffuseColor.rgb = gores[int(min(floor(turn), 5.0))];
          float seam = (0.5 - abs(fract(turn) - 0.5)) * sqrt(max(1.0 - q.y * q.y, 0.0));
          diffuseColor.rgb *= 0.72 + 0.28 * smoothstep(0.004, 0.022, seam);
          float cap = smoothstep(0.966, 0.972, abs(q.y));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.95), cap);
          diffuseColor.rgb *= 1.0 - 0.45 * smoothstep(0.9992, 0.9996, q.y);
        }`,
        },
      },
    ),
  );
  mesh.castShadow = true;
  const axis = new THREE.Vector3();
  const path = new THREE.Vector3();
  return {
    mesh,
    bounce(beat, from, to, height, heightAt) {
      const k = beat - Math.floor(beat);
      path.subVectors(to, from);
      const { position } = mesh;
      position.copy(from).addScaledVector(path, beat);
      // Squashed for the instant it is down, and it keeps its volume.
      const down = Math.max(0, 1 - Math.min(k, 1 - k) * 14);
      const squash = 1 - 0.26 * down * down;
      position.y = heightAt(position.x, position.z) + radius * squash + 4 * height * k * (1 - k);
      mesh.scale.set(radius / Math.sqrt(squash), radius * squash, radius / Math.sqrt(squash));
      // A squashed ball must not turn, or the flat would roll with it.
      const travel = path.length() * (Math.floor(beat) + k);
      axis.set(path.z, 0, -path.x).normalize();
      mesh.quaternion.setFromAxisAngle(axis, down > 0 ? Math.round((travel / radius) * 0.6) : (travel / radius) * 0.6);
    },
    dispose() {
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
    },
  };
}
