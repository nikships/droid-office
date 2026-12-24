import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import type { Host } from './act';

const vertex = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const DEPTH = /* glsl */ `
uniform sampler2D tDepth;
uniform vec2 clip;
uniform vec4 focal; // distance in focus, strength, tilt of the plane up the frame, depth either side that stays sharp
/** Size of the disc a point makes, as a share of the largest. Negative is in front of the plane of focus. */
float disc(vec2 uv, float z) {
  float d = clip.x * clip.y / (clip.y - z * (clip.y - clip.x));
  float plane = focal.x * exp2(focal.z * (uv.y - 0.5));
  float off = d - plane;
  off = sign(off) * max(abs(off) - focal.w, 0.0);
  return clamp(focal.y * off / d, -1.0, 1.0);
}`;

const TAPS = 40;
const halve = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tColor; uniform vec2 texel;
${DEPTH}
void main() {
  vec4 sum = vec4(0.0);
  float widest = 0.0;
  for (int i = 0; i < 4; i++) {
    vec2 uv = vUv + (vec2(i & 1, i >> 1) - 0.5) * texel;
    vec3 c = min(texture2D(tColor, uv).rgb, vec3(14.0));
    float size = disc(uv, texture2D(tDepth, uv).x);
    float w = (abs(size) + 0.08) / (1.0 + max(c.r, max(c.g, c.b)) * 0.25);
    sum += vec4(c * w, w);
    if (abs(size) > abs(widest)) widest = size;
  }
  gl_FragColor = vec4(sum.rgb / sum.a, widest);
}`;
// Half the size again, for the wide discs. The widest disc wins, or what is sharp would bleed a halo into the blur beside it.
const quarter = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tHalf; uniform vec2 texel;
void main() {
  vec4 sum = vec4(0.0);
  float widest = 0.0;
  for (int i = 0; i < 4; i++) {
    vec4 c = texture2D(tHalf, vUv + (vec2(i & 1, i >> 1) - 0.5) * texel);
    float w = (abs(c.a) + 0.08) / (1.0 + max(c.r, max(c.g, c.b)) * 0.25);
    sum += vec4(c.rgb * w, w);
    if (abs(c.a) > abs(widest)) widest = c.a;
  }
  gl_FragColor = vec4(sum.rgb / sum.a, widest);
}`;
// One spiral. A tap counts only if its own disc is big enough to have reached this pixel.
const gather = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tQuarter; uniform vec2 reach; uniform float pixels;
void main() {
  vec4 here = texture2D(tQuarter, vUv);
  float own = abs(here.a);
  vec3 sum = here.rgb;
  float total = 1.0, front = 0.0;
  float turn = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) * 0.45;
  for (int i = 1; i < ${TAPS}; i++) {
    float r = sqrt((float(i) - 0.4) / ${TAPS.toFixed(1)});
    float a = float(i) * 2.39996323 + turn;
    vec4 tap = textureLod(tQuarter, vUv + vec2(cos(a), sin(a)) * r * reach, 0.0);
    float size = abs(tap.a);
    if (tap.a > here.a) size = min(size, own * 1.6);
    float edge = 1.4 / pixels;
    float m = smoothstep(r - edge, r + edge, size);
    sum += mix(sum / total, tap.rgb, m);
    total += 1.0;
    if (tap.a < 0.0) front += m;
  }
  gl_FragColor = vec4(sum / total, clamp(front / ${TAPS.toFixed(1)} * 2.6, 0.0, 1.0));
}`;
const smooth = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tSpread; uniform vec2 texel;
void main() {
  vec2 o = texel * 0.7;
  gl_FragColor = texture2D(tSpread, vUv) * 0.4 + (texture2D(tSpread, vUv + o) + texture2D(tSpread, vUv - o) + texture2D(tSpread, vUv + vec2(o.x, -o.y)) + texture2D(tSpread, vUv + vec2(-o.x, o.y))) * 0.15;
}`;
const develop = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tColor, tHalf, tBlur; uniform vec2 texel; uniform float pixels;
${DEPTH}
void main() {
  vec4 blur = texture2D(tBlur, vUv);
  float z = texture2D(tDepth, vUv).x;
  float wide = abs(disc(vUv, z)) * pixels;
  float k = max(smoothstep(0.6, 2.4, wide), blur.a);
  vec3 c = texture2D(tColor, vUv).rgb;
  if (k > 0.0) {
    // A disc only a few pixels wide is finer than the small picture can hold.
    float broad = max(smoothstep(6.0, 12.0, wide), blur.a);
    if (broad < 1.0) {
      vec2 o = texel * clamp(wide * 0.55, 0.7, 4.5);
      vec3 fine = (texture2D(tHalf, vUv + o * vec2(0.92, 0.38)).rgb + texture2D(tHalf, vUv + o * vec2(-0.38, 0.92)).rgb + texture2D(tHalf, vUv + o * vec2(-0.92, -0.38)).rgb + texture2D(tHalf, vUv + o * vec2(0.38, -0.92)).rgb) * 0.25;
      blur.rgb = mix(fine, blur.rgb, broad);
    }
    c = mix(c, blur.rgb, k);
  }
  gl_FragColor = vec4(c, 1.0);
  gl_FragDepth = z;
}`;

export type Focus = {
  /** Metres from the camera to the plane that is sharp. */
  distance: number;
  /** 0 is a pinhole. 1 puts the horizon a full disc out of focus. */
  aperture: number;
  /** Leans the plane, as a tilt-shift lens does: how many times further the top of the frame focuses than the bottom, in stops. */
  tilt?: number;
  /** Metres either side of the plane that stay sharp, so that a whole body can. */
  hold?: number;
};

/**
 * Photographs a world through a lens. `scene` is what the act hands the director: one quad that draws
 * `world` with the director's camera and then puts everything off the plane of focus into soft discs.
 */
export function photograph(host: Host, world: THREE.Scene) {
  const scene = new THREE.Scene();
  const quad = new FullScreenQuad();
  const samples = host.remaster.settings.msaa;
  const plate = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples, depthTexture: new THREE.DepthTexture(1, 1, THREE.UnsignedIntType) });
  const [half, less, rough, blurred] = [0, 1, 2, 3].map(() => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false }));
  const lens = { tDepth: { value: plate.depthTexture }, clip: { value: new THREE.Vector2(0.05, 4000) }, focal: { value: new THREE.Vector4(5, 0, 0, 0) } };
  const pass = (fragmentShader: string, uniforms: Record<string, THREE.IUniform>) => new THREE.ShaderMaterial({ vertexShader: vertex, fragmentShader, uniforms, depthTest: false, depthWrite: false });
  const shrink = pass(halve, { ...lens, tColor: { value: plate.texture }, texel: { value: new THREE.Vector2() } });
  const again = pass(quarter, { tHalf: { value: half.texture }, texel: { value: new THREE.Vector2() } });
  const spread = pass(gather, { tQuarter: { value: less.texture }, reach: { value: new THREE.Vector2() }, pixels: { value: 1 } });
  const settle = pass(smooth, { tSpread: { value: rough.texture }, texel: { value: new THREE.Vector2() } });
  const finish = pass(develop, {
    ...lens,
    tColor: { value: plate.texture },
    tHalf: { value: half.texture },
    tBlur: { value: blurred.texture },
    texel: { value: new THREE.Vector2() },
    pixels: { value: 1 },
  });
  finish.depthTest = finish.depthWrite = true;
  finish.depthFunc = THREE.AlwaysDepth;
  /** Radius of the largest disc, as a share of the frame's height. */
  const LARGEST = 0.034;
  /** The most rows the world is drawn at. A lens is soft enough that a very large display shows no more. */
  const ROWS = 1440;
  const seen = new THREE.Vector2();

  function size() {
    const { width, height } = host.remaster.sizes().render;
    if (seen.x === width && seen.y === height) return;
    seen.set(width, height);
    const scale = Math.min(1, ROWS / height);
    plate.setSize(Math.round(width * scale), Math.round(height * scale));
    const [w, h] = [Math.max(2, plate.width >> 2), Math.max(2, plate.height >> 2)];
    half.setSize(Math.max(2, plate.width >> 1), Math.max(2, plate.height >> 1));
    less.setSize(w, h);
    rough.setSize(w, h);
    blurred.setSize(w, h);
    settle.uniforms.texel.value.set(1 / w, 1 / h);
    shrink.uniforms.texel.value.set(1 / plate.width, 1 / plate.height);
    again.uniforms.texel.value.set(1 / half.width, 1 / half.height);
    spread.uniforms.reach.value.set((LARGEST * height) / width, LARGEST);
    spread.uniforms.pixels.value = LARGEST * h;
    finish.uniforms.texel.value.set(1 / width, 1 / height);
    finish.uniforms.pixels.value = LARGEST * height;
  }
  size();

  const sheet = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), finish);
  sheet.frustumCulled = false;
  sheet.renderOrder = -1;
  sheet.onBeforeRender = (renderer, _scene, camera) => {
    size();
    const target = renderer.getRenderTarget();
    const { near, far } = camera as THREE.PerspectiveCamera;
    lens.clip.value.set(near, far);
    renderer.setRenderTarget(plate);
    renderer.clear();
    renderer.render(world, camera);
    for (const [material, into] of [
      [shrink, half],
      [again, less],
      [spread, rough],
      [settle, blurred],
    ] as const) {
      quad.material = material;
      renderer.setRenderTarget(into);
      quad.render(renderer);
    }
    renderer.setRenderTarget(target);
  };
  scene.add(sheet);

  return {
    scene,
    focus({ distance, aperture, tilt = 0, hold = 0 }: Focus) {
      lens.focal.value.set(distance, aperture, tilt, hold);
    },
    dispose() {
      plate.depthTexture?.dispose();
      for (const target of [plate, half, less, rough, blurred]) target.dispose();
      for (const material of [shrink, again, spread, settle, finish]) material.dispose();
      sheet.geometry.dispose();
      quad.dispose();
      scene.clear();
    },
  };
}
export type Photograph = ReturnType<typeof photograph>;
