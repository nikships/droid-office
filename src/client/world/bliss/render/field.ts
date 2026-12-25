import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { type Detail, INSIDE_GLSL, MAX_DISCS, MAX_SHOVES, RING_GLSL, WHOLE } from './course';

/** The square of hillside the picture of the lists covers, in metres, and its texels a side. */
const SPAN = 150;
const MIDDLE = new THREE.Vector2(1.5, 44);
const TEXELS = 512;

/** `levelOf(p)` for ground, `skyLevel(dir)` for whatever hangs over it, and `ringAt(p)`: 1 where the newest ring has been. */
export const FIELD_GLSL = /* glsl */ `
uniform sampler2D fieldMap;
uniform float fieldLevel;
${RING_GLSL}
float levelOf(vec2 p) {
  float level = fieldLevel + ringAt(p);
  vec2 at = (p - vec2(${MIDDLE.x.toFixed(1)}, ${MIDDLE.y.toFixed(1)})) / ${SPAN.toFixed(1)};
  if (max(abs(at.x), abs(at.y)) < 0.5) {
    vec2 inside = clamp(textureLod(fieldMap, at + 0.5, 0.0).rg, 0.0, 1.0);
    level += inside.x + inside.y;
  }
  return min(level, fieldLevel > ${(WHOLE - 1.5).toFixed(1)} ? ${WHOLE.toFixed(1)} : ${(WHOLE - 1).toFixed(1)});
}
/** Over the horizon the ring climbs, and closes overhead just as the next one starts. */
float skyLevel(vec3 dir) {
  // Straight up is reached last, and before the song stops everything.
  float off = 60.0 + 380.0 * max(dir.y, 0.0);
  return min(${WHOLE.toFixed(1)}, fieldLevel + clamp((ringSince - log(off / 3.0 + 1.0) / 3.9) / 0.09, 0.0, 1.0));
}`;

/** One pixel of blue, as the desk's own picture ends on. */
export const ONE = '#2b6ae0';
const FOUR = ['#2b6ae0', '#46a526', '#f6f9ff', '#ff6a10'];
const SIXTEEN = ['#0b2f94', '#2b6ae0', '#6aa7f5', '#b9dcff', '#0f3d12', '#25751c', '#46a526', '#86cf3c', '#f6f9ff', '#a9b4c6', '#4d5870', '#3a2413', '#ff6a10', '#ffd23e', '#7a4a24', '#d8456b'];
const list = (name: string, colors: readonly string[], shape = (v: number) => v) => {
  const rows = colors.map((hex) => {
    const { r, g, b } = new THREE.Color(hex);
    return `vec3(${[r, g, b].map((v) => shape(v).toFixed(4)).join(', ')})`;
  });
  return `const vec3 ${name}[${colors.length}] = vec3[${colors.length}](${rows.join(', ')});`;
};
/**
 * `inColors(c, level, cell)` is a colour as it looks while the world only has one, four or sixteen of them. Whatever lies
 * between two of the sixteen is a pattern of both, laid in whole `cell`s, so it belongs to the thing it is on and does not swim.
 * `wired` draws lines on the one colour, `early` is a picture as the first games with corners had it, and `plastic` is what
 * everything was made of a few years after that.
 */
