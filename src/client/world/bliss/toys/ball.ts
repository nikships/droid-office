import * as THREE from 'three';
import { patch } from '../../whitepill/stage/kit';
import { PALETTE } from '../act';

export type Ball = {
  /** One metre in radius until it is scaled. */
  mesh: THREE.Mesh;
  /** Flattens it against the ground, whichever way up it is: 1 is round. It keeps its volume. */
  squash(amount: number): void;
  dispose(): void;
};
/** The pinball, let out: a beach ball, six gores of glossy vinyl with welded seams and a valve. `radius` is what it will be drawn at. */
export function buildBall(radius: number): Ball {
  const colors = ['#e64f9c', PALETTE.cloud, PALETTE.luna, PALETTE.cloud, PALETTE.lemon, PALETTE.cloud].map((c) => new THREE.Color(c));
  const squash = { value: 1 };
  const mesh = new THREE.Mesh(
    new THREE.SphereGeometry(1, 96, 64),
    patch(
      new THREE.MeshPhysicalMaterial({ roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.05 }),
      'bliss-ball',
      { gores: { value: colors }, squash },
      {
        head: 'varying vec3 vBall;\nuniform float squash;',
        vertex: {
          begin_vertex: `vBall = position;
  { float g = abs(fract(atan(position.z, position.x) / 6.2831853 * 6.0) - 0.5) * 2.0; transformed *= 1.0 - ${(0.05 / Math.sqrt(radius)).toFixed(4)} * smoothstep(0.72, 1.0, g) * (1.0 - position.y * position.y); }
  {
    vec3 up = normalize(transpose(mat3(modelMatrix)) * vec3(0.0, 1.0, 0.0));
    float h = dot(transformed, up);
    transformed = (transformed - up * h) / sqrt(squash) + up * h * squash;
  }`,
        },
        fragmentHead: 'varying vec3 vBall;\nuniform vec3 gores[6];',
        fragment: {
          color_fragment: `{
          vec3 q = normalize(vBall);
          float turn = fract(atan(q.z, q.x) / 6.2831853 + 1.0) * 6.0;
          diffuseColor.rgb = gores[int(min(floor(turn), 5.0))];
          float seam = (0.5 - abs(fract(turn) - 0.5)) * sqrt(max(1.0 - q.y * q.y, 0.0));
          diffuseColor.rgb *= 0.72 + 0.28 * smoothstep(0.004, 0.016, seam);
          // A welded hem runs beside every seam, ridged as finely as the iron was, so that up close it is a very big ball.
          float hem = smoothstep(0.03, 0.026, abs(seam - 0.05));
          float ridges = q.y * ${(radius * 20).toFixed(1)};
          float fine = 1.0 - smoothstep(0.2, 0.6, fwidth(ridges));
          diffuseColor.rgb *= 1.0 - hem * (0.05 + 0.09 * fine * sin(ridges * 6.2831853)) - 0.12 * fine * smoothstep(0.004, 0.0, abs(abs(seam - 0.05) - 0.028));
          float cap = smoothstep(0.966, 0.970, abs(q.y));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.95), cap);
          diffuseColor.rgb *= 1.0 - 0.45 * smoothstep(0.9992, 0.9996, q.y);
        }`,
          emissivemap_fragment: 'totalEmissiveRadiance += diffuseColor.rgb * 0.12;',
        },
      },
    ),
  );
  mesh.castShadow = true;
  return {
    mesh,
    squash: (amount) => void (squash.value = amount),
    dispose() {
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
    },
  };
}
