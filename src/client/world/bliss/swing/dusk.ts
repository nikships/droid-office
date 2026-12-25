import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';

/** The last of the sun, low to the left of the way everybody swings. */
export const SUNSET = new THREE.Vector3(-0.6, 0.1, -0.79).normalize();
/** The air at the horizon and overhead, as `city` has them on its first beat. */
export const AIR = { air: new THREE.Color(0.12, 0.2, 0.52), high: new THREE.Color(0.012, 0.042, 0.23) } as const;

const WIDE = 2048;
const TALL = 768;
/** The lowest the picture goes, as a height on a sphere one across. */
const LOWEST = -0.12;

/** `duskAt(direction)` reads the painted sky. Needs `tDusk`. */
export const DUSK_GLSL = /* glsl */ `
uniform sampler2D tDusk;
vec3 duskAt(vec3 d) {
  vec2 at = vec2(atan(d.x, -d.z) / 6.2831853 + 0.5, sqrt(clamp((d.y - ${LOWEST.toFixed(2)}) / ${(1 - LOWEST).toFixed(2)}, 0.0, 1.0)));
  vec2 dx = dFdx(at), dy = dFdy(at);
  // The seam of the angle must not drop to the smallest mip.
  dx.x -= floor(dx.x + 0.5); dy.x -= floor(dy.x + 0.5);
  return textureGrad(tDusk, at, dx, dy).rgb;
}`;

const painting = /* glsl */ `
varying vec2 vUv;
uniform vec3 uSun, uAir, uHigh;
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0); return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
float fbm(vec2 p) { float s = 0.0, g = 0.5; for (int i = 0; i < 7; i++) { s += g * noise(p); p = mat2(0.8, 0.6, -0.6, 0.8) * p * 2.03 + 7.1; g *= 0.5; } return s; }
void main() {
  float turn = (vUv.x - 0.5) * 6.2831853;
  float y = ${LOWEST.toFixed(2)} + ${(1 - LOWEST).toFixed(2)} * vUv.y * vUv.y;
  float level = sqrt(max(0.0, 1.0 - y * y));
  vec3 d = vec3(sin(turn) * level, y, -cos(turn) * level);
  float up = max(d.y, 0.0);
  vec3 c = mix(uHigh, uAir, exp(-up * 3.2));
  float toSun = max(0.0, dot(d, uSun));
  float west = pow(max(0.0, dot(normalize(vec3(d.x, 0.0, d.z)), normalize(vec3(uSun.x, 0.0, uSun.z)))), 2.0);
  c += vec3(1.0, 0.56, 0.2) * exp(-up * 13.0) * (0.24 + 0.62 * west) + vec3(0.98, 0.38, 0.4) * exp(-up * 5.4) * 0.26 * (0.45 + west);
  c += vec3(1.0, 0.5, 0.2) * pow(toSun, 14.0) * 0.5;
  // Ice cloud high up, combed from the west, with the sun still on its underside.
  vec2 sheet = d.xz / (d.y + 0.16);
  vec2 along = vec2(sheet.x * 0.79 - sheet.y * 0.6, sheet.x * 0.6 + sheet.y * 0.79);
  vec2 bent = along + 0.5 * vec2(fbm(along * 0.8), fbm(along * 0.8 + 9.0));
  float comb = fbm(vec2(bent.x * 0.85, bent.y * 5.2));
  float bank = smoothstep(0.38, 0.72, fbm(bent * 0.55 + 3.0));
  float ice = smoothstep(0.36, 0.78, comb) * bank * smoothstep(0.02, 0.16, up);
  float ripple = 0.75 + 0.45 * fbm(vec2(bent.x * 6.0, bent.y * 2.4));
  vec3 lit = mix(vec3(0.62, 0.2, 0.44), vec3(1.5, 0.52, 0.3), smoothstep(-0.35, 0.9, dot(d, uSun)));
  c = mix(c, lit * ripple * mix(1.0, 0.45, smoothstep(0.25, 0.95, up)), ice * 0.78);
  // A few bars of heavier cloud across the glow itself, dark against it and bright along their feet.
  float bars = smoothstep(0.5, 0.72, fbm(vec2(turn * 3.0 + 4.0, up * 46.0))) * smoothstep(0.015, 0.05, up) * smoothstep(0.3, 0.12, up);
  c = mix(c, mix(vec3(0.2, 0.12, 0.34), vec3(1.5, 0.6, 0.26), 0.25 + 0.5 * west), bars * 0.6);
  // The first stars.
  vec2 cell = floor(vec2(turn * 90.0 * level, y * 90.0));
  vec2 in1 = fract(vec2(turn * 90.0 * level, y * 90.0)) - 0.5 - 0.6 * (vec2(hash(cell + 3.0), hash(cell + 8.0)) - 0.5);
  c += vec3(0.8, 0.9, 1.0) * step(0.965, hash(cell)) * smoothstep(0.13, 0.0, length(in1)) * smoothstep(0.35, 0.8, up) * (1.0 - ice) * 1.4;
  gl_FragColor = vec4(c, 1.0);
}`;

/** The sky of the whole place, painted once and then only looked up: by the dome, by the water and by everything that is polished. */
export function buildDusk(renderer: THREE.WebGLRenderer) {
  const target = new THREE.WebGLRenderTarget(WIDE, TALL, {
    depthBuffer: false,
    type: THREE.HalfFloatType,
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
    wrapS: THREE.RepeatWrapping,
    anisotropy: 4,
  });
  const brush = new FullScreenQuad(
    new THREE.ShaderMaterial({
      uniforms: { uSun: { value: SUNSET }, uAir: { value: AIR.air }, uHigh: { value: AIR.high } },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: painting,
      depthTest: false,
      depthWrite: false,
    }),
  );
  const before = renderer.getRenderTarget();
  renderer.setRenderTarget(target);
  brush.render(renderer);
  renderer.setRenderTarget(before);
  (brush.material as THREE.Material).dispose();
  brush.dispose();

  const sky = { tDusk: { value: target.texture } };
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(1, 48, 32),
    new THREE.ShaderMaterial({
      uniforms: sky,
      side: THREE.BackSide,
      depthWrite: false,
      vertexShader: 'varying vec3 vDir; void main() { vDir = position; vec4 p = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position, 1.0); gl_Position = p.xyww; }',
      fragmentShader: `varying vec3 vDir; ${DUSK_GLSL} void main() { gl_FragColor = vec4(duskAt(normalize(vDir)), 1.0); }`,
    }),
  );
  // After everything solid, so only the sky that shows is paid for.
  dome.renderOrder = 10;
  dome.frustumCulled = false;
  return { dome, sky, dispose: () => target.dispose() };
}