export const COLORS_GLSL = /* glsl */ `
${list('FOUR', FOUR)}
${list('SIXTEEN', SIXTEEN)}
${list('ONE', [ONE])}
// As they are compared.
${list('FOUR_SEEN', FOUR, Math.sqrt)}
${list('SIXTEEN_SEEN', SIXTEEN, Math.sqrt)}
float patternAt(vec2 cell) {
  ivec2 p = ivec2(mod(cell, 4.0));
  const float ORDER[16] = float[16](0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0, 3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0);
  return (ORDER[p.y * 4 + p.x] + 0.5) / 16.0 - 0.5;
}
vec3 inColors(vec3 c, float level, vec2 cell) {
  if (level >= 3.5) return c;
  if (level < 1.5) return ONE[0];
  bool few = level < 2.5;
  vec3 want = sqrt(clamp(c, 0.0, 1.0)) + patternAt(cell) * (few ? 0.0 : 0.2);
  int best = 0;
  float least = 1e9;
  for (int i = 0; i < (few ? 4 : 16); i++) {
    vec3 off = (few ? FOUR_SEEN[i] : SIXTEEN_SEEN[i]) - want;
    float far = dot(off * off, vec3(0.7, 1.0, 0.55));
    if (far < least) { least = far; best = i; }
  }
  return few ? FOUR[best] : SIXTEEN[best];
}
const vec3 LINES = vec3(0.78, 0.93, 1.25);
/** Lines this far off, in metres, on something a pixel covers so many metres of. Too fine to tell apart, they are a haze. */
vec3 wired(float off, float pixel, float apart, float level) {
  float line = smoothstep(pixel * 1.5, pixel * 0.5, off);
  float far = smoothstep(0.06, 0.4, pixel / apart);
  return mix(ONE[0], LINES, mix(line, 0.2, far) * step(0.5, level));
}
/** Fifteen steps of each colour and a pattern on the glass to hide it. */
vec3 early(vec3 c) {
  vec3 q = sqrt(clamp(c, 0.0, 1.0)) * 15.0 + patternAt(floor(gl_FragCoord.xy * 0.5));
  q = floor(q + 0.5) / 15.0;
  return q * q;
}
/** While there are only four colours, up there it is blue or white and nothing in between. */
vec3 airy(vec3 c, float level) {
  return level < 2.5 ? mix(FOUR[0], FOUR[2], smoothstep(0.42, 0.72, dot(c, vec3(0.3, 0.55, 0.15)))) : c;
}
/** The bright edge of whatever is being made just now. */
float making(float level) {
  float part = fract(level);
  return part > 0.0 ? smoothstep(0.42, 0.0, abs(part - 0.5)) : 0.0;
}`;

const paint = /* glsl */ `
varying vec2 vUv;
${INSIDE_GLSL}
void main() {
  gl_FragColor = vec4(clamp(insideAt((vUv - 0.5) * ${SPAN.toFixed(1)} + vec2(${MIDDLE.x.toFixed(1)}, ${MIDDLE.y.toFixed(1)})), -40.0, 40.0), 0.0, 1.0);
}`;

export type Field = {
  /** Shared by every material that reads the field. */
  uniforms: Record<'fieldMap' | 'fieldLevel' | 'ringSince' | 'ringFrom', THREE.IUniform> & {
    /** The lit part of the sun's loading bar: from x to x, how far up the hill, and how bright. */
    sunBar: { value: THREE.Vector4 };
  };
  update(renderer: THREE.WebGLRenderer, detail: Detail): void;
  dispose(): void;
};
/** How finished every point of the hill is, for the shaders. The lists are long, so they are drawn into one small picture a frame. */
export function buildField(): Field {
  const target = new THREE.WebGLRenderTarget(TEXELS, TEXELS, { type: THREE.HalfFloatType, format: THREE.RGFormat, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
  const lists = {
    discs: { value: Array.from({ length: MAX_DISCS }, () => new THREE.Vector4()) },
    discCount: { value: 0 },
    shoves: { value: Array.from({ length: MAX_SHOVES }, () => new THREE.Vector4()) },
    gone: { value: Array.from({ length: MAX_SHOVES }, () => 0) },
    shoveCount: { value: 0 },
  };
  const brush = new THREE.ShaderMaterial({
    uniforms: lists,
    depthTest: false,
    depthWrite: false,
    vertexShader: /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
    fragmentShader: paint,
  });
  const quad = new FullScreenQuad(brush);
  const uniforms = { fieldMap: { value: target.texture }, fieldLevel: { value: 0 }, ringSince: { value: 0 }, ringFrom: { value: new THREE.Vector4() }, sunBar: { value: new THREE.Vector4() } };
  return {
    uniforms,
    update(renderer, detail) {
      uniforms.fieldLevel.value = detail.level;
      uniforms.ringSince.value = detail.since;
      uniforms.ringFrom.value.copy(detail.from);
      lists.discs.value = detail.discs;
      lists.discCount.value = detail.discCount;
      lists.shoves.value = detail.shoves;
      lists.gone.value = detail.gone;
      lists.shoveCount.value = detail.shoveCount;
      const before = renderer.getRenderTarget();
      renderer.setRenderTarget(target);
      quad.render(renderer);
      renderer.setRenderTarget(before);
    },
    dispose() {
      target.dispose();
      brush.dispose();
      quad.dispose();
    },
  };
}
