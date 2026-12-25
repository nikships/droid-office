import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import type { Look } from './act';
import type { Gate, Seam } from './seam';

const LEVELS = 5;
const vertex = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

// The rest of the allocation can hold a brighter frame, including in every level of the bloom.
const region = /* glsl */ `
uniform vec4 area;
vec2 insidePlate(vec2 uv, vec4 rect) {
  return clamp(uv * rect.xy, rect.zw, rect.xy - rect.zw);
}
vec3 tap(sampler2D t, vec2 uv, vec2 offset) {
  return texture2D(t, clamp(uv * area.xy + offset, area.zw, area.xy - area.zw)).rgb;
}`;
function regionOf(rect: THREE.Vector4, target: THREE.WebGLRenderTarget) {
  rect.set(target.viewport.z / target.width, target.viewport.w / target.height, 0.5 / target.width, 0.5 / target.height);
}

// Thirteen taps, weighted so a lone bright pixel can't shimmer as it moves.
const down = /* glsl */ `
${region}
varying vec2 vUv;
uniform sampler2D tColor; uniform vec2 texel; uniform float threshold;
vec3 tap(vec2 o) { return min(tap(tColor, vUv, o * texel), vec3(24.0)); }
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
${region}
varying vec2 vUv;
uniform sampler2D tColor; uniform vec2 texel; uniform float gain;
vec3 tap(vec2 o) { return tap(tColor, vUv, o * texel); }
void main() {
  vec3 c = tap(vec2(0)) * 4.0;
  c += (tap(vec2(1, 0)) + tap(vec2(-1, 0)) + tap(vec2(0, 1)) + tap(vec2(0, -1))) * 2.0;
  c += tap(vec2(1)) + tap(vec2(-1)) + tap(vec2(1, -1)) + tap(vec2(-1, 1));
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
${region}
uniform vec4 halo;
uniform float detail;
varying vec2 vUv;
uniform sampler2D tFrom, tTo, tBloomFrom, tBloomTo, zFrom, zTo;
uniform float progress, time, vignette, grain, split, outputExposure;
uniform int seam;
// Everything about the seam is in the metres of the place being left. Depths run along the view, not the ray.
uniform vec3 eye, across, upward, forward;
uniform vec2 clipFrom, clipTo;
uniform float scaleTo;
uniform vec3 gateAt, gateNormal, gateGlow;
uniform float gateRadius, gateWidth, gateFill, gateShut, pixel;
uniform vec2 gateHalf;
uniform bool ebbs;
uniform vec3 ebbTo, ebbFirst, ebbLast, ebbHeld;
uniform float ebbBeat, ebbReach, ebbLeft[9];
${grade}
uniform Grade from, to;
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233)) + time) * 43758.5453); }
vec3 picture(sampler2D t, vec2 uv) {
  vec3 c = texture2D(t, insidePlate(uv, area)).rgb;
  if (detail <= 0.0) return c;
  vec2 dx = vec2(area.z * 2.0, 0), dy = vec2(0, area.w * 2.0);
  vec3 l = tap(t, uv, -dx), r = tap(t, uv, dx), b = tap(t, uv, -dy), a = tap(t, uv, dy);
  // Restore the slope across an edge, never overshoot the local range into a bright or dark fringe.
  vec2 grad = vec2(length(r - l), length(a - b));
  vec2 weight = grad / (grad.x + grad.y + 0.04);
  vec3 sharp = c + detail * ((2.0*c - l - r) * weight.x + (2.0*c - a - b) * weight.y);
  return clamp(sharp, min(c, min(min(l, r), min(b, a))), max(c, max(max(l, r), max(b, a))));
}
vec3 exposed(sampler2D t, sampler2D glow, vec2 uv, Grade g) {
  vec2 away = (uv - 0.5) * split;
  vec3 c = picture(t, uv);
  if (split > 0.0001) c.rb = vec2(texture2D(t, insidePlate(uv + away, area)).r, texture2D(t, insidePlate(uv - away, area)).b);
  return c + texture2D(glow, insidePlate(uv, halo)).rgb * g.bloom;
}
vec3 frame(sampler2D t, sampler2D glow, vec2 uv, Grade g) { return develop(exposed(t, glow, uv, g), g); }
float metres(sampler2D z, vec2 clip, vec2 uv) { return clip.x * clip.y / (clip.y - texture2D(z, insidePlate(uv, area)).x * (clip.y - clip.x)); }
vec3 rayAt(vec2 uv) { return forward + across * (uv.x * 2.0 - 1.0) + upward * (uv.y * 2.0 - 1.0); }
vec3 spotAt(vec2 uv) { return rayAt(uv) * metres(zFrom, clipFrom, uv); }
/** Which way a surface looks, from the nearer of its neighbours on either side, so an edge keeps its own. */
vec3 facing(vec3 spot) {
  vec2 px = 2.0 * area.zw / area.xy;
  vec3 r = spotAt(vUv + vec2(px.x, 0.0)) - spot, l = spot - spotAt(vUv - vec2(px.x, 0.0));
  vec3 u = spotAt(vUv + vec2(0.0, px.y)) - spot, d = spot - spotAt(vUv - vec2(0.0, px.y));
  return normalize(cross(dot(r, r) < dot(l, l) ? r : l, dot(u, u) < dot(d, d) ? u : d));
}
/** The place being left, with its light on the way out. */
vec3 leaving() {
  vec3 c = exposed(tFrom, tBloomFrom, vUv, from);
  if (!ebbs) return develop(c, from);
  vec3 spot = spotAt(vUv), way = ebbTo - eye - spot;
  float off = length(way), beat = ebbBeat + min(off, ebbReach) / ebbReach, wave = floor(beat), behind = (beat - wave) * ebbReach;
  float square = dot(facing(spot), way / off), full = max(square, 0.0);
  vec3 light = vec3(ebbLeft[clamp(int(wave) + 9, 0, 8)]) + ebbHeld * full * smoothstep(0.8, 3.0, off) / (1.0 + off / 8.0), line = vec3(0.0);
  // The night outside goes dark with the far wall, and nothing in here lights it up.
  if (wave >= -8.0 && wave <= -1.0 && off < ebbReach) {
    bool last = wave == -1.0;
    // What it all goes into has a light of its own.
    vec3 glow = mix(ebbFirst, ebbLast, (wave + 8.0) / 7.0) * (last ? 1.7 : 1.0) * smoothstep(0.8, 3.0, off);
    light += glow * (0.45 + 0.55 * full) * exp(-behind / 7.0);
    // The last four are as many lines as there are beats to go.
    float lines = min(-wave, 4.0);
    if (wave < -4.0) lines = 1.0;
    // A line is as wide on a wall it runs along as on one it hits.
    float width = (last ? 0.2 : 0.13) * sqrt(max(1.0 - square * square, 0.01));
    for (float i = 0.0; i < lines; i++) line += glow * exp(-abs(behind - 0.3 - i * 2.6) / width) * (1.0 - 0.15 * i);
  }
  c = c * light + line * 0.06;
  return develop(c, from);
}
const float FAR = 1e7;
/**
 * The stretch of this ray that belongs to the next place, and how much edge light the ray itself runs through. The place
 * being left and the next one are this far off along it.
 */
vec3 stretch(vec3 ray, float left, float next) {
  float seen = min(left, next);
  vec3 o = eye - gateAt;
  if (seam == 3) {
    float a = dot(ray, ray), b = dot(o, ray), c = dot(o, o) - gateRadius * gateRadius;
    float inside = b * b - a * c;
    // The skin of the ring is brightest where the eye looks along it.
    float limb = b < 0.0 ? exp(-abs(sqrt(max(dot(o, o) - b * b / a, 0.0)) - gateRadius) / (gateWidth * 0.6)) * step(-b / a, seen) : 0.0;
    // Not where the skin is passing the eye itself, or half the view would flash.
    limb *= smoothstep(0.0, gateWidth * 5.0, -b / a);
    if (inside <= 0.0) return vec3(1.0, 0.0, limb);
    float half_ = sqrt(inside);
    float leave = (-b + half_) / a;
    return leave <= 0.0 ? vec3(1.0, 0.0, 0.0) : vec3(max((-b - half_) / a, 0.0), leave, limb * step(0.0, c));
  }
  float s = dot(o, gateNormal), along = dot(ray, gateNormal);
  float cross_ = -s / (abs(along) < 1e-5 ? 1e-5 : along);
  if (seam == 4) return s < 0.0 ? vec3(0.0, along > 0.0 ? cross_ : FAR, 0.0) : along < 0.0 ? vec3(cross_, FAR, 0.0) : vec3(1.0, 0.0, 0.0);
  vec3 side = normalize(vec3(gateNormal.z, 0.0, -gateNormal.x));
  vec3 hit = o + ray * cross_;
  vec2 off = abs(vec2(dot(hit, side), hit.y)) - gateHalf;
  bool through = max(off.x, off.y) < 0.0 && cross_ > 0.0;
  float outside = length(max(off, 0.0)) + min(max(off.x, off.y), 0.0);
  // Only what stands on the eye's own side can be in front of the frame, and not ground that belongs behind it.
  float edge = cross_ > 0.0 && cross_ < (s > 0.0 ? left : next) + 0.05 ? exp(-abs(outside) / (gateWidth * 0.5)) : 0.0;
  if (s > 0.0) return through ? vec3(cross_, FAR, edge) : vec3(1.0, 0.0, edge);
  return vec3(0.0, through ? cross_ : FAR, edge);
}
vec3 meet() {
  vec3 ray = rayAt(vUv);
  float a = metres(zFrom, clipFrom, vUv), b = metres(zTo, clipTo, vUv) / scaleTo;
  vec3 span = stretch(ray, a, b);
  bool there = gateShut < 1.0 && span.y > span.x && a >= span.x && !(a > span.y && b > span.y);
  vec3 c = there ? frame(tTo, tBloomTo, vUv, to) : leaving();
  if (seam == 3 && gateShut > 0.0 && span.y > span.x && a > span.x) {
    float deep = clamp((span.y - span.x) * length(ray) / (2.0 * gateRadius), 0.0, 1.0);
    c = mix(c, gateGlow * (0.35 + 1.5 * pow(deep, 6.0)) / outputExposure, gateShut * smoothstep(0.0, 0.8, deep));
  }
  vec3 p = eye + ray * (there ? b : a) - gateAt;
  float close_ = seam == 3 ? abs(length(p) - gateRadius) : seam == 4 ? abs(dot(p, gateNormal)) : FAR;
  return c + gateGlow * (exp(-close_ / gateWidth) + 0.55 * exp(-close_ / (gateWidth * 5.0)) * 0.3 + span.z) / outputExposure;
}
/** Where a ray goes into the hull and comes out of it, along the view. It misses when x is over y. */
vec2 through(vec3 o, vec3 d) {
  float da = dot(d, gateNormal), oa = dot(o, gateNormal), dd = dot(d, d);
  float A = max(dd - da * da, 1e-6 * dd), B = dot(o, d) - oa * da, C = dot(o, o) - oa * oa - gateRadius * gateRadius;
  float h = B * B - A * C;
  if (h <= 0.0) return vec2(1.0, -1.0);
  h = sqrt(h);
  vec2 t = vec2(-B - h, -B + h) / A;
  for (int i = 0; i < 2; i++) {
    float y = oa + t[i] * da;
    if (abs(y) < gateHalf.x) continue;
    vec3 q = o - gateNormal * sign(y) * gateHalf.x;
    float b = dot(q, d), g = b * b - dd * (dot(q, q) - gateRadius * gateRadius);
    if (g <= 0.0) return vec2(1.0, -1.0);
    t[i] = (-b + (i == 0 ? -1.0 : 1.0) * sqrt(g)) / dd;
  }
  return t;
}
vec3 skin(vec3 p) { return normalize(p - gateNormal * clamp(dot(p, gateNormal), -gateHalf.x, gateHalf.x)); }
/** The long lamps of a studio, and the lip where the two halves of a capsule meet. */
float shines(vec3 r) {
  float a = dot(r, gateNormal);
  return smoothstep(0.60, 0.68, r.y) * (1.0 - smoothstep(0.86, 0.92, r.y)) * smoothstep(0.86, 0.60, abs(a)) + 0.25 * smoothstep(-0.52, -0.46, r.y) * (1.0 - smoothstep(-0.40, -0.35, r.y)) * smoothstep(0.80, 0.50, abs(a));
}
float lip(vec3 p, float soft) {
  float a = dot(p, gateNormal) / gateRadius;
  return exp(-pow((a - 0.10) / (0.010 + soft), 2.0)) * 0.6 + exp(-pow((a + 0.02) / (0.006 + soft), 2.0)) * 0.4;
}
vec3 hull() {
  vec3 ray = rayAt(vUv);
  vec3 o = eye - gateAt, d = normalize(ray);
  float b = metres(zTo, clipTo, vUv) / scaleTo;
  vec3 next = frame(tTo, tBloomTo, vUv, to);
  // How near the ray comes to the skin, for an edge without steps.
  float along_ = dot(d, gateNormal), s = clamp((dot(o, gateNormal) - dot(o, d) * along_) / max(1.0 - along_ * along_, 1e-5), -gateHalf.x, gateHalf.x);
  vec3 away = o - gateNormal * s;
  float t = max(-dot(away, d), 0.0), cover = clamp(0.5 - (length(away + d * t) - gateRadius) / max(t * pixel, 1e-6), 0.0, 1.0);
  bool within = length(o - gateNormal * clamp(dot(o, gateNormal), -gateHalf.x, gateHalf.x)) < gateRadius;
  vec2 span = through(o, ray);
  if (!within && (span.x > span.y || span.y <= 0.0)) return next;
  // Glass passing the eye itself neither bends nor shines, so going through it never jumps.
  float in_ = within ? 0.0 : span.x;
  float clear_ = smoothstep(0.0, 0.8, in_ / gateRadius), beyond_ = smoothstep(0.0, 0.5, span.y / gateRadius);
  vec3 lit = gateGlow / outputExposure;
  vec3 front = o + ray * in_, n = skin(front);
  float rim = within ? 0.0 : 1.0 - clamp(-dot(d, n), 0.0, 1.0);
  vec2 bend = within ? vec2(0.0) : vec2(dot(n, normalize(across)), dot(n, normalize(upward))) * -0.035 * clear_ * rim * rim * min(1.0, gateRadius / max(in_, 1e-4));
  vec2 uv = vUv + bend;
  float a = metres(zFrom, clipFrom, uv);
  vec3 back = o + ray * span.y, m = skin(back);
  // Seen from inside, and through to the far side: the next place again, behind a second wall.
  float edge = 1.0 - clamp(dot(d, m), 0.0, 1.0);
  vec3 far = next * (1.0 - 0.10 * beyond_) + lit * beyond_ * (shines(reflect(d, -m)) * 0.05 + pow(edge, 4.0) * 0.10 + lip(back, span.y * pixel / gateRadius) * 0.10);
  bool held = a >= in_ * 0.98 && a <= span.y;
  vec3 c = held ? frame(tFrom, tBloomFrom, uv, from) : far;
  if (within) return c;
  float f = 0.04 + 0.96 * pow(rim, 4.0);
  c *= mix(vec3(1.0), mix(vec3(1.0), vec3(0.78, 0.90, 0.92), rim * rim) * (1.0 - 0.7 * f), clear_);
  // Porcelain up to where the floor is, with a gilded line where the glass sits in it.
  float full = front.y / gateRadius - gateFill, thin = in_ * pixel / gateRadius;
  vec3 white = vec3(1.0, 0.98, 0.94) * lit * (0.30 + 0.34 * max(n.y + 0.55, 0.0) + 0.22 * max(dot(n, -d), 0.0));
  c = mix(white, c, smoothstep(-thin, thin, full));
  c = mix(c, vec3(1.0, 0.72, 0.36) * lit * (0.35 + 0.9 * pow(max(dot(n, -d), 0.0), 3.0)), gateFill > -1.0 ? smoothstep(0.016 + thin, 0.016, abs(full)) : 0.0);
  c += clear_ * lit * (f * 0.55 + shines(reflect(d, n)) * (0.16 + f) + lip(front, in_ * pixel / gateRadius) * (0.10 + 0.5 * f));
  c += clear_ * lit * (0.5 + 0.5 * cos(vec3(0.0, 2.1, 4.2) + rim * 15.0)) * pow(rim, 3.0) * (1.0 - rim) * 0.5;
  // The next place can carry a shell flush with this one. Allow a depth texel of
  // disagreement between the sampled geometry and the analytic surface on sloping edges.
  float bias = detail > 0.0 ? thin * gateRadius / max(0.1, 1.0 - rim) : 0.0;
  return b < in_ - bias ? next : mix(next, c, cover * (1.0 - gateShut));
}
void main() {
  vec3 c;
  if (seam == 6) c = hull();
  else if (seam == 0 || progress <= 0.0) c = leaving();
  else if (progress >= 1.0) c = frame(tTo, tBloomTo, vUv, to);
  else if (seam > 2) c = meet();
  else {
    c = mix(leaving(), frame(tTo, tBloomTo, vUv, to), smoothstep(0.0, 1.0, progress));
    if (seam == 2) c = mix(c, vec3(1.0, 0.98, 0.94) / outputExposure, pow(sin(progress * 3.14159265), 0.7));
  }
  vec2 q = vUv - 0.5;
  c *= 1.0 - vignette * smoothstep(0.12, 0.62, dot(q, q));
  c += (hash(vUv * 1024.0) - 0.5) * grain * (0.3 + dot(c, vec3(0.333))) * 0.6;
  gl_FragColor = vec4(max(c, 0.0), 1.0);
}`;

