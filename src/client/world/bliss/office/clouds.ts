import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';

/** Metres of sky one tile of the cloud layer covers. */
const SPAN = 150;
/** Height of the layer above the floor. */
const ALTITUDE = 46;
const PUFFS = 4;

const NOISE = /* glsl */ `
float hash(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
float value(vec3 p, float wrap) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  #define AT(o) hash(vec3(mod(i.xz + o.xz, wrap), i.y + o.y).xzy + 7.0)
  return mix(mix(mix(AT(vec3(0, 0, 0)), AT(vec3(1, 0, 0)), f.x), mix(AT(vec3(0, 1, 0)), AT(vec3(1, 1, 0)), f.x), f.y),
    mix(mix(AT(vec3(0, 0, 1)), AT(vec3(1, 0, 1)), f.x), mix(AT(vec3(0, 1, 1)), AT(vec3(1, 1, 1)), f.x), f.y), f.z);
}
float billow(vec3 p, float wrap) {
  float sum = 0.0, gain = 0.5;
  for (int i = 0; i < 5; i++) {
    float v = abs(value(p, wrap) * 2.0 - 1.0);
    sum += gain * (1.0 - v);
    p = p * 2.0 + vec3(0.0, 11.7, 0.0);
    wrap *= 2.0;
    gain *= 0.52;
  }
  return sum;
}
float drifts(vec3 p, float wrap) {
  return value(p, wrap) * 0.55 + value(p * 2.0 + vec3(0.0, 3.1, 0.0), wrap * 2.0) * 0.28 + value(p * 4.0 + vec3(0.0, 9.4, 0.0), wrap * 4.0) * 0.17;
}`;

// Red is sunlight, green is light from the sky, alpha is how much cloud there is.
const MARCH = /* glsl */ `
vec4 march(vec3 from, vec3 way, float reach, vec3 sun, float thick) {
  float clear = 1.0, lit = 0.0, sky = 0.0;
  const int STEPS = 72;
  float step_ = reach / float(STEPS);
  for (int i = 0; i < STEPS; i++) {
    vec3 p = from + way * (float(i) + 0.5) * step_;
    float d = density(p);
    if (d <= 0.001) continue;
    float shade = 0.0;
    for (int j = 1; j <= 7; j++) shade += density(p + sun * float(j) * float(j) * 0.022);
    float through = exp(-d * step_ * thick);
    float gone = clear * (1.0 - through);
    float glow = exp(-shade * 0.62) * 0.86 + exp(-shade * 0.16) * 0.2;
    lit += gone * glow * (1.0 - 0.55 * exp(-d * 5.0));
    sky += gone * (0.42 + 0.58 * aloft(p));
    clear *= through;
    if (clear < 0.01) break;
  }
  return vec4(lit, sky, 0.0, 1.0 - clear);
}`;

const VERTEX = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
const LAYER = /* glsl */ `
varying vec2 vUv;
${NOISE}
float density(vec3 p) {
  float cover = smoothstep(0.44, 0.68, drifts(vec3(p.x * 4.0, 0.5, p.z * 4.0), 4.0));
  float dome = 1.0 - smoothstep(0.0, 0.12 + cover * 0.75, p.y);
  float body = billow(vec3(p.x * 9.0, p.y * 4.0, p.z * 9.0), 9.0) * 0.62;
  return clamp((cover * dome * 1.5 - (1.0 - body) * 0.95) * 2.6, 0.0, 1.0);
}
float aloft(vec3 p) { return clamp(p.y * 1.6, 0.0, 1.0); }
${MARCH}
void main() { gl_FragColor = march(vec3(vUv.x, 0.0, vUv.y), vec3(0.0, 1.0, 0.0), 0.85, normalize(vec3(0.55, 0.62, -0.35)), 11.0); }`;
const PUFF = /* glsl */ `
varying vec2 vUv;
uniform float seed;
${NOISE}
float density(vec3 p) {
  float near = 1e3;
  for (int i = 0; i < 9; i++) {
    float k = float(i);
    float a = hash(vec3(k, seed, 1.0)), b = hash(vec3(k, seed, 2.0)), c = hash(vec3(k, seed, 3.0));
    float across = (a - 0.5) * 1.28;
    float r = mix(0.17, 0.35, b) * (1.0 - 0.55 * abs(across));
    vec3 at = vec3(across, -0.3 + r * 0.85 + c * 0.16 * (1.0 - abs(across)), (c - 0.5) * 0.36);
    float d = length(p - at) - r;
    float h = clamp(0.5 + 0.5 * (near - d) / 0.09, 0.0, 1.0);
    near = mix(near, d, h) - 0.09 * h * (1.0 - h);
  }
  near = max(near, (-0.27 - p.y) * 0.9);
  float curl = billow(p * 3.4 + seed * 5.0, 512.0);
  return clamp((-near * 5.2 - (1.0 - curl) * 0.95 + 0.26) * 2.0, 0.0, 1.0);
}
float aloft(vec3 p) { return clamp(p.y * 1.3 + 0.5, 0.0, 1.0); }
${MARCH}
void main() {
  vec2 q = (vUv - 0.5) * vec2(2.0, 1.0);
  gl_FragColor = march(vec3(q, 0.75), vec3(0.0, 0.0, -1.0), 1.5, normalize(vec3(0.5, 0.74, 0.42)), 15.0);
}`;

