import * as THREE from 'three';
import { heightAt } from '../hill/shape';
import { JOLT, type Matter } from './land';

export type Line = {
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  update(done: number, bright: number): void;
  /** Lays it along the skyline this camera sees, and says how high that is in the middle of the frame, 0 to 1. */
  trace(camera: THREE.PerspectiveCamera): number;
};

const STEPS = 140;

/** The sunrise along the brow of the hill, filling from left to right as the world loads. */
export function buildLine(m: Matter): Line {
  const place = new THREE.Float32BufferAttribute(new Float32Array((STEPS + 1) * 6), 3).setUsage(THREE.DynamicDrawUsage);
  const side: number[] = [];
  const index: number[] = [];
  for (let i = 0; i <= STEPS; i++) {
    side.push(-1, 1);
    if (i) index.push(i * 2 - 2, i * 2, i * 2 - 1, i * 2 - 1, i * 2, i * 2 + 1);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', place);
  geometry.setAttribute('aSide', new THREE.Float32BufferAttribute(side, 1));
  geometry.setIndex(index);
  const ray = new THREE.Vector3();
  const mesh = new THREE.Mesh(
    geometry,
    new THREE.ShaderMaterial({
      uniforms: { ...m, uDone: { value: 0 }, uBright: { value: 1 } },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
attribute float aSide; varying float vSide, vAcross;
${JOLT}
void main() {
  vec3 p = position; p.y += 0.2 + max(0.0, joltAt(p.xz));
  vec4 at = projectionMatrix * viewMatrix * vec4(p, 1.0);
  vAcross = at.x / at.w * 0.5 + 0.5; vSide = aSide;
  at.y += aSide * 0.045 * at.w;
  gl_Position = at;
}`,
      fragmentShader: /* glsl */ `
varying float vSide, vAcross; uniform float uDone, uBright;
void main() {
  float a = abs(vSide);
  float full = smoothstep(0.004, -0.002, vAcross - uDone);
  float head = exp(-pow((vAcross - uDone) * 42.0, 2.0));
  float core = exp(-a * a * 900.0), halo = exp(-a * a * 16.0);
  vec3 c = full * (vec3(1.0, 0.94, 0.76) * core * 5.0 + vec3(1.0, 0.74, 0.4) * halo * 0.34);
  c += head * (vec3(1.0, 0.95, 0.85) * core * 7.0 + vec3(1.0, 0.8, 0.5) * halo * 0.9) + vec3(0.7, 0.85, 1.0) * core * 0.1 * (1.0 - full);
  gl_FragColor = vec4(c * uBright * smoothstep(1.0, 0.7, a), 1.0);
}`,
    }),
  );
  mesh.frustumCulled = false;
  mesh.renderOrder = 5;
  return {
    mesh,
    update(done, bright) {
      mesh.material.uniforms.uDone.value = done;
      mesh.material.uniforms.uBright.value = bright;
      mesh.visible = bright > 0;
    },
    trace(camera) {
      const from = camera.position;
      for (let i = 0; i <= STEPS; i++) {
        ray
          .set((i / STEPS) * 2.1 - 1.05, 0, 0.5)
          .unproject(camera)
          .sub(from)
          .setY(0)
          .normalize();
        let [far, steep] = [0, -1e9];
        for (let d = 7; d < 1500; d *= d < 150 ? 1.08 : 1.25) {
          const rise = (heightAt(from.x + ray.x * d, from.z + ray.z * d) - from.y) / d;
          if (rise > steep) [far, steep] = [d, rise];
        }
        for (const k of [0, 1]) place.setXYZ(i * 2 + k, from.x + ray.x * far, from.y + steep * far + far * 0.002, from.z + ray.z * far);
      }
      place.needsUpdate = true;
      return ray.fromBufferAttribute(place, STEPS).project(camera).y * 0.5 + 0.5;
    },
  };
}
