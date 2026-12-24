import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** Metres from the ring the fingers hold to the middle of the flame. */
export const HUNG = 0.2;

/** A pill of glass in a brass cage, with a light in it. Its origin is the ring it hangs from. */
export function buildLantern() {
  const group = new THREE.Group();
  const [radius, half] = [0.052, 0.062];
  const parts: THREE.BufferGeometry[] = [];
  const tube = (points: [number, number, number][], thick: number) => parts.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p))), 14, thick, 6));
  parts.push(new THREE.TorusGeometry(0.014, 0.0022, 6, 20));
  for (const side of [-1, 1])
    tube(
      [
        [side * 0.004, -0.013, 0],
        [side * 0.04, -0.045, 0],
        [side * 0.06, -0.09, 0],
        [side * 0.057, -HUNG + half, 0],
      ],
      0.0022,
    );
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const at = (r: number, y: number): [number, number, number] => [Math.cos(a) * r, -HUNG + y, Math.sin(a) * r];
    tube([at(0.02, half + 0.047), at(0.05, half + 0.028), at(radius + 0.005, 0), at(0.05, -half - 0.028), at(0.02, -half - 0.047)], 0.0018);
  }
  for (const y of [half * 0.55, -half * 0.55])
    parts.push(
      new THREE.TorusGeometry(radius + 0.005, 0.0022, 6, 36)
        .rotateX(Math.PI / 2)
        .translate(0, -HUNG + y, 0)
        .toNonIndexed(),
    );
  for (const side of [-1, 1]) parts.push(new THREE.CylinderGeometry(side > 0 ? 0.012 : 0.026, side > 0 ? 0.026 : 0.012, 0.018, 20).translate(0, -HUNG + side * (half + 0.05), 0));
  const frame = new THREE.Mesh(
    mergeGeometries(parts.map((part) => (part.index ? part.toNonIndexed() : part))),
    new THREE.MeshStandardMaterial({ color: '#b98238', metalness: 0.9, roughness: 0.32, emissive: '#ff9a3c', emissiveIntensity: 0.35 }),
  );
  for (const part of parts) part.dispose();
  const flame = new THREE.MeshBasicMaterial({ color: '#fff' });
  const glass = new THREE.Mesh(new THREE.CapsuleGeometry(radius, half * 1.1, 10, 28).translate(0, -HUNG, 0), flame);
  const halo = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uBright: { value: 1 } },
      vertexShader: `varying vec2 vAt; void main() { vAt = position.xy * 2.0; vec4 view = modelViewMatrix * vec4(0.0, ${(-HUNG).toFixed(3)}, 0.0, 1.0); view.xy += position.xy * 1.5 * length(modelMatrix[0].xyz); view.z += 0.1; gl_Position = projectionMatrix * view; }`,
      fragmentShader: 'varying vec2 vAt; uniform float uBright; void main() { float r = max(0.0, 1.0 - length(vAt)); gl_FragColor = vec4(vec3(1.0, 0.62, 0.26) * (r * r * r * 0.5) * uBright, 1.0); }',
    }),
  );
  halo.renderOrder = 21;
  group.add(frame, glass, halo);
  return {
    group,
    /** `lit` 0 to 1. It swings on its ring as whoever holds it walks. */
    update(at: THREE.Vector3, time: number, lit: number, stir: number, size: number) {
      group.position.copy(at);
      group.scale.setScalar(size);
      group.rotation.set((0.03 + 0.13 * stir) * Math.sin(time * 5.1), 0, (0.025 + 0.09 * stir) * Math.sin(time * 4.3 + 1));
      flame.color.setRGB(3.2, 1.9, 0.86).multiplyScalar(0.04 + lit);
      (halo.material as THREE.ShaderMaterial).uniforms.uBright.value = lit;
      halo.visible = lit > 0.01;
    },
  };
}
