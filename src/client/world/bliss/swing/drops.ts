import * as THREE from 'three';
import type { Owner } from '../../concert/owner';
import { seeded } from '../../whitepill/stage/kit';
import { type Cue, ramp } from '../score';
import { type Arc, T, WATER } from './arc';
import { DUSK_GLSL } from './dusk';

/** How long after somebody's feet leave the water it stops following them. */
const SPRAYED = 1.15;
const PINGS = 3;
/** What flies off two hands that meet. */
const SLAPPED = { drops: 170, lasts: 1.3 } as const;
const { lerp } = THREE.MathUtils;
/** Somebody who went through the canal: where they were across it, and when. */
export type Skim = { x: number; from: number; until: number; z: number; speed: number };

/**
 * The canal, once feet have been through it. Most of it is thrown up and falls back. The rest comes along, and in the
 * quiet at the top it hangs all round the owner in drops that can be touched.
 */
export function buildDrops(sky: { tDusk: THREE.IUniform }, arc: Arc, soft: boolean) {
  const random = seeded(11);
  const spray = soft ? 0 : 1500;
  const hanging = soft ? 260 : 620;
  const count = spray + hanging;
  const ball = new THREE.IcosahedronGeometry(1, 2);
  const place = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4);
  place.setUsage(THREE.DynamicDrawUsage);
  ball.setAttribute('aPlace', place);
  const pings = Array.from({ length: PINGS }, () => new THREE.Vector4(0, 0, 0, -1));
  const uniforms = { ...sky, uTime: { value: 0 } };
  const mesh = new THREE.InstancedMesh(
    ball,
    new THREE.ShaderMaterial({
      uniforms,
      vertexShader: /* glsl */ `
attribute vec4 aPlace;
uniform float uTime;
varying vec3 vN, vAt;
void main() {
  float seed = float(gl_InstanceID) * 0.618;
  // They wobble, as water does with nothing pulling on it.
  float wob = 0.16 * sin(uTime * 6.0 + seed * 9.0);
  vec3 p = position * vec3(1.0 + wob, 1.0 - wob, 1.0 + wob * sin(seed * 31.0));
  float far = distance(aPlace.xyz, cameraPosition);
  // Never on the end of anybody's nose.
  float size = max(aPlace.w, step(0.0001, aPlace.w) * far * 0.0009) * smoothstep(0.35, 0.8, far - aPlace.w);
  vN = normalize(position);
  vAt = aPlace.xyz + p * size;
  gl_Position = aPlace.w <= 0.0 ? vec4(0.0, 0.0, 2.0, 1.0) : projectionMatrix * viewMatrix * vec4(vAt, 1.0);
}`,
      fragmentShader: /* glsl */ `
varying vec3 vN, vAt;
${DUSK_GLSL}
void main() {
  vec3 n = normalize(vN), eye = normalize(vAt - cameraPosition);
  float f = max(0.0, -dot(n, eye));
  // A drop is a lens: the sky is at the bottom of it and the lit city at the top.
  vec3 in1 = refract(eye, n, 0.75);
  in1 = reflect(in1, -n) * 0.25 + in1;
  vec3 c = in1.y < 0.0 ? duskAt(normalize(vec3(in1.x, -in1.y * 1.3 + 0.05, in1.z))) * 1.1 : mix(vec3(1.0, 0.56, 0.25) * 0.75, vec3(0.05, 0.07, 0.2), smoothstep(0.0, 0.55, in1.y));
  vec3 back = reflect(eye, n);
  c = mix(c, duskAt(normalize(vec3(back.x, abs(back.y) + 0.02, back.z))) * 1.3, 0.06 + 0.94 * pow(1.0 - f, 4.0));
  c += vec3(1.0, 0.8, 0.55) * 7.0 * smoothstep(0.985, 0.998, dot(back, normalize(vec3(-0.6, 0.22, -0.77))));
  c += vec3(0.8, 0.88, 1.0) * 1.6 * smoothstep(0.98, 0.995, dot(back, normalize(vec3(0.35, 0.82, 0.45))));
  gl_FragColor = vec4(c, 1.0);
}`,
    }),
    count,
  );
  mesh.frustumCulled = false;

  const dice = new Float32Array(count * 6).map(random);
  const at = new THREE.Vector3();
  const top = new THREE.Vector3();
  const off = new THREE.Vector3();
  const hit = new THREE.Vector3();
  return {
    mesh,
    /** The first of `skims` is the owner's, whose drops go up with them, `lifted` metres higher than everybody else. */
    update(cue: Cue, owner: Owner, skims: readonly Skim[], lifted: number, slap?: { at: THREE.Vector3; time: number }) {
      const { time } = cue;
      mesh.visible = time > T.water - 0.2 && skims.length > 0;
      if (!mesh.visible) return;
      uniforms.uTime.value = time;
      const fell = Math.max(0, time - T.falls);
      const touched = owner.deeds.all('ping').slice(-PINGS);
      pings.forEach((ping, i) => (touched[i] ? ping.set(touched[i].at.x, touched[i].at.y, touched[i].at.z, time - touched[i].time) : ping.setW(-1)));
      const since = slap ? time - slap.time : -1;
      if (slap) hit.copy(slap.at).add(arc.at(time, at)).sub(arc.at(slap.time, top));
      for (let i = 0; i < count; i++) {
        const d = i * 6;
        if (i < SLAPPED.drops && i < spray && since >= 0 && since < SLAPPED.lasts) {
          // Out in every direction from where they met, and along with everybody.
          off.set(dice[d] - 0.5, dice[d + 1] - 0.4, dice[d + 2] - 0.5).normalize();
          const gone = (1 + 8 * dice[d + 3]) * (1 - Math.exp(-since * 2.6)) * 0.62;
          place.setXYZW(i, hit.x + off.x * gone, hit.y + off.y * gone - 1.6 * since * since, hit.z + off.z * gone, (0.018 + 0.06 * dice[d + 5] ** 2) * ramp(since, 0, 0.04) * (1 - ramp(since, SLAPPED.lasts - 0.5, SLAPPED.lasts)));
          continue;
        }
        const skim = skims[i % skims.length];
        const own = i < skims.length * 3 || i >= spray ? skims[0] : skim;
        const born = lerp(own.from, own.until, dice[d]);
        const age = time - born;
        if (age < 0) {
          place.setW(i, 0);
          continue;
        }
        if (i < spray) {
          if (age > SPRAYED) {
            place.setW(i, 0);
            continue;
          }
          const out = dice[d + 1] < 0.5 ? -1 : 1;
          const throws = dice[d + 2] ** 1.5;
          place.setXYZW(
            i,
            own.x + out * (0.15 + (1.4 + 5.5 * throws) * age),
            Math.max(WATER - 0.3, WATER + (3.2 + 8.5 * dice[d + 3] * (1 - 0.5 * throws)) * age - 9 * age * age),
            own.z - (born - own.from) * own.speed - own.speed * (0.2 + 0.78 * dice[d + 4]) * (1 - Math.exp(-age * 1.5)) * 0.66,
            (0.024 + 0.085 * dice[d + 5] ** 3) * ramp(age, 0, 0.06) * (1 - ramp(age, SPRAYED - 0.3, SPRAYED)),
          );
          continue;
        }
        // Drawn up in their wake, spreading as it slows.
        arc.at(time - 0.05 - 0.22 * dice[d + 1] * (1 - ramp(time, T.silence, T.silence + 0.9)), at);
        const wide = ramp(time, T.water + 0.2, T.silence + 0.8);
        const spread = 0.05 + wide;
        off.set((dice[d + 2] - 0.5) * 2, (dice[d + 3] - 0.5) * 2, (dice[d + 4] - 0.5) * 2);
        const length = off.length();
        // Thickest close by.
        off.multiplyScalar((length > 0.01 ? Math.max(length, 0.16) / length : 1) * spread * (0.3 + 0.5 * length));
        at.x += own.x + off.x * 15;
        at.y += lifted + 1.4 + off.y * 11 + 0.3 * Math.sin(time * 0.8 + dice[d] * 40) - 21.5 * fell * fell;
        at.z += off.z * 17;
        for (const { x, y, z, w } of pings) {
          if (w < 0) continue;
          top.set(at.x - x, at.y - y, at.z - z);
          const near = top.length();
          const late = Math.max(0, w - near / 16);
          at.addScaledVector(top, ((2.6 * Math.exp(-near / 4)) / Math.max(near, 0.4)) * (1 - Math.exp(-late * 3)));
        }
        // Whoever drifts into them pushes them aside.
        top.set(at.x - owner.at.x, at.y - owner.at.y - 0.95, at.z - owner.at.z);
        const near = top.length();
        if (near < 1.6) at.addScaledVector(top, (0.75 * (1 - near / 1.6)) / Math.max(near, 0.2));
        place.setXYZW(i, at.x, at.y, at.z, (0.03 + 0.2 * dice[d + 5] ** 4) * ramp(age, 0, 0.4) * (0.45 + 0.55 * wide));
      }
      place.needsUpdate = true;
    },
    dispose: () => mesh.dispose(),
  };
}
