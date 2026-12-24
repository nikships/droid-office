import * as THREE from 'three';
import { GRAIN } from './grain';
import type { Night } from './night';

const PUFFS = 620;
const { lerp, smoothstep, clamp } = THREE.MathUtils;

/** The outline of a heart about 2 across, its point at the bottom, `t` once round from the point. */
export function heart(t: number, target = new THREE.Vector2()) {
  const a = (t - 0.5) * Math.PI * 2;
  return target.set((16 * Math.sin(a) ** 3) / 16, (13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a) + 2.5) / 16);
}

export type Plume = {
  /** Seconds since the engine lit; negative before. */
  age: number;
  /** 0 a plain column, 1 a heart. */
  heart: number;
  /** Seconds since the heart let go. */
  loose: number;
  /** Where the rocket is, for the light in the smoke. This and the camera are in the metres of whatever the smoke hangs in. */
  jet: THREE.Vector3;
  power: number;
  camera: THREE.Vector3;
  time: number;
};

/**
 * Smoke as a few hundred lit puffs. Each has a place in the column it was left in, a place in the heart and a
 * way to drift off, and the frame is a blend of the three.
 */
export function buildSmoke(night: Night, at: { pad: THREE.Vector3; heart: THREE.Vector3; size: number; facing: THREE.Vector3 }) {
  let seed = 5;
  const random = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  const side = new THREE.Vector3(0, 1, 0).cross(at.facing).normalize();
  const p2 = new THREE.Vector2();
  const puffs = Array.from({ length: PUFFS }, (_, i) => {
    const ground = i < 150;
    const t = random();
    const angle = random() * Math.PI * 2;
    const r = Math.sqrt(random());
    // Most of the heart is its rim; the rest fills it thinly so it reads as one body.
    const rim = i % 5 !== 0;
    heart(rim ? (i * 0.61803) % 1 : random(), p2);
    const fill = rim ? 1 + (random() - 0.5) * 0.16 : Math.sqrt(random()) * 0.86;
    const valentine = at.heart
      .clone()
      .addScaledVector(side, p2.x * fill * at.size)
      .addScaledVector(new THREE.Vector3(0, 1, 0), p2.y * fill * at.size)
      .addScaledVector(at.facing, (random() - 0.5) * at.size * (rim ? 0.26 : 0.16));
    return { ground, t, angle, r, rim, valentine, drift: new THREE.Vector3(random() - 0.5, random() * 0.7, random() - 0.5), size: 0.75 + 0.6 * random(), spin: random() * 6.28, seed: random() };
  });
  const quad = new THREE.PlaneGeometry(2, 2);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.index = quad.index;
  geometry.setAttribute('position', quad.getAttribute('position'));
  const place = new THREE.InstancedBufferAttribute(new Float32Array(PUFFS * 4), 4);
  const look = new THREE.InstancedBufferAttribute(new Float32Array(PUFFS * 4), 4);
  geometry.setAttribute('place', place);
  geometry.setAttribute('look', look);
  const uniforms = {
    uJet: { value: new THREE.Vector4() },
    uGrain: night.uniforms.uGrain,
    uRose: { value: 0 },
    uTime: { value: 0 },
    uSky: { value: new THREE.Color('#7f9df0') },
  };
  const mesh = new THREE.Mesh(
    geometry,
    new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
      attribute vec4 place, look;
      varying vec2 vP; varying vec3 vC, vRight, vUp; varying vec4 vL; varying float vR;
      void main() {
        vRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
        vUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
        vP = position.xy; vC = (modelMatrix * vec4(place.xyz, 1.0)).xyz; vL = look; vR = place.w;
        gl_Position = projectionMatrix * viewMatrix * vec4(vC + (vRight * position.x + vUp * position.y) * place.w, 1.0);
      }`,
      fragmentShader: /* glsl */ `
      varying vec2 vP; varying vec3 vC, vRight, vUp; varying vec4 vL; varying float vR;
      uniform vec4 uJet; uniform float uRose, uTime; uniform vec3 uSky;
      ${GRAIN}
      void main() {
        float c0 = cos(vL.y), s0 = sin(vL.y);
        vec2 q = mat2(c0, -s0, s0, c0) * vP;
        float billow = nFbm(q * 2.3 + vL.z * 40.0 + vec2(0.0, uTime * 0.12));
        float r = length(vP) + (billow - 0.5) * 0.72;
        float body = smoothstep(0.92, 0.42, r);
        float alpha = body * vL.x;
        if (alpha < 0.004) discard;
        vec2 bump = vP * 0.95 + (vec2(nFbm(q * 3.1 + 9.0), nFbm(q * 3.1 + 23.0)) - 0.5) * 1.5;
        vec3 back = normalize(cross(vRight, vUp));
        vec3 n = normalize(vRight * bump.x + vUp * bump.y + back * sqrt(max(0.05, 1.0 - dot(bump, bump))));
        vec3 at = vC + (vRight * vP.x + vUp * vP.y) * vR;
        vec3 to = uJet.xyz - at;
        float d = length(to);
        float wrap = clamp((dot(n, to / d) + 0.45) / 1.45, 0.0, 1.0);
        vec3 c = uSky * (0.16 + 0.34 * clamp(n.y * 0.5 + 0.5, 0.0, 1.0));
        c += vec3(1.0, 0.80, 0.62) * uJet.w * wrap * 90.0 / (14.0 + d * d);
        // The heart is lit from within, by nothing at all.
        c += mix(vec3(0.62, 0.10, 0.24), vec3(1.0, 0.56, 0.60), clamp(n.y * 0.55 + n.x * 0.25 + 0.5, 0.0, 1.0)) * uRose * vL.w * (0.35 + 0.85 * billow);
        gl_FragColor = vec4(c, alpha);
      }`,
    }),
  );
  mesh.frustumCulled = false;
  mesh.renderOrder = 5;
  const order = new Uint16Array(PUFFS);
  const far = new Float32Array(PUFFS);
  const spots = puffs.map(() => new THREE.Vector4());
  const looks = puffs.map(() => new THREE.Vector4());
  const p = new THREE.Vector3();
  return {
    mesh,
    update({ age, heart: k, loose, jet, power, camera, time }: Plume) {
      mesh.visible = age > 0;
      if (age <= 0) return;
      mesh.updateWorldMatrix(true, false);
      uniforms.uJet.value.set(...p.copy(jet).applyMatrix4(mesh.matrixWorld).toArray(), power);
      uniforms.uRose.value = k;
      uniforms.uTime.value = time;
      const top = jet.y - at.pad.y;
      for (let i = 0; i < PUFFS; i++) {
        const puff = puffs[i];
        const spread = 1 - Math.exp(-age * (puff.ground ? 2.6 : 1.4));
        let size: number;
        let alpha: number;
        let blush = 0;
        if (puff.ground) {
          // Smoke that hit the roof and ran along it.
          const reach = 0.9 + (0.9 + 3.6 * puff.r) * spread;
          p.set(Math.cos(puff.angle) * reach, 0.18 + 0.75 * puff.seed * spread * (1.1 - 0.6 * puff.r), Math.sin(puff.angle) * reach).add(at.pad);
          size = (0.35 + 0.65 * spread) * puff.size;
          alpha = smoothstep(age, 0, 0.12) * 0.5 * (1 - smoothstep(age, 0.25, 0.8));
        } else {
          const up = puff.t * Math.max(2, top);
          const old = clamp((top - up) / 30, 0, 1);
          const wide = 0.3 + 1.6 * old;
          p.set(Math.cos(puff.angle) * puff.r * wide, up, Math.sin(puff.angle) * puff.r * wide).add(at.pad);
          // The column bends off toward the place the heart will hang.
          const bend = smoothstep(up, 6, 34);
          p.x += (at.heart.x - at.pad.x) * bend;
          p.z += (at.heart.z - at.pad.z) * bend;
          size = (0.7 + 1.5 * old) * puff.size;
          alpha = smoothstep(age, 0, 0.1) * 0.75;
          if (k > 0 || loose > 0) {
            const gather = loose > 0 ? 1 : clamp(k * 1.25 - 0.25 * puff.seed, 0, 1);
            p.lerp(puff.valentine, gather);
            size = lerp(size, at.size * (puff.rim ? 0.2 : 0.3) * puff.size, gather);
            alpha = lerp(alpha, puff.rim ? 0.95 : 0.5, gather);
            blush = gather;
          }
          if (loose > 0) {
            const gone = 1 - Math.exp(-loose * 3.4);
            p.addScaledVector(puff.drift, gone * at.size * 2);
            p.x += gone * at.size * 0.4;
            size *= 1 + 0.8 * gone;
            alpha *= 1 - 0.7 * gone;
            blush = Math.exp(-loose * 9);
          }
        }
        spots[i].set(p.x, p.y, p.z, size);
        looks[i].set(alpha, puff.spin + time * 0.1, puff.seed, blush);
        far[i] = p.distanceToSquared(camera);
        order[i] = i;
      }
      order.sort((a, b) => far[b] - far[a]);
      for (let i = 0; i < PUFFS; i++) {
        spots[order[i]].toArray(place.array, i * 4);
        looks[order[i]].toArray(look.array, i * 4);
      }
      place.needsUpdate = look.needsUpdate = true;
    },
  };
}
