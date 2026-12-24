import * as THREE from 'three';
import { HANDFUL, type Throwable, type Thrown } from './viewer';

const FLIGHT = /* glsl */ `
#ifndef PI
#define PI 3.14159265
#endif
uniform float uTime, uSoft;
uniform vec4 uFrom[${HANDFUL}], uVelocity[${HANDFUL}], uHow[${HANDFUL}];
const vec4 GONE = vec4(2.0, 2.0, 2.0, 1.0);
vec3 flight(int i, float t) {
  vec3 p = uFrom[i].xyz + uVelocity[i].xyz * t - vec3(0.0, 0.5 * uHow[i].x * t * t, 0.0);
  p.y = max(p.y, uHow[i].y + 0.1);
  return p;
}
attribute float aSlot, aTurn;
attribute vec4 aDice;
`;

/**
 * Everything thrown, posed in the vertex shader. Slot `int(aSlot + 0.5)` leaves the hand at `uFrom[i].w` and bursts at
 * `uVelocity[i].w`; `uHow[i]` is gravity and the height of the floor. `aTurn` counts the instances of a slot from 0.
 */
export function buildThrowable(soft: boolean, random: () => number) {
  const group = new THREE.Group();
  const shapes = new Set<THREE.BufferGeometry>();
  const vectors = () => Array.from({ length: HANDFUL }, () => new THREE.Vector4(0, 0, 0, 1e9));
  const uniforms = { uTime: { value: 0 }, uSoft: { value: soft ? 1 : 0 }, uFrom: { value: vectors() }, uVelocity: { value: vectors() }, uHow: { value: vectors() } };
  /** Draw `each` copies of a shape for every slot. */
  function add(shape: THREE.BufferGeometry, each: number, vertexShader: string, fragmentShader: string, order: number, glow = false) {
    shapes.add(shape);
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.index = shape.index;
    for (const [name, attribute] of Object.entries(shape.attributes)) geometry.setAttribute(name, attribute);
    const count = HANDFUL * each;
    const numbers = (size: number, value: (i: number) => number) =>
      new THREE.InstancedBufferAttribute(
        Float32Array.from({ length: count * size }, (_, i) => value(i)),
        size,
      );
    geometry.setAttribute(
      'aSlot',
      numbers(1, (i) => Math.floor(i / each)),
    );
    geometry.setAttribute(
      'aTurn',
      numbers(1, (i) => i % each),
    );
    geometry.setAttribute('aDice', numbers(4, random));
    geometry.instanceCount = count;
    const material = new THREE.ShaderMaterial({
      uniforms,
      vertexShader: FLIGHT + vertexShader,
      fragmentShader,
      side: THREE.DoubleSide,
      ...(glow ? { transparent: true, depthWrite: false, forceSinglePass: true, blending: THREE.AdditiveBlending } : {}),
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    mesh.renderOrder = order;
    group.add(mesh);
  }
  const throwable: Throwable = {
    group,
    show(thrown: readonly Thrown[], time: number) {
      uniforms.uTime.value = time;
      for (let i = 0; i < HANDFUL; i++) {
        const one = thrown[i];
        const { x, y, z } = one?.from ?? { x: 0, y: 0, z: 0 };
        uniforms.uFrom.value[i].set(x, y, z, one?.at ?? 1e9);
        if (!one) continue;
        uniforms.uVelocity.value[i].set(one.velocity.x, one.velocity.y, one.velocity.z, one.burst);
        uniforms.uHow.value[i].set(one.gravity, one.floor, 0, 0);
      }
    },
    dispose() {
      for (const mesh of group.children as THREE.Mesh[]) {
        mesh.geometry.dispose();
        (mesh.material as THREE.Material).dispose();
      }
      for (const shape of shapes) shape.dispose();
      group.removeFromParent();
      group.clear();
    },
  };
  return { add, throwable };
}
