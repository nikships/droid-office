import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { DUSK_GLSL } from '../swing/dusk';
import { seeded } from '../../concert/crowd/seating';

/** Degrees either side of the galaxy's plane that the painting covers. */
const SPREAD = 62;
const NOISE = /* glsl */ `
float hash3(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yzx + 33.33); return fract((p.x + p.y) * p.z); }
float noise3(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(mix(mix(hash3(i), hash3(i + vec3(1, 0, 0)), f.x), mix(hash3(i + vec3(0, 1, 0)), hash3(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(hash3(i + vec3(0, 0, 1)), hash3(i + vec3(1, 0, 1)), f.x), mix(hash3(i + vec3(0, 1, 1)), hash3(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
float fbm(vec3 p, int octaves) {
  float sum = 0.0, gain = 0.5;
  for (int i = 0; i < octaves; i++) { sum += gain * noise3(p); p = mat3(0.0, 0.8, 0.6, -0.8, 0.36, -0.48, -0.6, -0.48, 0.64) * p * 2.03; gain *= 0.5; }
  return sum;
}`;

// Painted once: x is the way round the galaxy with its heart in the middle, y the height above its plane.
const painting = /* glsl */ `
varying vec2 vUv;
${NOISE}
// Sharp creases at every size: what dust looks like against light.
float creases(vec3 p, int octaves) {
  float sum = 0.0, gain = 0.55, carry = 1.0;
  for (int i = 0; i < octaves; i++) {
    float n = 1.0 - abs(2.0 * noise3(p) - 1.0);
    n *= n * carry; carry = clamp(n * 1.6, 0.0, 1.0);
    sum += gain * n;
    p = mat3(0.0, 0.8, 0.6, -0.8, 0.36, -0.48, -0.6, -0.48, 0.64) * p * 2.07; gain *= 0.56;
  }
  return sum;
}
void main() {
  float l = (vUv.x - 0.5) * 6.2831853;
  float b = (vUv.y - 0.5) * 2.0 * radians(${SPREAD.toFixed(1)});
  vec3 d = vec3(cos(b) * cos(l), sin(b), cos(b) * sin(l));
  vec3 warp = vec3(fbm(d * 6.0 + 5.0, 6), fbm(d * 6.0 + 11.0, 6), fbm(d * 6.0 + 23.0, 6)) - 0.5;
  float height = b + 0.05 * warp.y;
  float heart = exp(-pow(l / 0.5, 2.0) - pow(height / 0.2, 2.0));
  float width = 0.12 + 0.045 * cos(l);
  float band = exp(-pow(abs(height) / width, 1.7));
  float veil = exp(-pow(height / (width * 2.2), 2.0));
  float clouds = fbm(d * 11.0 + warp * 1.2, 7);
  float fine = fbm(d * 48.0 + warp * 3.0, 6);
  float light = band * (0.2 + 0.5 * smoothstep(0.25, 0.8, clouds)) * (0.7 + 0.6 * fine) * (0.62 + 0.38 * cos(l)) + 0.09 * veil + heart * 0.62 * (0.7 + 0.6 * fine);
  // The great rift, splitting the band lengthways and feathering off to one side.
  vec3 along = vec3(d.x, d.y * 1.9, d.z);
  float thread = creases(along * 7.0 + warp * 1.5, 8);
  float wisps = creases(along * 17.0 + warp * 2.4 + 9.0, 7);
  float spine = height - 0.02 + 0.03 * sin(l * 2.1 + 0.7) + 0.05 * warp.x;
  float rift = exp(-pow(spine / (0.045 + 0.035 * exp(-l * l * 0.6)), 2.0));
  float plume = exp(-pow((height - 0.12 - 0.05 * sin(l * 3.0)) / 0.1, 2.0));
  float smoke = fbm(along * 8.0 + warp * 2.6 + 3.0, 8);
  float dust = rift * (2.6 * smoothstep(0.34, 0.66, smoke) + 0.7 * thread + 0.35 * wisps) + plume * (2.0 * smoothstep(0.48, 0.72, smoke) + 0.4 * wisps) + band * 1.5 * smoothstep(0.52, 0.76, smoke);
  vec3 cold = vec3(0.22, 0.46, 1.0), white = vec3(0.7, 0.86, 1.0), core = vec3(1.0, 0.9, 0.78);
  vec3 c = mix(cold, white, smoothstep(0.12, 0.8, light));
  c = mix(c, core, clamp(heart * 0.9 - 0.08, 0.0, 0.7)) * light;
  c *= exp(-dust * vec3(0.86, 0.84, 0.76));
  // Nurseries of stars, rose where the dust is lit from inside.
  float nest = smoothstep(0.76, 0.9, noise3(d * 19.0 + 40.0)) * band * smoothstep(0.35, 0.7, fine);
  c += vec3(0.95, 0.3, 0.62) * nest * 0.16;
  gl_FragColor = vec4(sqrt(max(c, 0.0) * 0.5) + (hash3(vec3(vUv * 4096.0, 1.0)) - 0.5) / 255.0, 1.0);
}`;