const SEAMS: Record<Seam, number> = { cut: 0, mix: 1, white: 2, ring: 3, level: 4, door: 5, hull: 6 };
/** A seam under way: how it looks, and the eyes that are in the next place, which is so much bigger. */
export type Meeting = { seam: Seam; progress: number; gate: Gate; next: THREE.PerspectiveCamera; scale: number };
const target = () => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false });
const gradeUniform = () => ({ exposure: 1, film: 1, bloom: 0, tint: new THREE.Color(1, 1, 1), saturation: 1 });

class Plate {
  readonly color: THREE.WebGLRenderTarget;
  readonly chain = Array.from({ length: LEVELS }, () => target());
  constructor(samples: number) {
    this.color = new THREE.WebGLRenderTarget(1, 1, {
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      samples,
      depthTexture: new THREE.DepthTexture(1, 1, THREE.UnsignedIntType),
      resolveDepthBuffer: false,
    });
  }
  size(w: number, h: number, width = w, height = h) {
    if (this.color.width !== w || this.color.height !== h) {
      this.color.setSize(w, h);
      this.chain.forEach((t, i) => t.setSize(Math.max(2, w >> (i + 1)), Math.max(2, h >> (i + 1))));
    }
    this.color.viewport.set(0, 0, width, height);
    this.chain.forEach((t, i) => t.viewport.set(0, 0, Math.max(2, width >> (i + 1)), Math.max(2, height >> (i + 1))));
  }
  /** Leaves out everything but one part of the next frame drawn here, given as `framed` does. */
  crop(renderer: THREE.WebGLRenderer, part: THREE.Vector4 | null) {
    const { color } = this;
    const {
      viewport: { z: width, w: height },
      scissor,
    } = color;
    color.scissorTest = false;
    if (!part || (part.x <= 0 && part.y <= 0 && part.z >= 1 && part.w >= 1)) return;
    // What it held before would shine through its own bloom.
    renderer.setRenderTarget(color);
    renderer.clear();
    const [x, y] = [Math.floor(part.x * width), Math.floor(part.y * height)];
    scissor.set(x, y, Math.max(1, Math.ceil(part.z * width) - x), Math.max(1, Math.ceil(part.w * height) - y));
    color.scissorTest = true;
  }
  /** Whether the next frame drawn here is needed with its depth, for a seam to cut along. */
  deep(on: boolean) {
    this.color.resolveDepthBuffer = on;
  }
  dispose() {
    this.color.depthTexture?.dispose();
    this.color.dispose();
    for (const t of this.chain) t.dispose();
  }
}

