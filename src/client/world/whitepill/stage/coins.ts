import * as THREE from 'three';
import { painted, patch, seeded } from './kit';

export type Coins = {
  mesh: THREE.InstancedMesh;
  /** Coins that left the ground since `since`, `amount` 0 to 1 of them. */
  update(time: number, since: number, until: number, amount?: number): void;
};

/**
 * Income that goes up: gold leaves the wheat in a widening helix round the origin and keeps climbing.
 * The whole flight is a function of time in the vertex shader.
 */
export function coins(count: number, shape: { inner: number; outer: number; rise: number; size: number }, seed = 7): Coins {
  const uniforms = { uTime: { value: 0 }, uSince: { value: 0 }, uUntil: { value: 1e6 }, uAmount: { value: 1 }, uShape: { value: new THREE.Vector4(shape.inner, shape.outer, shape.rise, shape.size) } };
  const face = painted(
    256,
    256,
    (c) => {
      c.fillStyle = '#fff';
      c.fillRect(0, 0, 256, 256);
      c.strokeStyle = '#9b6a1d';
      c.lineWidth = 9;
      c.beginPath();
      c.arc(128, 128, 106, 0, Math.PI * 2);
      c.stroke();
      c.lineWidth = 11;
      c.translate(128, 128);
      c.rotate(-Math.PI / 4);
      c.beginPath();
      c.roundRect(-62, -27, 124, 54, 27);
      c.moveTo(0, -27);
      c.lineTo(0, 27);
      c.stroke();
    },
    true,
  );
  const gold = patch(new THREE.MeshStandardMaterial({ color: '#ffc24a', metalness: 1, roughness: 0.24, map: face, envMapIntensity: 1.3, emissive: '#c4761a', emissiveIntensity: 0.4 }), 'coin', uniforms, {
    head: /* glsl */ `
      uniform float uTime, uSince, uUntil, uAmount; uniform vec4 uShape; attribute vec4 aSeed;
      vec3 about(vec3 v, vec3 k, float a) { return v * cos(a) + cross(k, v) * sin(a) + k * dot(k, v) * (1.0 - cos(a)); }`,
    vertex: {
      beginnormal_vertex: /* glsl */ `
        vec3 axis = normalize(vec3(sin(aSeed.x * 40.0), 0.35, cos(aSeed.y * 40.0)));
        float tumble = uTime * (2.0 + 4.0 * aSeed.z) + aSeed.w * 6.3;
        objectNormal = about(objectNormal, axis, tumble);`,
      begin_vertex: /* glsl */ `
        float life = 3.2 + 2.6 * aSeed.z;
        // Each coin relaunches once per life, but never before its first launch or after the tap closes.
        float cycle = floor((uTime - uSince - aSeed.w * life) / life);
        float launch = uSince + aSeed.w * life + max(cycle, 0.0) * life;
        float age = uTime - launch;
        float on = step(0.0, age) * step(age, life) * step(launch, uUntil) * step(aSeed.x, uAmount);
        float k = age / life;
        float a = aSeed.y * 6.2832 + k * (1.4 + aSeed.z);
        float r = mix(uShape.x, uShape.y, sqrt(aSeed.x)) * (1.0 + 0.35 * k);
        transformed = about(transformed * uShape.w, axis, tumble) * on * smoothstep(0.0, 0.05, k) * smoothstep(1.0, 0.8, k);
        transformed += vec3(cos(a) * r, uShape.z * (1.0 - pow(1.0 - k, 1.7)), sin(a) * r);`,
    },
  });
  const geometry = new THREE.CylinderGeometry(1, 1, 0.16, 28);
  const random = seeded(seed);
  const seeds = new Float32Array(count * 4).map(() => random());
  geometry.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 4));
  const mesh = new THREE.InstancedMesh(geometry, gold, count);
  const identity = new THREE.Matrix4();
  for (let i = 0; i < count; i++) mesh.setMatrixAt(i, identity);
  mesh.frustumCulled = false;
  return {
    mesh,
    update(time, since, until, amount = 1) {
      mesh.visible = time > since && time < until + 6;
      uniforms.uTime.value = time;
      uniforms.uSince.value = since;
      uniforms.uUntil.value = until;
      uniforms.uAmount.value = amount;
    },
  };
}
