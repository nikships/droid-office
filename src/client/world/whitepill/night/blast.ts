import * as THREE from 'three';
import { seeded } from '../stage/kit';
import { FLIGHT, T, topOf } from './shot';

const BITS = 1500;
const EMBERS = 2600;
const STREAKS = 220;
/** Metres each way round the shot that the air streaks past. */
const TUNNEL = 26;

/** What the ground throws up with them: straw, ears and clods that hang in the air at the top with nothing to hold them, and rain back down. */
export function buildBlast(soft: boolean) {
  const group = new THREE.Group();
  const random = seeded(177);
  const uniforms = {
    uTime: { value: 0 },
    /** Where they stood, and how high they are over it. */
    uFoot: { value: new THREE.Vector4() },
    uSpeed: { value: 0 },
    uLamp: { value: new THREE.Color() },
    uPixels: { value: 1 },
  };
  const copies = (shape: THREE.BufferGeometry, count: number) => {
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.index = shape.index;
    for (const [name, attribute] of Object.entries(shape.attributes)) geometry.setAttribute(name, attribute);
    geometry.setAttribute('aDice', new THREE.InstancedBufferAttribute(Float32Array.from({ length: count * 4 }, random), 4));
    geometry.instanceCount = count;
    return geometry;
  };
  const bits = new THREE.Mesh(
    copies(new THREE.OctahedronGeometry(0.5, 0), soft ? BITS / 3 : BITS),
    new THREE.ShaderMaterial({
      uniforms,
      vertexShader: /* glsl */ `
uniform float uTime; uniform vec4 uFoot; uniform vec3 uLamp;
attribute vec4 aDice;
varying vec3 vTone, vFace;
void main() {
  float t = uTime - ${T.kick.toFixed(3)};
  // Each gets some of the way up, most of them about as far as the owner.
  float share = mix(0.42, 1.07, pow(aDice.x, 0.55));
  float a = aDice.y * 6.2832;
  float r = (1.2 + 26.0 * aDice.z * aDice.z) * (1.0 - exp(-1.5 * t));
  float late = max(0.0, uTime - ${T.drop.toFixed(3)} - 0.25 * aDice.w);
  vec3 p = uFoot.xyz + vec3(cos(a) * r, uFoot.w * share, sin(a) * r);
  p.y -= mix(5.0, 17.0, aDice.w) * late * late / (1.0 + 0.6 * late);
  p += 0.35 * vec3(sin(uTime * 0.8 + a * 3.0), sin(uTime * 0.6 + a * 5.0), cos(uTime * 0.7 + a));
  float spin = a * 4.0 + (uTime - ${T.kick.toFixed(3)}) * (1.0 + 5.0 * exp(-1.2 * t)) * (aDice.w - 0.5) * 4.0;
  float c = cos(spin), s = sin(spin), c2 = cos(a * 7.0 + spin * 0.6), s2 = sin(a * 7.0 + spin * 0.6);
  mat3 turn = mat3(c, s, 0.0, -s, c, 0.0, 0.0, 0.0, 1.0) * mat3(1.0, 0.0, 0.0, 0.0, c2, s2, 0.0, -s2, c2);
  bool straw = aDice.w > 0.3;
  vec3 shape = straw ? vec3(0.012, 0.34 + 0.3 * aDice.z, 0.012) : vec3(0.07, 0.055, 0.06) * (0.5 + aDice.z);
  float far = distance(p, cameraPosition);
  shape *= max(1.0, far * (straw ? 0.045 : 0.02));
  vFace = turn * normal;
  vTone = straw ? mix(vec3(0.95, 0.62, 0.22), vec3(1.0, 0.86, 0.5), aDice.y) : vec3(0.32, 0.19, 0.1);
  // Nothing that hangs there may be in their face.
  shape *= smoothstep(1.4, 3.2, far) * step(0.0, t) * smoothstep(0.0, 0.12, t);
  gl_Position = projectionMatrix * viewMatrix * vec4(p + turn * (position * shape), 1.0);
}`,
      fragmentShader: /* glsl */ `
varying vec3 vTone, vFace; uniform vec3 uLamp;
void main() {
  vec3 n = normalize(vFace);
  gl_FragColor = vec4(vTone * (vec3(0.13, 0.14, 0.3) + vec3(0.5, 0.6, 0.95) * max(0.0, n.y) * 0.5 + uLamp * (0.35 + 0.65 * max(0.0, -n.y))), 1.0);
}`,
    }),
  );
  const strip = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0);
  const streaks = new THREE.Mesh(
    copies(strip, soft ? 0 : STREAKS),
    new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
uniform float uSpeed; uniform vec4 uFoot;
attribute vec4 aDice;
varying float vOn; varying vec2 vAt;
void main() {
  float a = aDice.x * 6.2832, r = 2.2 + 10.0 * aDice.y;
  float y = aDice.z * ${TUNNEL.toFixed(1)};
  y += floor((cameraPosition.y - y) / ${TUNNEL.toFixed(1)} + 0.5) * ${TUNNEL.toFixed(1)};
  vec3 p = vec3(cameraPosition.x + cos(a) * r, y, cameraPosition.z + sin(a) * r);
  float long1 = uSpeed * (0.05 + 0.05 * aDice.w);
  p += vec3(-sin(a), 0.0, cos(a)) * position.x * (0.006 + 0.003 * r) + vec3(0.0, position.y * long1, 0.0);
  vAt = vec2(position.x * 2.0, position.y);
  vOn = smoothstep(8.0, 50.0, uSpeed) * (0.25 + 0.75 * aDice.w);
  gl_Position = vOn < 0.002 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * viewMatrix * vec4(p, 1.0);
}`,
      fragmentShader: 'varying float vOn; varying vec2 vAt; void main() { gl_FragColor = vec4(vec3(0.75, 0.82, 1.0) * 0.4 * vOn * (1.0 - vAt.x * vAt.x) * smoothstep(0.0, 0.3, vAt.y) * smoothstep(1.0, 0.5, vAt.y), 1.0); }',
    }),
  );
  // Everything that glowed on the ground under them comes along, winding round them, and is let go at the top.
  const sparks = new THREE.BufferGeometry();
  const many = soft ? EMBERS / 3 : EMBERS;
  sparks.setAttribute('position', new THREE.BufferAttribute(new Float32Array(many * 3), 3));
  sparks.setAttribute('aDice', new THREE.BufferAttribute(Float32Array.from({ length: many * 4 }, random), 4));
  const embers = new THREE.Points(
    sparks,
    new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
uniform float uTime, uPixels; uniform vec4 uFoot;
attribute vec4 aDice; varying vec3 vTone;
void main() {
  float t = uTime - ${T.kick.toFixed(3)};
  float top = max(0.0, t - ${(FLIGHT * 0.72).toFixed(3)} - 0.25 * aDice.x);
  float behind = 34.0 * aDice.x * aDice.x - 9.0;
  float gone = max(0.0, uFoot.w - behind * smoothstep(0.0, 0.5, t));
  float a = aDice.y * 6.2832 + gone * 0.075 * (0.7 + 0.6 * aDice.w) + 0.6 * t;
  float r = (1.9 + 7.5 * aDice.z * aDice.z) * (0.55 + 0.45 * smoothstep(0.0, 0.7, t)) + (10.0 + 34.0 * aDice.w) * (1.0 - exp(-1.3 * top));
  vec3 p = uFoot.xyz + vec3(cos(a) * r, gone + 1.0 + 9.0 * (1.0 - exp(-1.6 * top)) * (aDice.x - 0.2) - 1.1 * top * top, sin(a) * r);
  vec4 view = viewMatrix * vec4(p, 1.0);
  float life = step(0.0, t) * (1.0 - smoothstep(1.0, 3.4, top + aDice.y)) * (0.6 + 0.4 * sin(uTime * (9.0 + 9.0 * aDice.z) + aDice.y * 80.0));
  vTone = mix(vec3(1.0, 0.5, 0.14), vec3(1.0, 0.82, 0.45), aDice.w) * life * smoothstep(0.7, 2.6, -view.z) * (1.0 + 2.0 * exp(-3.0 * t));
  gl_Position = life < 0.01 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * view;
  gl_PointSize = clamp(uPixels * (0.05 + 0.05 * aDice.z) / -view.z, uPixels * 0.0022, uPixels * 0.016);
}`,
      fragmentShader: /* glsl */ `
varying vec3 vTone;
void main() {
  float r = length(gl_PointCoord - 0.5) * 2.0;
  gl_FragColor = vec4(vTone * (smoothstep(0.5, 0.1, r) * 1.7 + 0.6 * pow(max(0.0, 1.0 - r), 2.2)), 1.0);
}`,
    }),
  );
  for (const mesh of [bits, streaks, embers]) {
    mesh.frustumCulled = false;
    group.add(mesh);
  }
  streaks.renderOrder = 22;
  embers.renderOrder = 23;
  return {
    group,
    /** `foot` is where they stood, `speed` how fast the air goes past them, and `lamp` whatever is bursting round them. */
    update(time: number, foot: THREE.Vector3, high: number, speed: number, lamp: THREE.Color, pixels: number) {
      group.visible = time > T.kick && time < T.kick + FLIGHT + 7;
      uniforms.uTime.value = time;
      uniforms.uFoot.value.set(foot.x, foot.y, foot.z, Math.min(high, topOf(soft)));
      uniforms.uSpeed.value = speed;
      uniforms.uPixels.value = pixels;
      uniforms.uLamp.value.copy(lamp);
    },
  };
}
