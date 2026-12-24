import * as THREE from 'three';
import type { Cue } from '../score';
import { seeded } from './kit';
import { sock, wool } from './laundry';

export type Flock = { mesh: THREE.InstancedMesh; update(cue: Cue, along: number, spread: number): void };

/** Pairs of socks that learned to fly: each pair is a bird and the socks are its wings. */
export function flock(colors: readonly string[], birds: number, size: number): Flock {
  const { cloth, uniforms } = wool();
  uniforms.uFold.value = 0;
  // Lay the sock out as a wing: cuff at the body, toe trailing.
  // The wool shader draws heel, toe and stripes from sock coordinates, so turn the instance, not the geometry.
  const wing = new THREE.Matrix4().makeRotationX(-Math.PI / 2).multiply(new THREE.Matrix4().makeRotationZ(Math.PI / 2));
  const count = birds * 2;
  const mesh = new THREE.InstancedMesh(sock(), cloth, count);
  mesh.frustumCulled = false;
  mesh.geometry.setAttribute('aOrder', new THREE.InstancedBufferAttribute(new Float32Array(count), 1));
  const random = seeded(31);
  const seats = Array.from({ length: birds }, (_, i) => ({ a: (i / birds) * Math.PI * 14 + random(), r: 0.5 + 0.7 * random(), z: random() - 0.5, beat: random(), s: 0.7 + 0.6 * random() }));
  const c = new THREE.Color();
  for (let i = 0; i < count; i++) mesh.setColorAt(i, c.set(colors[Math.floor(i / 2) % colors.length]));
  const m = new THREE.Matrix4();
  const body = new THREE.Object3D();
  const joint = new THREE.Object3D();
  body.add(joint);
  return {
    mesh,
    update(cue, along, spread) {
      for (let i = 0; i < birds; i++) {
        const seat = seats[i];
        const a = seat.a + cue.beat * 0.05;
        body.position.set(Math.cos(a) * seat.r * spread, Math.sin(a) * seat.r * spread, along + seat.z * spread * 3.2 + Math.sin(cue.beat * 0.4 + seat.a) * 3);
        body.rotation.set(0.12 * Math.sin(cue.beat * 0.5 + seat.a), 0.2 * Math.sin(seat.a * 3), 0.35 * Math.sin(a));
        body.updateMatrix();
        const flap = 0.18 + 0.62 * Math.sin((cue.beat + seat.beat * 0.35) * Math.PI * (cue.soft ? 0.5 : 2));
        for (const side of [0, 1]) {
          joint.rotation.set(0, 0, side ? flap : -flap);
          joint.scale.set((side ? 1 : -1) * size * seat.s, size * seat.s, size * seat.s);
          joint.updateMatrix();
          m.multiplyMatrices(body.matrix, joint.matrix).multiply(wing);
          mesh.setMatrixAt(i * 2 + side, m);
        }
      }
      mesh.instanceMatrix.needsUpdate = true;
    },
  };
}
