import * as THREE from 'three';
import { PALETTE } from '../act';
import { seeded } from '../stage/kit';

const COUNT = 90;
/** Metres from the middle of the field that they lie, and how high over the ground their eyes are. */
const NEAREST = 5;
const FURTHEST = 44;
const EYES = 0.92;

/**
 * Some of the thirty thousand, asleep in the wheat until the bang. All there is to see of them is two shut eyes. They
 * open for whoever comes near and for whatever shakes the ground, and shut again for somebody right on top of them.
 */
export function buildSleepers(land: (x: number, z: number) => number) {
  const random = seeded(411);
  const uniforms = {
    uTime: { value: 0 },
    uOwner: { value: new THREE.Vector3() },
    /** x, z, how far out it has got and how strong it is. */
    uShake: { value: new THREE.Vector4() },
    uAwake: { value: 0 },
  };
  const plane = new THREE.PlaneGeometry(0.56, 0.36);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.index = plane.index;
  geometry.setAttribute('position', plane.getAttribute('position'));
  const spots = new Float32Array(COUNT * 4);
  const tones = new Float32Array(COUNT * 3);
  const choice = [PALETTE.gold, PALETTE.sky, PALETTE.white].map((color) => new THREE.Color(color));
  for (let i = 0; i < COUNT; i++) {
    const a = random() * Math.PI * 2;
    const r = Math.sqrt(THREE.MathUtils.lerp(NEAREST ** 2, FURTHEST ** 2, random()));
    const [x, z] = [Math.cos(a) * r, Math.sin(a) * r];
    spots.set([x, land(x, z) + EYES, z, random()], i * 4);
    choice[Math.floor(random() * choice.length)].toArray(tones, i * 3);
  }
  geometry.setAttribute('aSpot', new THREE.InstancedBufferAttribute(spots, 4));
  geometry.setAttribute('aTone', new THREE.InstancedBufferAttribute(tones, 3));
  geometry.instanceCount = COUNT;
  const mesh = new THREE.Mesh(
    geometry,
    new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
uniform float uTime, uAwake; uniform vec3 uOwner; uniform vec4 uShake;
attribute vec4 aSpot; attribute vec3 aTone;
varying vec2 vAt; varying vec3 vTone; varying float vOpen;
void main() {
  float d = distance(aSpot.xyz, uOwner);
  float off = (distance(aSpot.xz, uShake.xy) - uShake.z) / 2.5;
  float shy = smoothstep(1.5, 2.6, d);
  float blink = smoothstep(0.0, 0.02, abs(fract(uTime * 0.31 + aSpot.w * 7.0) - 0.5));
  vOpen = max(smoothstep(11.0, 6.0, d), min(1.0, 1.4 * uShake.w * exp(-off * off))) * shy * blink;
  vec3 away = cameraPosition - aSpot.xyz;
  vec3 side = normalize(vec3(away.z, 0.0, -away.x) + vec3(1e-4, 0.0, 0.0));
  vec3 p = aSpot.xyz + side * position.x + vec3(0.0, position.y + 0.03 * sin(uTime * 1.3 + aSpot.w * 40.0) - 0.4 * (1.0 - shy), 0.0);
  vAt = position.xy;
  vTone = aTone * uAwake * (0.4 + 0.5 * vOpen);
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`,
      fragmentShader: /* glsl */ `
varying vec2 vAt; varying vec3 vTone; varying float vOpen;
void main() {
  vec2 q = abs(vec2(abs(vAt.x) - 0.12, vAt.y)) - vec2(mix(0.03, 0.004, vOpen), mix(0.0, 0.062, vOpen));
  float d = length(max(q, 0.0)) - mix(0.012, 0.026, vOpen);
  float soft = fwidth(d) + 0.002;
  gl_FragColor = vec4(vTone * (1.0 - smoothstep(-soft, soft, d) + 0.22 * exp(-26.0 * max(d, 0.0))) * smoothstep(0.28, 0.2, abs(vAt.x)) * smoothstep(0.18, 0.12, abs(vAt.y)), 1.0);
}`,
    }),
  );
  mesh.frustumCulled = false;
  mesh.renderOrder = 21;
  return {
    mesh,
    /** `awake` is how much there is to see of them at all. */
    update(time: number, owner: THREE.Vector3, shake: THREE.Vector4, awake: number) {
      uniforms.uTime.value = time;
      uniforms.uOwner.value.copy(owner);
      uniforms.uShake.value.copy(shake);
      uniforms.uAwake.value = awake;
    },
  };
}