/** Needs `tGalaxy` and `uGalaxy`, which `buildHeavens` adds to the uniforms it is given. */
export const GALAXY_GLSL = /* glsl */ `
uniform sampler2D tGalaxy;
uniform mat3 uGalaxy;
vec3 galaxyAt(vec3 d) {
  vec3 g = uGalaxy * d;
  float b = asin(clamp(g.y, -1.0, 1.0));
  vec2 at = vec2(atan(g.z, g.x) / 6.2831853 + 0.5, 0.5 + b / (2.0 * radians(${SPREAD.toFixed(1)})));
  // The seam of the angle must not drop to the smallest mip.
  vec2 dx = dFdx(at), dy = dFdy(at);
  dx.x -= floor(dx.x + 0.5); dy.x -= floor(dy.x + 0.5);
  vec3 way = textureGrad(tGalaxy, at, dx, dy).rgb;
  return way * way * 2.0 * smoothstep(1.0, 0.8, abs(at.y - 0.5) * 2.0);
}
float speckle(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yzx + 33.33); return fract((p.x + p.y) * p.z); }
/** Stars too many to place one by one: they crowd where the galaxy is bright. */
vec3 crowded(vec3 d, vec3 way, float fine) {
  vec3 q = d * fine;
  vec3 cell = floor(q);
  vec3 off = vec3(speckle(cell + 3.0), speckle(cell + 5.0), speckle(cell + 9.0)) - 0.5;
  float many = min(dot(way, vec3(0.45)), 0.7);
  float on = step(1.0 - 0.006 - 0.42 * many, speckle(cell)) * smoothstep(0.44, 0.0, length(fract(q) - 0.5 - 0.4 * off));
  float heat = speckle(cell + 13.0);
  vec3 tint = heat < 0.16 ? vec3(1.0, 0.7, 0.46) : heat < 0.3 ? vec3(1.0, 0.92, 0.74) : heat < 0.66 ? vec3(0.9, 0.95, 1.0) : vec3(0.55, 0.74, 1.0);
  float bright = speckle(cell + 21.0);
  return tint * on * (0.12 + 1.5 * bright * bright * bright);
}`;

const quadVertex = /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

export type Heavens = {
  group: THREE.Group;
  /** Straight at the heart of the galaxy. */
  heart: THREE.Vector3;
  dispose(): void;
};

