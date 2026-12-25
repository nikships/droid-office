import * as THREE from 'three';
import { DECK } from './ship';
import { B } from './when';

const DROPS = 1400;

/** What the engine tears off the sea and throws over the deck, past whoever stands there. */
export function makeSpray() {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, 0, 0, 1, 0, 0, -1, 1, 0, 1, 1, 0]), 3));
  geometry.setIndex([0, 1, 2, 2, 1, 3]);
  geometry.instanceCount = DROPS;
  const uniforms = { uTime: { value: 0 }, uFire: { value: 0 } };
  const mesh = new THREE.Mesh(
    geometry,
    new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
uniform float uTime, uFire;
varying float vAcross, vBright, vLong;
varying vec3 vHue;
float hash(float n) { return fract(sin((float(gl_InstanceID) + n * 1731.0) * 12.9898) * 43758.5453); }
void main() {
  // One in four comes over the side; the rest is water that was lying on the deck.
  float over = step(hash(1.0), 0.25), lasts = mix(0.55, 1.25, hash(2.0));
  float turns = (uTime - ${B.press.toFixed(3)}) / lasts + hash(3.0), n = floor(turns), age = fract(turns) * lasts;
  float born = uTime - age;
  float hard = smoothstep(${(B.press - 0.2).toFixed(3)}, ${(B.legs + 0.6).toFixed(3)}, born) * step(born, ${(B.down + 0.02).toFixed(3)});
  float a = (hash(4.0 + n) + 0.1 * n) * 6.2831853;
  vec3 out1 = vec3(sin(a), 0.0, cos(a));
  float speed = mix(20.0, 46.0, hash(5.0 + n)) * (0.5 + 0.5 * hard);
  vec3 v = out1 * speed + vec3(0.0, mix(1.0, 7.0, hash(6.0 + n) * hash(7.0 + n)) + over * 9.0, 0.0);
  vec3 from = out1 * mix(mix(3.0, 12.0, hash(8.0 + n)), 34.0, over) + vec3(0.0, mix(${DECK.height.toFixed(1)} + 0.1, 0.5, over), 0.0);
  float slow = (1.0 - exp(-1.3 * age)) / 1.3;
  vec3 p = from + v * slow - vec3(0.0, 4.9 * age * age, 0.0);
  vec3 way = v * exp(-1.3 * age) - vec3(0.0, 9.8 * age, 0.0);
  vec3 side = normalize(cross(way, cameraPosition - p));
  float away = distance(p, cameraPosition);
  float wide = max(0.012, away * 0.0011) * (0.7 + 0.8 * hash(9.0));
  p += way * 0.022 * (position.y - 0.5) + side * position.x * wide;
  vAcross = position.x; vLong = position.y;
  vBright = hard * smoothstep(0.0, 0.05, age) * smoothstep(lasts, lasts * 0.6, age) * smoothstep(0.7, 2.2, away) * step(0.0, p.y);
  vHue = mix(vec3(0.16, 0.21, 0.32), vec3(1.5, 0.72, 0.3), uFire * exp(-length(p.xz) * 0.022));
  gl_Position = vBright <= 0.0 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * viewMatrix * vec4(p, 1.0);
}`,
      fragmentShader: 'varying float vAcross, vBright, vLong; varying vec3 vHue; void main() { gl_FragColor = vec4(vHue * vBright * max(0.0, 1.0 - vAcross * vAcross) * sin(clamp(vLong, 0.0, 1.0) * 3.14159) * 0.8, 1.0); }',
    }),
  );
  mesh.frustumCulled = false;
  mesh.renderOrder = 6;
  return {
    mesh,
    update(time: number, burn: number) {
      uniforms.uTime.value = time;
      uniforms.uFire.value = burn;
      mesh.visible = time > B.press - 0.3 && time < B.down + 1.3;
    },
    dispose() {
      geometry.dispose();
      mesh.material.dispose();
    },
  };
}
