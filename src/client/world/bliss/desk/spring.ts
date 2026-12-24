import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';

/** The picture is this many pixels wide and high, as pictures were. */
export const GRID = [480, 360] as const;

const vertex = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';

// A hot spring from the air: a deep blue eye, a ring for every kind of life that can stand the heat,
// rust running out over the pale ground, and a boardwalk with some people on it who went.
const paint = /* glsl */ `
varying vec2 vUv;
uniform sampler2D grain;
float broad(vec2 p) { return texture2D(grain, p * 0.11).r; }
float mid(vec2 p) { return texture2D(grain, p * 0.37 + 0.31).g; }
float fine(vec2 p) { return texture2D(grain, p * 1.7 + 0.17).b; }
float segment(vec2 p, vec2 a, vec2 b) { vec2 d = b - a; return length(p - a - d * clamp(dot(p - a, d) / dot(d, d), 0.0, 1.0)); }
float walk(float x) { return -0.335 + 0.10 * x + 0.035 * sin(x * 5.0 + 0.6); }
void main() {
  vec2 p = (vUv - vec2(0.47, 0.575)) * vec2(1.3333, 1.0);
  // No two shores of it are alike.
  vec2 bend = vec2(broad(p * 4.0 + 1.3), broad(p * 4.0 + 7.1)) - 0.5;
  vec2 q = (p + bend * 0.20 + (vec2(mid(p * 3.0), mid(p * 3.0 + 4.0)) - 0.5) * 0.055) * vec2(0.80, 1.34);
  q = vec2(q.x * 0.97 + q.y * 0.22, q.y - q.x * 0.10);
  float a = atan(q.y, q.x);
  float r = length(q);
  float lee = 0.5 + 0.5 * sin(a + 2.3);
  // Water finds its way out in threads that wander, longer downhill.
  vec2 comb = vec2(a * 3.0 + 1.1 * (broad(p * 11.0) - 0.5), r * 1.1);
  float thread = texture2D(grain, comb * vec2(0.62, 0.42)).r * 0.5 + texture2D(grain, comb * vec2(1.7, 0.8) + 0.4).g * 0.32 + mid(p * 9.0) * 0.18;
  float run = r - (thread - 0.5) * smoothstep(0.25, 0.5, r) * mix(0.30, 0.62, lee) - 0.05 * lee * smoothstep(0.25, 0.4, r);
  vec3 c = vec3(0.003, 0.022, 0.135);
  c = mix(c, vec3(0.005, 0.070, 0.335), smoothstep(0.03, 0.15, r));
  c = mix(c, vec3(0.012, 0.215, 0.520), smoothstep(0.13, 0.215, r));
  c = mix(c, vec3(0.085, 0.440, 0.480), smoothstep(0.205, 0.250, r));
  c = mix(c, vec3(0.235, 0.420, 0.150), smoothstep(0.246, 0.272, run));
  c = mix(c, vec3(0.760, 0.560, 0.090), smoothstep(0.268, 0.290, run));
  c = mix(c, vec3(0.700, 0.265, 0.035), smoothstep(0.292, 0.335, run));
  c = mix(c, vec3(0.380, 0.110, 0.030), smoothstep(0.335, 0.415, run));
  c = mix(c, vec3(0.200, 0.070, 0.035), smoothstep(0.405, 0.460, run) * 0.8);
  float crust = 0.66 + 0.55 * mid(p * 6.0) + 0.42 * (fine(p * 7.0) - 0.5) + 0.2 * (fine(p * 19.0) - 0.5);
  vec3 ground = mix(vec3(0.300, 0.235, 0.195), vec3(0.480, 0.440, 0.420), broad(p * 9.0 + 3.0)) * crust;
  float wet = smoothstep(0.54, 0.38, texture2D(grain, comb * vec2(1.1, 0.22) + 0.7).b + 0.30 * r);
  ground = mix(ground, vec3(0.260, 0.105, 0.045) * crust, wet * smoothstep(0.95, 0.45, r));
  c = mix(c, ground, smoothstep(0.43, 0.53, run));
  c *= mix(1.0, 0.62 + 0.76 * fine(p * 9.0), smoothstep(0.25, 0.36, r));
  // Sun on the shallow shelf under the water.
  c += vec3(0.10, 0.22, 0.20) * pow(mid(q * 22.0), 3.0) * smoothstep(0.29, 0.22, r) * smoothstep(0.12, 0.22, r);
  // Pines along the top, far enough off to be a dark hem.
  float hem = p.y - 0.385 - 0.03 * broad(vec2(p.x * 9.0, 0.3)) - 0.02 * fine(vec2(p.x * 7.0, 0.7));
  c = mix(c, vec3(0.022, 0.060, 0.045) * (0.6 + 0.9 * fine(p * 9.0)), smoothstep(-0.004, 0.006, hem));
  float y = p.y - walk(p.x);
  c *= 1.0 - 0.55 * smoothstep(0.020, 0.010, abs(y + 0.012));
  float plank = 0.86 + 0.14 * step(0.3, fract(p.x * 74.0));
  c = mix(c, vec3(0.70, 0.62, 0.52) * plank, smoothstep(0.0095, 0.0075, abs(y)));
  for (int i = 0; i < 9; i++) {
    float f = float(i);
    float x = -0.52 + 0.115 * f + 0.05 * sin(f * 12.9);
    if (i == 6) x -= 0.085;
    float tall = i == 6 ? 0.017 : 0.027;
    vec2 feet = vec2(x, walk(x) + 0.001);
    c *= 1.0 - 0.6 * smoothstep(0.0045, 0.002, segment(p, feet, feet + vec2(tall * 1.5, -tall * 0.55)));
    vec3 coat = i % 4 == 0 ? vec3(0.75, 0.05, 0.05) : i % 4 == 1 ? vec3(0.95, 0.93, 0.88) : i % 4 == 2 ? vec3(0.03, 0.10, 0.42) : vec3(0.95, 0.70, 0.08);
    c = mix(c, vec3(0.03, 0.04, 0.09), smoothstep(0.0035, 0.002, segment(p, feet, feet + vec2(0.0, tall * 0.45))));
    c = mix(c, coat, smoothstep(0.0050, 0.0035, segment(p, feet + vec2(0.0, tall * 0.45), feet + vec2(0.0, tall * 0.68))));
    c = mix(c, vec3(0.30, 0.17, 0.10), smoothstep(0.0042, 0.0028, length(p - feet - vec2(0.0, tall))));
  }
  gl_FragColor = vec4(sqrt(clamp(c, 0.0, 1.0)), 1.0);
}`;

