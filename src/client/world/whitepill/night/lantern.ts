import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** Metres from the ring the fingers hold to the middle of the flame. */
const HUNG = 0.2;
const Y = new THREE.Vector3(0, 1, 0);

/** Metres of the crook below the hand that holds it, and where its tip is from there: over and ahead. */
export const BELOW = 1.1;
const TIP = [0, 0.56, -0.2] as const;

/** How a crook is held: where the hand is on it, the way up it, and the way whoever carries it faces, as an owner's yaw is. */
export type Held = { hand: THREE.Vector3; up: THREE.Vector3; yaw: number };
export const held = (): Held => ({ hand: new THREE.Vector3(), up: new THREE.Vector3(0, 1, 0), yaw: 0 });

/** A shepherd's crook of ash wood, bound in brass where it is held. */
function buildCrook() {
  const line = new THREE.CatmullRomCurve3(
    (
      [
        [0, -BELOW, 0],
        [0.006, -0.5, 0],
        [0, 0, 0],
        [0, 0.42, 0],
        [0, 0.58, -0.012],
        [0, 0.67, -0.07],
        [0, 0.66, -0.155],
        [0, 0.6, -0.195],
        [TIP[0], TIP[1], TIP[2]],
      ] as [number, number, number][]
    ).map((p) => new THREE.Vector3(...p)),
  );
  const wood = new THREE.Mesh(new THREE.TubeGeometry(line, 90, 0.0098, 10), new THREE.MeshStandardMaterial({ color: '#8a5c36', roughness: 0.6, emissive: '#6b3511', emissiveIntensity: 0.35 }));
  const bands = [-BELOW + 0.03, -0.115, 0.115, 0.4].map((y) => new THREE.CylinderGeometry(0.0125, 0.0125, y < -1 ? 0.06 : 0.018, 16).translate(0, y, 0));
  const brass = new THREE.Mesh(mergeGeometries([...bands, new THREE.SphereGeometry(0.015, 14, 10).translate(...TIP)]), new THREE.MeshStandardMaterial({ color: '#b98238', metalness: 0.9, roughness: 0.3 }));
  for (const band of bands) band.dispose();
  const crook = new THREE.Group();
  crook.add(wood, brass);
  return crook;
}

/** A pill of glass in a brass cage, with a light in it, on the end of a crook. */
export function buildLantern() {
  const both = new THREE.Group();
  const group = new THREE.Group();
  const crook = buildCrook();
  both.add(crook, group);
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
  // Frosted: white where the flame is behind it, honey towards the edges.
  const flame = new THREE.ShaderMaterial({
    uniforms: { uBright: { value: 1 } },
    vertexShader:
      'varying vec3 vNormal2, vView; varying float vUp; void main() { vec4 view = modelViewMatrix * vec4(position, 1.0); vNormal2 = normalMatrix * normal; vView = -view.xyz; vUp = position.y; gl_Position = projectionMatrix * view; }',
    fragmentShader: `varying vec3 vNormal2, vView; varying float vUp; uniform float uBright; void main() { float k = max(0.0, dot(normalize(vNormal2), normalize(vView))); float up = (vUp + ${HUNG.toFixed(2)}) * 9.0; gl_FragColor = vec4(mix(vec3(0.95, 0.36, 0.07), vec3(2.9, 1.9, 0.95), pow(k, 2.4) * exp(-up * up)) * (0.03 + uBright), 1.0); }`,
  });
  const glass = new THREE.Mesh(new THREE.CapsuleGeometry(radius, half * 1.1, 10, 28).translate(0, -HUNG, 0), flame);
  const halo = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uBright: { value: 1 } },
      vertexShader: `varying vec2 vAt; void main() { vAt = position.xy * 2.0; vec4 view = modelViewMatrix * vec4(0.0, ${(-HUNG).toFixed(3)}, 0.0, 1.0); view.xy += position.xy * min(1.5, 0.5 * -view.z); view.z += 0.1; gl_Position = projectionMatrix * view; }`,
      fragmentShader: 'varying vec2 vAt; uniform float uBright; void main() { float r = max(0.0, 1.0 - length(vAt)); gl_FragColor = vec4(vec3(1.0, 0.62, 0.26) * (r * r * r * 0.5) * uBright, 1.0); }',
    }),
  );
  halo.renderOrder = 21;
  group.add(frame, glass, halo);
  const turn = new THREE.Quaternion();
  const flameAt = new THREE.Vector3();
  return {
    group: both,
    /** The middle of the flame, after `update`. */
    flame: flameAt,
    /** `lit` 0 to 1. It swings from the tip as whoever holds it walks. */
    update({ hand, up, yaw }: Held, time: number, lit: number, stir: number) {
      crook.position.copy(hand);
      crook.quaternion.setFromUnitVectors(Y, up).multiply(turn.setFromAxisAngle(Y, yaw));
      crook.updateMatrix();
      group.position.set(...TIP).applyMatrix4(crook.matrix).y -= 0.012;
      group.rotation.set((0.03 + 0.13 * stir) * Math.sin(time * 5.1), yaw, (0.025 + 0.09 * stir) * Math.sin(time * 4.3 + 1));
      flameAt.set(0, -HUNG, 0).applyEuler(group.rotation).add(group.position);
      flame.uniforms.uBright.value = lit;
      (halo.material as THREE.ShaderMaterial).uniforms.uBright.value = lit;
      halo.visible = lit > 0.01;
    },
  };
}