const target = (width: number, height: number, wrap: THREE.Wrapping) =>
  new THREE.WebGLRenderTarget(width, height, { depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, wrapS: wrap, wrapT: wrap, anisotropy: 8 });

/** Marched once while the stage is built, then only ever sampled. */
export function bakeClouds(renderer: THREE.WebGLRenderer) {
  const layer = target(1024, 1024, THREE.RepeatWrapping);
  const puffs = target(1024, 512 * PUFFS, THREE.ClampToEdgeWrapping);
  const before = renderer.getRenderTarget();
  const quad = new FullScreenQuad();
  const bake = (into: THREE.WebGLRenderTarget, fragmentShader: string, uniforms: Record<string, THREE.IUniform> = {}) => {
    const material = new THREE.ShaderMaterial({ vertexShader: VERTEX, fragmentShader, uniforms, depthTest: false, depthWrite: false });
    quad.material = material;
    renderer.setRenderTarget(into);
    quad.render(renderer);
    material.dispose();
  };
  const autoClear = renderer.autoClear;
  renderer.autoClear = false;
  bake(layer, LAYER);
  puffs.scissorTest = true;
  for (let i = 0; i < PUFFS; i++) {
    puffs.viewport.set(0, i * 512, 1024, 512);
    puffs.scissor.copy(puffs.viewport);
    bake(puffs, PUFF, { seed: { value: i * 3 + 2 } });
  }
  renderer.setRenderTarget(before);
  renderer.autoClear = autoClear;
  quad.dispose();
  return {
    layer: layer.texture,
    puffs: puffs.texture,
    dispose() {
      layer.dispose();
      puffs.dispose();
    },
  };
}
export type CloudMaps = ReturnType<typeof bakeClouds>;

/** The sky over the office, for anything that is a hole looking out at it. `hole` leaves the picture clear there, for another sky to show through. */
export const skyDome = (maps: CloudMaps) => ({ hole: { value: 0 }, layer: { value: maps.layer }, time: { value: 0 }, day: { value: 1 }, sunrise: { value: 0 }, sunAt: { value: new THREE.Vector3(0.55, 0.62, -0.35).normalize() } });
export type SkyDome = ReturnType<typeof skyDome>;
export const HEAVEN = /* glsl */ `
uniform sampler2D layer;
uniform float time, day, sunrise;
uniform vec3 sunAt;
float star(vec2 p) {
  vec2 i = floor(p);
  float h = fract(sin(dot(i, vec2(127.1, 311.7))) * 43758.5453);
  vec2 o = vec2(fract(h * 91.7), fract(h * 47.3)) * 0.7 + 0.15;
  float r = length(fract(p) - o);
  return step(0.86, h) * smoothstep(0.09, 0.0, r) * (0.4 + 0.6 * fract(h * 13.0));
}
vec3 heaven(vec3 eye, vec3 d) {
  float up = max(d.y, 0.0);
  float sun = max(dot(d, sunAt), 0.0);
  vec3 noon = mix(vec3(0.42, 0.68, 1.0), vec3(0.035, 0.19, 0.74), pow(smoothstep(0.0, 0.85, up), 0.62));
  noon += vec3(1.0, 0.94, 0.8) * (pow(sun, 260.0) * 2.4 + pow(sun, 14.0) * 0.16);
  vec3 dawn = mix(vec3(1.0, 0.56, 0.24), vec3(0.62, 0.62, 0.78), smoothstep(0.0, 0.26, up));
  dawn = mix(dawn, vec3(0.16, 0.34, 0.78), smoothstep(0.18, 0.75, up)) + vec3(1.0, 0.5, 0.16) * pow(sun, 9.0) * 0.55;
  dawn += vec3(1.0, 0.78, 0.42) * (smoothstep(0.9988, 0.9993, sun) * 7.0 + pow(sun, 120.0) * 0.8);
  vec3 dusk = mix(vec3(0.035, 0.085, 0.27), vec3(0.008, 0.018, 0.1), smoothstep(0.0, 0.7, up));
  vec2 q = d.xz / max(up, 0.04);
  dusk += vec3(0.75, 0.86, 1.0) * (star(q * 26.0) + star(q * 13.0 + 5.0) * 1.3) * smoothstep(0.05, 0.3, up);
  vec3 c = mix(dusk, mix(noon, dawn, sunrise), day);
  // The layer hangs at a real height, so walking under it moves it.
  vec2 at = (eye.xz + d.xz * (${ALTITUDE.toFixed(1)} - eye.y) / max(up, 0.03)) / ${SPAN.toFixed(1)} + vec2(time * 0.0065, time * 0.0022);
  vec4 cloud = texture2D(layer, at);
  vec3 white = mix(vec3(1.0, 0.97, 0.92) * cloud.r * 1.25 + vec3(0.36, 0.55, 0.92) * cloud.g * 0.62, vec3(1.35, 0.72, 0.42) * cloud.r + vec3(0.5, 0.42, 0.62) * cloud.g * 0.6, sunrise);
  white = mix(vec3(0.05, 0.09, 0.24) * cloud.g, white, day);
  float veil = cloud.a * smoothstep(0.03, 0.16, up);
  return c * (1.0 - veil) + white * smoothstep(0.03, 0.16, up);
}`;

