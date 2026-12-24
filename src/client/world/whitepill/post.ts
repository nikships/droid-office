import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import type { Look, Wipe } from './act';

const LEVELS = 5;
const vertex = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

// Thirteen taps, weighted so a lone bright pixel can't shimmer as it moves.
const down = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tColor; uniform vec2 texel; uniform float threshold;
vec3 tap(vec2 o) { return min(texture2D(tColor, vUv + o * texel).rgb, vec3(24.0)); }
vec3 weigh(vec3 c) { return c / (1.0 + max(c.r, max(c.g, c.b)) * step(0.0, threshold)); }
void main() {
  vec3 c = weigh((tap(vec2(-1, -1)) + tap(vec2(1, -1)) + tap(vec2(-1, 1)) + tap(vec2(1, 1))) * 0.25) * 0.5;
  c += weigh((tap(vec2(-2, -2)) + tap(vec2(0, -2)) + tap(vec2(-2, 0)) + tap(vec2(0))) * 0.25) * 0.125;
  c += weigh((tap(vec2(2, -2)) + tap(vec2(0, -2)) + tap(vec2(2, 0)) + tap(vec2(0))) * 0.25) * 0.125;
  c += weigh((tap(vec2(-2, 2)) + tap(vec2(0, 2)) + tap(vec2(-2, 0)) + tap(vec2(0))) * 0.25) * 0.125;
  c += weigh((tap(vec2(2, 2)) + tap(vec2(0, 2)) + tap(vec2(2, 0)) + tap(vec2(0))) * 0.25) * 0.125;
  if (threshold >= 0.0) {
    c = c / max(1.0 - max(c.r, max(c.g, c.b)), 0.04);
    float peak = max(c.r, max(c.g, c.b));
    c *= smoothstep(threshold * 0.7, threshold * 1.5, peak);
  }
  gl_FragColor = vec4(c, 1.0);
}`;
const up = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tColor; uniform vec2 texel; uniform float gain;
void main() {
  vec3 c = texture2D(tColor, vUv).rgb * 4.0;
  c += (texture2D(tColor, vUv + vec2(texel.x, 0)).rgb + texture2D(tColor, vUv - vec2(texel.x, 0)).rgb + texture2D(tColor, vUv + vec2(0, texel.y)).rgb + texture2D(tColor, vUv - vec2(0, texel.y)).rgb) * 2.0;
  c += texture2D(tColor, vUv + texel).rgb + texture2D(tColor, vUv - texel).rgb + texture2D(tColor, vUv + vec2(texel.x, -texel.y)).rgb + texture2D(tColor, vUv - vec2(texel.x, -texel.y)).rgb;
  gl_FragColor = vec4(c / 16.0 * gain, 1.0);
}`;