/** `uTown` is the light pollution, `uStars` how clear the sky is, `uDusk` the last of the day: the painted one, if `tDusk` is given. */
export function buildHeavens(renderer: THREE.WebGLRenderer, uniforms: Record<string, THREE.IUniform>): Heavens {
  const group = new THREE.Group();
  const evening = 'tDusk' in uniforms;
  const target = new THREE.WebGLRenderTarget(4096, 1400, { depthBuffer: false, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true, wrapS: THREE.RepeatWrapping, anisotropy: 8 });
  const brush = new FullScreenQuad(new THREE.ShaderMaterial({ vertexShader: quadVertex, fragmentShader: painting }));
  const before = renderer.getRenderTarget();
  renderer.setRenderTarget(target);
  brush.render(renderer);
  renderer.setRenderTarget(before);
  (brush.material as THREE.Material).dispose();
  brush.dispose();

  // The heart stands over the avenue, and the band climbs from it across the top of the sky.
  const heart = new THREE.Vector3(0.1, 0.62, -0.78).normalize();
  const over = new THREE.Vector3(0.42, 0.86, 0.62).normalize();
  const pole = new THREE.Vector3().crossVectors(heart, over).normalize();
  const side = new THREE.Vector3().crossVectors(heart, pole).normalize();
  const galaxy = new THREE.Matrix3().set(heart.x, heart.y, heart.z, pole.x, pole.y, pole.z, side.x, side.y, side.z);

  Object.assign(uniforms, { tGalaxy: { value: target.texture }, uGalaxy: { value: galaxy } });

  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(2500, 48, 32),
    new THREE.ShaderMaterial({
      uniforms,
      side: THREE.BackSide,
      depthWrite: false,
      vertexShader: /* glsl */ `varying vec3 vDir; void main() { vDir = position; vec4 p = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position, 1.0); gl_Position = p.xyww; }`,
      fragmentShader: /* glsl */ `
varying vec3 vDir;
${GALAXY_GLSL}
uniform float uDusk, uTown, uStars, uTime;
uniform vec3 uAir, uHigh;
${NOISE}
${evening ? DUSK_GLSL : ''}
void main() {
  vec3 d = normalize(vDir);
  ${evening ? 'if (uDusk >= 1.0) { gl_FragColor = vec4(duskAt(d), 1.0); return; }' : ''}
  float up = max(d.y, 0.0);
  float low = exp(-up * 3.2);
  vec3 c = mix(uHigh, uAir, low);
  // The last of the day, west of the avenue.
  float west = pow(max(0.0, dot(normalize(vec3(d.x, 0.0, d.z) + 1e-5), normalize(vec3(-0.62, 0.0, -0.78)))), 2.0);
  c += uDusk * (vec3(1.0, 0.62, 0.24) * exp(-up * 15.0) * (0.2 + 0.5 * west) + vec3(0.95, 0.42, 0.42) * exp(-up * 6.0) * 0.2 * (0.4 + west));
  // A lit city paints over the stars from the horizon up.
  c += uTown * vec3(0.62, 0.4, 0.26) * 0.14 * exp(-up * 5.0);
  float clear1 = uStars * smoothstep(-0.02, 0.3 + 0.5 * uTown, up + 0.18 * uStars);
  if (uStars > 0.0) {
    vec3 way = galaxyAt(d);
    if (clear1 > 0.002) c += (way * 0.95 + crowded(d, way, 430.0) * 1.1) * clear1 * 1.15;
  }
  // Airglow.
  float glow = uStars * exp(-pow((up - 0.13) / 0.1, 2.0)) * 0.5;
  if (glow > 0.002) c += vec3(0.05, 0.16, 0.13) * glow * (1.0 + 0.3 * sin(d.x * 9.0 + uTime * 0.21) * sin(d.z * 7.0 - uTime * 0.16));
  ${evening ? 'if (uDusk > 0.0) c = mix(c, duskAt(d), uDusk);' : ''}
  gl_FragColor = vec4(c, 1.0);
}`,
    }),
  );
  // After everything solid, so only the sky that shows is paid for.
  dome.renderOrder = 10;
  dome.frustumCulled = false;

  const random = seeded(1977);
  const COUNT = 52000;
  const place = new Float32Array(COUNT * 3);
  const kind = new Float32Array(COUNT * 4);
  const back = galaxy.clone().transpose();
  const v = new THREE.Vector3();
  for (let i = 0; i < COUNT; i++) {
    if (i % 3) {
      const l = (random() - 0.5) * Math.PI * 2;
      const b = (random() + random() + random() - 1.5) * (i % 5 ? 0.2 : 0.42);
      v.set(Math.cos(b) * Math.cos(l), Math.sin(b), Math.cos(b) * Math.sin(l)).applyMatrix3(back);
    } else {
      const y = random() * 2 - 1;
      const turn = random() * Math.PI * 2;
      v.set(Math.sqrt(1 - y * y) * Math.cos(turn), y, Math.sqrt(1 - y * y) * Math.sin(turn));
    }
    v.toArray(place, i * 3);
    // Few bright, many faint, as they are.
    const bright = 0.03 + 0.97 * random() ** 20;
    const heat = random();
    kind.set([bright, heat, random(), random()], i * 4);
  }
  const points = new THREE.BufferGeometry();
  points.setAttribute('position', new THREE.BufferAttribute(place, 3));
  points.setAttribute('aKind', new THREE.BufferAttribute(kind, 4));
  const stars = new THREE.Points(
    points,
    new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
attribute vec4 aKind;
uniform float uStars, uTown, uTime, uTall, uBeat;
varying vec3 vTint;
varying float vRays;
void main() {
  vec4 p = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position * 1000.0, 1.0);
  gl_Position = p.xyww;
  // The bright ones come out first, while the city is still half lit.
  float out1 = smoothstep(1.0 - aKind.x * 1.6 - 0.15, 1.35 - aKind.x * 1.6, uStars) * smoothstep(-0.02, 0.12 + 0.4 * uTown, position.y);
  float twinkle = 0.82 + 0.3 * sin(uTime * (2.0 + 5.0 * aKind.z) + aKind.w * 60.0) * (1.0 - 0.6 * position.y);
  float size = (1.35 + 9.0 * pow(aKind.x, 1.3)) * uTall / 1000.0;
  gl_PointSize = max(size * projectionMatrix[1][1] / 2.6, 1.4);
  vec3 tint = aKind.y < 0.07 ? vec3(1.0, 0.42, 0.34) : aKind.y < 0.2 ? vec3(1.0, 0.76, 0.42) : aKind.y < 0.24 ? vec3(0.55, 1.0, 0.86) : mix(vec3(1.0), vec3(0.45, 0.68, 1.0), (aKind.y - 0.24) / 0.76);
  vTint = tint * out1 * twinkle * (0.5 + 3.4 * aKind.x);
  vRays = smoothstep(0.35, 0.8, aKind.x);
  if (out1 <= 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}`,
      fragmentShader: /* glsl */ `
varying vec3 vTint;
varying float vRays;
void main() {
  vec2 q = gl_PointCoord * 2.0 - 1.0;
  float d = length(q);
  float body = exp(-d * d * 9.0) + 0.16 * exp(-d * d * 2.6) * vRays;
  gl_FragColor = vec4(vTint * body * smoothstep(1.0, 0.7, d), 1.0);
}`,
    }),
  );
  stars.renderOrder = -19;
  stars.frustumCulled = false;
  group.add(dome, stars);
  return { group, heart, dispose: () => target.dispose() };
}