export type Drift = { x: number; y: number; z: number; size: number; speed: number; flip?: boolean; kind: number };

/** Small clouds that have come indoors. */
export class Puffs {
  readonly mesh: THREE.InstancedMesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private readonly shown: THREE.InstancedBufferAttribute;
  private readonly order: number[];

  constructor(
    maps: CloudMaps,
    private readonly drifts: readonly Drift[],
  ) {
    const plane = new THREE.PlaneGeometry(2, 1);
    this.shown = new THREE.InstancedBufferAttribute(new Float32Array(drifts.length * 4), 4).setUsage(THREE.DynamicDrawUsage);
    plane.setAttribute('shown', this.shown);
    this.mesh = new THREE.InstancedMesh(
      plane,
      new THREE.ShaderMaterial({
        uniforms: { map: { value: maps.puffs }, sun: { value: new THREE.Color(1.1, 1.05, 0.98) }, sky: { value: new THREE.Color(0.4, 0.58, 0.95) } },
        transparent: true,
        depthWrite: false,
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneMinusSrcAlphaFactor,
        vertexShader: /* glsl */ `
          attribute vec4 shown;
          varying vec2 vUv;
          varying float vShown, vNear;
          void main() {
            vec4 at = viewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
            // Keep the flat underside level whichever way the lens rolls or tilts.
            vec3 up = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
            vec3 side = normalize(cross(up, -at.xyz));
            vec3 stand = normalize(cross(normalize(-at.xyz), side));
            at.xyz += (side * position.x + stand * position.y) * shown.x;
            vNear = -at.z;
            vUv = vec2(shown.w > 0.5 ? 1.0 - uv.x : uv.x, (uv.y * 0.98 + 0.01 + shown.y) / ${PUFFS.toFixed(1)});
            vShown = shown.z;
            gl_Position = projectionMatrix * at;
          }`,
        fragmentShader: /* glsl */ `
          uniform sampler2D map;
          uniform vec3 sun, sky;
          varying vec2 vUv;
          varying float vShown, vNear;
          void main() {
            vec4 c = texture2D(map, vUv);
            // They condense from the middle outwards, and never fill the lens.
            float k = vShown * smoothstep(0.5, 2.6, vNear);
            float form = smoothstep(1.0 - k, 1.35 - k * 0.9, c.a + 0.2 * k) * k;
            gl_FragColor = vec4((sun * c.r + sky * c.g * 0.6) * form, c.a * form);
          }`,
      }),
      drifts.length,
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
    this.order = drifts.map((_, i) => i);
  }

  private readonly m = new THREE.Matrix4();
  /** `present` answers for each cloud how far it has formed. Drawn far to near from `eye`. */
  show(time: number, eye: THREE.Vector3, present: (drift: Drift, i: number) => number) {
    const x = (d: Drift) => d.x + time * d.speed;
    const far = (d: Drift) => (x(d) - eye.x) ** 2 + (d.y - eye.y) ** 2 + (d.z - eye.z) ** 2;
    this.order.sort((a, b) => far(this.drifts[b]) - far(this.drifts[a]));
    for (const [slot, i] of this.order.entries()) {
      const d = this.drifts[i];
      this.mesh.setMatrixAt(slot, this.m.makeTranslation(x(d), d.y + Math.sin(time * 0.5 + i) * 0.06, d.z));
      this.shown.setXYZW(slot, d.size, d.kind % PUFFS, present(d, i), d.flip ? 1 : 0);
    }
    this.mesh.instanceMatrix.needsUpdate = this.shown.needsUpdate = true;
  }
}