/** Two film plates, their bloom and the seam between them. The result is a scene for the office's own renderer. */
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
    uniforms: { tColor: { value: null }, area: { value: new THREE.Vector4() }, texel: { value: new THREE.Vector2() }, threshold: { value: 1 } },
  });
  private readonly upPass = new THREE.ShaderMaterial({
    vertexShader: vertex,
    fragmentShader: up,
    depthTest: false,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { tColor: { value: null }, area: { value: new THREE.Vector4() }, texel: { value: new THREE.Vector2() }, gain: { value: 1 } },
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
        area: { value: new THREE.Vector4() },
        halo: { value: new THREE.Vector4() },
        detail: { value: 0 },
        tFrom: { value: a.color.texture },
        tTo: { value: b.color.texture },
        tBloomFrom: { value: a.chain[0].texture },
        tBloomTo: { value: b.chain[0].texture },
        zFrom: { value: a.color.depthTexture },
        zTo: { value: b.color.depthTexture },
        progress: { value: 0 },
        seam: { value: 0 },
        time: { value: 0 },
        vignette: { value: 0 },
        grain: { value: 0 },
        split: { value: 0 },
        outputExposure: { value: 1 },
        eye: { value: new THREE.Vector3() },
        across: { value: new THREE.Vector3() },
        upward: { value: new THREE.Vector3() },
        forward: { value: new THREE.Vector3() },
        clipFrom: { value: new THREE.Vector2() },
        clipTo: { value: new THREE.Vector2() },
        scaleTo: { value: 1 },
        gateAt: { value: new THREE.Vector3() },
        gateNormal: { value: new THREE.Vector3() },
        gateGlow: { value: new THREE.Color() },
        gateRadius: { value: 0 },
        gateWidth: { value: 1 },
        gateFill: { value: -1 },
        gateShut: { value: 0 },
        pixel: { value: 0.001 },
        gateHalf: { value: new THREE.Vector2() },
        ebbs: { value: false },
        ebbTo: { value: new THREE.Vector3() },
        ebbFirst: { value: new THREE.Color() },
        ebbLast: { value: new THREE.Color() },
        ebbHeld: { value: new THREE.Color() },
        ebbBeat: { value: 0 },
        ebbReach: { value: 1 },
        ebbLeft: { value: new Array(9).fill(1) },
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
      regionOf(downPass.uniforms.area.value, source);
      downPass.uniforms.texel.value.set(1 / source.width, 1 / source.height);
      downPass.uniforms.threshold.value = i === 0 ? look.bloomThreshold : -1;
      renderer.setRenderTarget(level);
      quad.render(renderer);
      source = level;
    });
    quad.material = upPass;
    for (let i = LEVELS - 1; i > 0; i--) {
      upPass.uniforms.tColor.value = chain[i].texture;
      regionOf(upPass.uniforms.area.value, chain[i]);
      upPass.uniforms.texel.value.set(1 / chain[i].width, 1 / chain[i].height);
      renderer.setRenderTarget(chain[i - 1]);
      quad.render(renderer);
    }
    renderer.setRenderTarget(null);
    renderer.autoClear = autoClear;
  }

  /** `camera` is whose eyes it all is seen through, in the metres of the place being left. */
  compose(from: Look, to: Look | null, camera: THREE.PerspectiveCamera, meeting: Meeting | null, time: number, outputExposure: number, expansion = 0) {
    const u = this.finish.uniforms;
    regionOf(u.area.value, this.plates[0].color);
    regionOf(u.halo.value, this.plates[0].chain[0]);
    u.detail.value = expansion * 0.55;
    const progress = to && meeting ? meeting.progress : 0;
    const mix = (key: 'vignette' | 'grain' | 'split') => from[key] + ((to ?? from)[key] - from[key]) * progress;
    u.seam.value = to && meeting ? SEAMS[meeting.seam] : 0;
    u.progress.value = progress;
    u.time.value = ((time * 24) % 97) | 0;
    u.vignette.value = mix('vignette');
    u.grain.value = mix('grain');
    u.split.value = mix('split') / 1000;
    u.outputExposure.value = outputExposure;
    const tall = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    camera.matrixWorld.extractBasis(u.across.value, u.upward.value, u.forward.value);
    u.across.value.multiplyScalar(tall * camera.aspect);
    u.upward.value.multiplyScalar(tall);
    u.forward.value.negate();
    u.eye.value.setFromMatrixPosition(camera.matrixWorld);
    u.clipFrom.value.set(camera.near, camera.far);
    const { ebb } = from;
    u.ebbs.value = !!ebb;
    if (ebb) {
      u.ebbTo.value.copy(ebb.to);
      u.ebbFirst.value.copy(ebb.glow[0]);
      u.ebbLast.value.copy(ebb.glow[1]);
      u.ebbHeld.value.copy(ebb.held);
      u.ebbBeat.value = ebb.beat;
      u.ebbReach.value = ebb.reach;
      u.ebbLeft.value = ebb.left;
    }
    if (to && meeting) {
      const { next, gate, scale } = meeting;
      u.clipTo.value.set(next.near, next.far);
      u.scaleTo.value = scale;
      u.gateAt.value.copy(gate.at);
      u.gateNormal.value.copy(gate.normal);
      u.gateGlow.value.copy(gate.glow);
      u.gateRadius.value = gate.radius;
      u.gateWidth.value = gate.width;
      u.gateHalf.value.copy(gate.half);
      u.gateFill.value = gate.fill;
      u.gateShut.value = gate.shut;
      u.pixel.value = (2 * tall) / this.plates[0].color.viewport.w;
    }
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

  /** Draws it once where nobody sees it. */
  proof(renderer: THREE.WebGLRenderer) {
    const small = new THREE.WebGLRenderTarget(8, 8, { type: THREE.HalfFloatType, samples: this.plates[0].color.samples });
    renderer.setRenderTarget(small);
    renderer.render(this.scene, this.camera);
    renderer.setRenderTarget(null);
    small.dispose();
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
