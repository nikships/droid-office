import * as THREE from 'three';
import { droidLods } from '../../concert/crowd/droid';
import { SEA } from './cascade';
import { droidMaterial, wardrobe } from './droid';
import { instanced, linear, material, solid, type Atmosphere } from './gloss';
import type { Way } from './way';

/** Where each stands beside the full ride, its size against a droid's, and the beat it comes up on. */
const STAND: readonly (readonly [x: number, z: number, size: number, up: number])[] = [
  [-50, -400, 58, 11.5],
  [50, -400, 58, 12],
  [-80, -474, 66, 14],
  [82, -466, 66, 14.5],
  [-118, -548, 74, 16],
  [122, -556, 74, 16.5],
  [-150, -640, 84, 19],
  [152, -648, 84, 19.5],
  [-84, -760, 92, 23],
  [84, -760, 92, 23.5],
];
/** How much of one is under the water, against its size. */
const WADES = 0.2;

/** The dealers: droids as tall as towers, up to the waist in the sea, dancing either side of the way with their eyes on the owner. */
export function giants(air: Atmosphere, workers: readonly { color: string }[], way: Way) {
  const colors = wardrobe(workers);
  const uniforms = { uBeat: { value: 0 }, uKick: { value: 0 } };
  const rows = {
    aStand: [new Float32Array(STAND.flatMap(([x, z, size, up]) => [x, z * way.scale, size, up])), 4] as const,
    aSkin: [new Float32Array(STAND.flatMap((_, i) => [...linear(colors[(i * 3 + 1) % colors.length]), (i * 0.618) % 1])), 4] as const,
  };
  const HEAD = /* glsl */ `attribute vec4 aStand, aSkin; uniform float uBeat;
float risen() {
  float x = max(uBeat - aStand.w, 0.0);
  return 1.0 - exp(-2.6 * x) * cos(3.4 * x);
}`;
  const group = new THREE.Group();
  group.add(
    solid(
      instanced(droidLods()[0], STAND.length, rows),
      droidMaterial(
        air,
        uniforms,
        HEAD,
        /* glsl */ `vec3 p = position, n = normal;
  dance(p, n, aJoint.x, uBeat + floor(aSkin.w * 2.0), aSkin.w, 0.0);
  vec2 to = cameraPosition.xz - aStand.xy;
  mat3 facing = ry(atan(to.x, to.y));
  vN = facing * n;
  vP = facing * p * aStand.z + vec3(aStand.x, ${SEA.toFixed(1)} - aStand.z * (${WADES} + 1.5 * (1.0 - risen())), aStand.y);
  shell(aSkin.rgb);
  gl_Position = uBeat < aStand.w ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * viewMatrix * vec4(vP, 1.0);`,
        0.16,
      ),
    ),
    // The water they stand in jumps when they do.
    solid(
      instanced(new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2), STAND.length, rows),
      material(
        air,
        uniforms,
        /* glsl */ `${HEAD}
varying vec2 vAt; varying vec4 vSkin;
void main() {
  vAt = position.xz;
  vSkin = vec4(aSkin.rgb, clamp(uBeat - aStand.w, 0.0, 1.0));
  gl_Position = uBeat < aStand.w ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * viewMatrix * vec4(position * aStand.z * 1.5 + vec3(aStand.x, ${(SEA + 0.2).toFixed(1)}, aStand.y), 1.0);
}`,
        /* glsl */ `varying vec2 vAt; varying vec4 vSkin; uniform float uBeat;
void main() {
  float r = length(vAt), sum = 0.0;
  for (int i = 0; i < 3; i++) {
    float age = fract(uBeat) + float(i);
    float at = 0.2 + 0.26 * age;
    sum += smoothstep(0.03, 0.0, abs(r - at)) * exp(-0.9 * age) * smoothstep(1.0, 0.7, r);
  }
  gl_FragColor = vec4((vSkin.rgb * 0.5 + vec3(0.5, 0.75, 0.9)) * sum * vSkin.a, 1.0);
}`,
        { transparent: true, blending: THREE.AdditiveBlending, depthWrite: false },
      ),
    ),
  );
  return {
    group,
    update(beat: number, kick: number) {
      uniforms.uBeat.value = beat;
      uniforms.uKick.value = kick;
      group.visible = beat > STAND[0][3];
    },
  };
}