/** Declares `picture(uv, blur)`: the light coming off the glass there, blurred by that many mip levels. */
export const PICTURE = /* glsl */ `
uniform sampler2D tSpring;
uniform sampler2D grain;
uniform float loaded, live, clock, power;
vec3 picture(vec2 uv, float blur) {
  vec2 q = (uv - vec2(0.47, 0.575)) * vec2(1.07, 1.34);
  float pool = smoothstep(0.27, 0.12, length(q));
  vec2 ripple = texture2D(grain, q * 1.9 + vec2(clock * 0.017, -clock * 0.013)).rg - texture2D(grain, q * 1.7 - vec2(clock * 0.012, clock * 0.019)).gr;
  vec3 c = textureLod(tSpring, clamp(uv + ripple * 0.022 * pool * live, 0.002, 0.998), blur).rgb;
  c *= c;
  vec2 drift = q - vec2(clock * 0.012, clock * 0.020);
  float mist = texture2D(grain, drift * 0.55 + 0.05 * texture2D(grain, q * 0.8 + clock * 0.01).rg).r * 0.65 + texture2D(grain, drift * 1.5 + 0.2).g * 0.35;
  c = mix(c, vec3(0.80, 0.90, 1.0), smoothstep(0.45, 0.72, mist) * smoothstep(0.55, 0.08, length(q - vec2(0.06, 0.09))) * 0.8 * live);
  // It arrives a line at a time from the top, over a page that is not quite black.
  float edge = 1.0 - uv.y - loaded * 1.001;
  float soft = 0.002 + 0.03 * blur * blur * 0.1;
  c = mix(vec3(0.006, 0.010, 0.022), c, smoothstep(soft, -soft, edge));
  return c * power * step(0.0, uv.x) * step(uv.x, 1.0) * step(0.0, uv.y) * step(uv.y, 1.0);
}`;

export function buildSpring(renderer: THREE.WebGLRenderer, grain: THREE.Texture) {
  const target = new THREE.WebGLRenderTarget(2048, 1536, { generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, anisotropy: 8, depthBuffer: false });
  const material = new THREE.ShaderMaterial({ vertexShader: vertex, fragmentShader: paint, uniforms: { grain: { value: grain } }, depthTest: false, depthWrite: false });
  const quad = new FullScreenQuad(material);
  const before = renderer.getRenderTarget();
  renderer.setRenderTarget(target);
  quad.render(renderer);
  renderer.setRenderTarget(before);
  quad.dispose();
  material.dispose();
  return {
    uniforms: { tSpring: { value: target.texture }, grain: { value: grain }, loaded: { value: 1 }, live: { value: 0 }, clock: { value: 0 }, power: { value: 1 } },
    dispose: () => target.dispose(),
  };
}

/** The tube seen close: square pixels, and in every pixel a red, a green and a blue lamp. */
export const GLASS_FACE = /* glsl */ `
varying vec2 vUv;
${PICTURE}
void main() {
  vec2 grid = vec2(${GRID[0]}.0, ${GRID[1]}.0);
  vec2 at = vUv * grid;
  float span = max(fwidth(at.x), fwidth(at.y));
  float near = smoothstep(0.42, 0.16, span);
  float blur = max(0.0, log2(max(span, 1e-4) * ${(2048 / GRID[0]).toFixed(3)}));
  vec3 smoothly = picture(vUv, blur);
  if (near > 0.0) {
    vec3 cell = picture((floor(at) + 0.5) / grid, 2.0);
    vec2 f = fract(at);
    float row = smoothstep(0.0, 0.16, f.y) * smoothstep(1.0, 0.84, f.y);
    vec3 lamps = smoothstep(0.30, 0.10, abs(vec3(f.x) - vec3(0.18, 0.5, 0.82)));
    float close = smoothstep(0.16, 0.06, span);
    cell *= mix(vec3(1.0), 0.35 + 1.55 * lamps * row, 0.75 * close) * mix(1.0, 0.72 + 0.36 * row, near);
    smoothly = mix(smoothly, cell, near);
  }
  gl_FragColor = vec4(smoothly, 1.0);
}`;