const grade = /* glsl */ `
struct Grade { float exposure; float film; float bloom; vec3 tint; float saturation; };
vec3 filmic(vec3 x) {
  // A shoulder above 0.6 keeps skies and pills coloured instead of clipping to paper.
  vec3 toe = x * (1.0 + 0.12 * x) / (1.0 + 0.12);
  vec3 over = max(toe - 0.6, 0.0);
  return min(toe, 0.6) + 0.4 * (1.0 - exp(-over / 0.4));
}
vec3 develop(vec3 c, Grade g) {
  vec3 graded = c * g.exposure * g.tint;
  float luma = dot(graded, vec3(0.2126, 0.7152, 0.0722));
  graded = max(mix(vec3(luma), graded, g.saturation), 0.0);
  return mix(c, filmic(graded) / outputExposure, g.film);
}`;
const composite = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tFrom, tTo, tBloomFrom, tBloomTo;
uniform float progress, aspect, time, vignette, grain, split, outputExposure, flash;
uniform int wipe;
${grade}
uniform Grade from, to;
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233)) + time) * 43758.5453); }
vec3 frame(sampler2D t, sampler2D glow, vec2 uv, Grade g) {
  vec2 away = (uv - 0.5) * split;
  vec3 c = split > 0.0001 ? vec3(texture2D(t, uv + away).r, texture2D(t, uv).g, texture2D(t, uv - away).b) : texture2D(t, uv).rgb;
  return develop(c + texture2D(glow, uv).rgb * g.bloom, g);
}
float capsule(vec2 p, float halfLength, float r) { p.x -= clamp(p.x, -halfLength, halfLength); return length(p) - r; }
void main() {
  vec3 c;
  if (wipe == 0 || progress <= 0.0) c = frame(tFrom, tBloomFrom, vUv, from);
  else if (progress >= 1.0) c = frame(tTo, tBloomTo, vUv, to);
  else if (wipe == 3 || wipe == 5) {
    // A swell starts as a pill the shot is already looking at: level, that size and as white.
    float swell = wipe == 5 ? 1.0 : 0.0;
    vec2 p = (vUv - 0.5) * vec2(aspect, 1.0);
    float turn = (1.0 - progress) * 1.1 * (1.0 - swell);
    p = mat2(cos(turn), -sin(turn), sin(turn), cos(turn)) * p;
    float size = mix(0.075 * swell, aspect + 0.6, pow(progress, 2.4));
    float d = capsule(p, size * 0.75, size * 0.42);
    float rim = max(size * 0.05, 0.004);
    // The shell bends what is seen through it.
    vec2 bend = normalize(vUv - 0.5 + 1e-5) * smoothstep(-size * 0.42, 0.0, d) * min(0.12, size * 0.2) * (1.0 - progress);
    vec3 inside = frame(tTo, tBloomTo, clamp(vUv - bend, 0.0, 1.0), to);
    inside = mix(inside, vec3(1.0, 0.98, 0.94) / outputExposure, swell * (1.0 - smoothstep(0.05, 0.5, progress)));
    vec3 outside = frame(tFrom, tBloomFrom, vUv, from);
    c = mix(inside, outside, smoothstep(-0.002, 0.002, d));
    c += (vec3(1.0, 0.97, 0.9) * exp(-abs(d) / rim) * 0.9 * (1.0 - progress)) / outputExposure;
  } else if (wipe == 4) {
    // Eight pleats close from the left; each shows the next act on its far face.
    float x = vUv.x * 8.0;
    float k = clamp(progress * 1.9 - floor(x) / 8.0 * 0.9, 0.0, 1.0);
    float edge = fract(x);
    float width = abs(cos(k * 3.14159265));
    float local = (edge - 0.5) / max(width, 0.001) + 0.5;
    bool front = k < 0.5;
    vec2 uv = vec2((floor(x) + clamp(local, 0.0, 1.0)) / 8.0, vUv.y);
    c = front ? frame(tFrom, tBloomFrom, uv, from) : frame(tTo, tBloomTo, uv, to);
    c *= mix(1.0, 0.45 + 0.55 * edge, sin(k * 3.14159265));
    if (local < 0.0 || local > 1.0) c = vec3(0.86, 0.79, 0.68) / outputExposure * (0.35 + 0.4 * edge);
  } else {
    c = mix(frame(tFrom, tBloomFrom, vUv, from), frame(tTo, tBloomTo, vUv, to), smoothstep(0.0, 1.0, progress));
    if (wipe == 2) c = mix(c, vec3(1.0, 0.98, 0.94) / outputExposure, pow(sin(progress * 3.14159265), 0.7));
  }
  vec2 q = vUv - 0.5;
  c *= 1.0 - vignette * smoothstep(0.12, 0.62, dot(q, q));
  c += (hash(vUv * 1024.0) - 0.5) * grain * (0.3 + dot(c, vec3(0.333))) * 0.6;
  c = mix(c, vec3(1.0, 0.98, 0.94) / outputExposure, flash);
  gl_FragColor = vec4(max(c, 0.0), 1.0);
}`;

const WIPES: Record<Wipe, number> = { cut: 0, mix: 1, white: 2, pill: 3, fold: 4, swell: 5 };
const target = (samples = 0, depth = false) => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: depth, samples });
const gradeUniform = () => ({ exposure: 1, film: 1, bloom: 0, tint: new THREE.Color(1, 1, 1), saturation: 1 });

class Plate {
  readonly color: THREE.WebGLRenderTarget;
  readonly chain = Array.from({ length: LEVELS }, () => target());
  constructor(samples: number) {
    this.color = target(samples, true);
  }
  size(w: number, h: number) {
    if (this.color.width === w && this.color.height === h) return;
    this.color.setSize(w, h);
    this.chain.forEach((t, i) => t.setSize(Math.max(2, w >> (i + 1)), Math.max(2, h >> (i + 1))));
  }
  dispose() {
    this.color.dispose();
    for (const t of this.chain) t.dispose();
  }
}

/** Two film plates, their bloom and the wipe between them. The result is a scene for the office's own renderer. */
export class Post {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  readonly plates: readonly [Plate, Plate];
  private readonly quad = new FullScreenQuad();
  private readonly downPass = new THREE.ShaderMaterial({
    vertexShader: vertex,
    fragmentShader: down,
    depthTest: false,
    depthWrite: false,
    uniforms: { tColor: { value: null }, texel: { value: new THREE.Vector2() }, threshold: { value: 1 } },
  });
  private readonly upPass = new THREE.ShaderMaterial({
    vertexShader: vertex,
    fragmentShader: up,
    depthTest: false,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { tColor: { value: null }, texel: { value: new THREE.Vector2() }, gain: { value: 1 } },
  });
  private readonly finish: THREE.ShaderMaterial;

  constructor(samples: number) {
    this.plates = [new Plate(samples), new Plate(samples)];
    const [a, b] = this.plates;
    this.finish = new THREE.ShaderMaterial({
      vertexShader: vertex,
      fragmentShader: composite,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        tFrom: { value: a.color.texture },
        tTo: { value: b.color.texture },
        tBloomFrom: { value: a.chain[0].texture },
        tBloomTo: { value: b.chain[0].texture },
        progress: { value: 0 },
        wipe: { value: 0 },
        aspect: { value: 1 },
        time: { value: 0 },
        vignette: { value: 0 },
        grain: { value: 0 },
        split: { value: 0 },
        flash: { value: 0 },
        outputExposure: { value: 1 },
        from: { value: gradeUniform() },
        to: { value: gradeUniform() },
      },
    });
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.finish);
    quad.frustumCulled = false;
    this.scene.add(quad);
  }

  /** Call with the plate's colour already drawn. */
  glow(renderer: THREE.WebGLRenderer, index: 0 | 1, look: Look) {
    const { color, chain } = this.plates[index];
    if (look.bloom <= 0) return;
    const { downPass, upPass, quad } = this;
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    quad.material = downPass;
    let source = color;
    chain.forEach((level, i) => {
      downPass.uniforms.tColor.value = source.texture;
      downPass.uniforms.texel.value.set(1 / source.width, 1 / source.height);
      downPass.uniforms.threshold.value = i === 0 ? look.bloomThreshold : -1;
      renderer.setRenderTarget(level);
      quad.render(renderer);
      source = level;
    });
    quad.material = upPass;
    for (let i = LEVELS - 1; i > 0; i--) {
      upPass.uniforms.tColor.value = chain[i].texture;
      upPass.uniforms.texel.value.set(1 / chain[i].width, 1 / chain[i].height);
      renderer.setRenderTarget(chain[i - 1]);
      quad.render(renderer);
    }
    renderer.setRenderTarget(null);
    renderer.autoClear = autoClear;
  }

  compose(from: Look, to: Look | null, wipe: Wipe, progress: number, time: number, aspect: number, outputExposure: number, flash: number) {
    const u = this.finish.uniforms;
    const mix = (key: 'vignette' | 'grain' | 'split') => from[key] + ((to ?? from)[key] - from[key]) * progress;
    u.wipe.value = to ? WIPES[wipe] : 0;
    u.progress.value = to ? progress : 0;
    u.aspect.value = aspect;
    u.time.value = ((time * 24) % 97) | 0;
    u.vignette.value = mix('vignette');
    u.grain.value = mix('grain');
    u.split.value = mix('split') / 1000;
    u.flash.value = flash;
    u.outputExposure.value = outputExposure;
    for (const [slot, look] of [
      [u.from.value, from],
      [u.to.value, to ?? from],
    ] as const) {
      slot.exposure = look.exposure;
      slot.film = look.film;
      slot.bloom = look.bloom * 0.22;
      slot.saturation = look.saturation;
      slot.tint.copy(look.tint);
    }
  }

  dispose() {
    for (const plate of this.plates) plate.dispose();
    this.quad.dispose();
    this.downPass.dispose();
    this.upPass.dispose();
    this.finish.dispose();
    (this.scene.children[0] as THREE.Mesh).geometry.dispose();
  }
}
