import * as THREE from 'three';
import { glyphChunk, GLYPHS } from './glyphs';
import { DARK, paperChunk } from './light';
import { BIT, CELL, DAY, days, FOLDS, FORM, HALF, type Page, SIDE } from './page';

/** Rows beyond the last that is worked out, each further from the one before, so that the paper goes on to the hills. */
const APRON = 12;

const placed = /* glsl */ `
uniform sampler2D tPage; uniform vec3 uNow;
varying vec2 vLocal; varying vec3 vWorld;
void main() {
  vec2 at = clamp(position.xy / ${HALF.toFixed(1)} * 0.5 + 0.5, 0.0, 1.0) * ${(SIDE - 1).toFixed(1)};
  float h = texelFetch(tPage, ivec2(at + 0.5), 0).r;
  float c = cos(uNow.z), s = sin(uNow.z);
  vLocal = position.xy;
  vWorld = vec3(uNow.x + position.x * c - position.y * s, h, uNow.y - position.x * s - position.y * c);
  gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
}`;

function lattice() {
  const line: number[] = [];
  for (let i = -APRON; i < SIDE + APRON; i++) {
    const out = i < 0 ? -i : i >= SIDE ? i - SIDE + 1 : 0;
    const inside = Math.max(0, Math.min(SIDE - 1, i)) * CELL - HALF;
    line.push(inside + Math.sign(inside) * out * 4 * 1.35 ** out);
  }
  const wide = line.length;
  const position = new Float32Array(wide * wide * 3);
  line.forEach((y, j) => line.forEach((x, i) => position.set([x, y, 0], (j * wide + i) * 3)));
  const index = new Uint32Array((wide - 1) ** 2 * 6);
  let n = 0;
  for (let j = 0; j < wide - 1; j++)
    for (let i = 0; i < wide - 1; i++) {
      const a = j * wide + i;
      index.set([a, a + 1, a + wide, a + 1, a + wide + 1, a + wide], n);
      n += 6;
    }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  return geometry;
}

const forms = Object.entries(FORM)
  .map(([name, i]) => `#define ${name.toUpperCase()} ${i}`)
  .join('\n');

/** The page they arrive on, from the bottom line up. It stops where they stand. */
const LINES = ['LOVE YOU STILL', 'HERE', 'ARE', 'YOU', 'AND'];
const text = {
  // For each line, how long it is, and which of its letters is at the owner's left foot.
  lengths: LINES.flatMap((line, i) => [line.length, i ? line.length / 2 : line.length]),
  letters: LINES.flatMap((line) => Array.from({ length: 16 }, (_, i) => (line[i] && line[i] !== ' ' ? GLYPHS.indexOf(line[i]) : 99))),
};

/** What is printed on the sheet in each of its shapes, by where it was folded from. */
const inkChunk = /* glsl */ `
${forms}
#define RED vec3(0.62, 0.035, 0.025)
#define BLUE vec3(0.018, 0.07, 0.25)
#define SKYBLUE vec3(0.12, 0.42, 0.58)
#define GOLD vec3(0.86, 0.43, 0.06)
#define INK vec3(0.035, 0.03, 0.045)
const float TEXT[10] = float[10](${text.lengths.map((n) => n.toFixed(1)).join(', ')});
const int LETTERS[80] = int[80](${text.letters.join(', ')});
uniform float uBeat, uEdges[8], uRun, uTick;
float rule(float x, float wide, float soft) { return 1.0 - smoothstep(wide - soft, wide + soft, abs(x)); }
float dice(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
void over(inout vec4 c, vec3 ink, float a) { c = vec4(mix(c.rgb, ink, a), max(c.a, a)); }
float word(int a, vec2 p) { float d = glyph(a, p); float w = max(fwidth(d), 0.004); return smoothstep(-w, w, d); }
// The colour that is printed here, and how much of the paper it hides, to somebody this far away.
vec4 printed(int form, vec2 p, float soft, float far) {
  vec4 c = vec4(1.0, 1.0, 1.0, 0.0);
  float r = length(p);
  if (form == PLAIN) {
    // It can be read from both ends, like a playing card.
    if (p.y < -4.8) p = vec2(0.0, -9.6) - p;
    // Somebody small stands on the full stop at the end of the last line.
    over(c, SKYBLUE, rule((fract((p.y + 1.6) / 9.0) - 0.5) * 9.0, 0.07, soft) * 0.75);
    over(c, RED, rule(p.x + 46.0, 0.12, soft) * 0.85);
    float row = floor((p.y + 5.2) / 9.0), at = (p.x + (p.y < 3.8 ? 1.6 : 0.0)) / 6.1 + TEXT[int(clamp(floor((p.y + 5.2) / 9.0), 0.0, 4.0)) * 2 + 1];
    float inked = 0.0;
    if (row >= 0.0 && row < 5.0) {
      float n = floor(at);
      vec2 q = vec2(fract(at), (p.y + 5.2 - row * 9.0) / 9.0 * 1.3 - 0.06);
      if (n >= 0.0 && n < TEXT[int(row) * 2]) {
        int which = LETTERS[int(row) * 16 + int(n)];
        if (which < 90) inked = word(which, q);
        over(c, INK, inked * 0.94);
      }
    }
    over(c, INK, 1.0 - smoothstep(1.15 - soft, 1.15 + soft, length(p - vec2(0.0, -0.4))));
    // Up close there is a letter under the big ones, that shows through them. Every third line of it ends in a heart.
    float close = (1.0 - smoothstep(6.0, 11.0, far)) * (1.0 - smoothstep(0.08, 0.16, soft)), line = floor(p.y + 5.2);
    if (close > 0.0 && mod(line, 9.0) < 7.5) {
      float along = mod(p.x / 0.54 + line * 5.0, 16.0), high = (fract(p.y + 5.2) - 0.24) / 0.54;
      int which = LETTERS[int(along)];
      // Held at the edges and not cut off there, or the edge itself would be drawn.
      if (which < 90) over(c, mix(BLUE, vec3(0.95, 0.88, 0.74), inked), word(which, vec2(fract(along), clamp(high, 0.0, 1.0))) * step(abs(high - 0.5), 0.5) * mix(0.85, 0.8, inked) * close);
      vec2 h = vec2(along - 15.0, high - 0.45) / 0.52;
      float lobes = dot(h, h) - 1.0;
      over(c, RED, step(lobes * lobes * lobes, h.x * h.x * h.y * h.y * h.y) * step(mod(line, 3.0), 0.5) * 0.9 * close);
    }
    // Small print along every rule, for whoever is small enough to walk along it.
    vec2 fine = vec2(p.x / 0.82, (fract((p.y + 5.2) / 9.0) * 9.0 - 8.22) / 0.82);
    if (soft < 0.16 && fine.y > 0.0 && fine.y < 1.0) {
      int which = LETTERS[int(mod(floor(fine.x), 16.0))];
      if (which < 90) over(c, RED, word(which, fract(fine)) * 0.85 * (1.0 - smoothstep(0.08, 0.16, soft)));
    }
    // Past the last line are the marks a printer needs: a dot of each colour, crosses to line them up by, and a wedge of greys.
    vec2 dab = vec2((fract(p.x / 10.0) - 0.5) * 10.0, p.y - 45.6);
    float which1 = mod(floor(p.x / 10.0), 4.0), wide1 = length(dab);
    over(c, which1 < 0.5 ? RED : which1 < 1.5 ? GOLD : which1 < 2.5 ? SKYBLUE : BLUE, (1.0 - smoothstep(3.0 - soft, 3.0 + soft, wide1)) * 0.94);
    over(c, INK, max(rule(wide1 - 3.6, 0.07, soft), max(rule(dab.x, 0.05, soft), rule(dab.y, 0.05, soft)) * step(3.6, wide1) * step(wide1, 4.7)) * 0.85);
    over(c, INK, step(abs(p.y - 53.6), 1.9) * (0.1 + 0.85 * floor(fract(p.x / 34.0) * 10.0) / 10.0) * step(0.04, fract(p.x / 3.4)));
    // It has been through the post.
    vec2 q = mat2(0.985, 0.17, -0.17, 0.985) * (p - vec2(29.0, 6.0));
    float rim = max(abs(q.x) - 8.0 + 0.4 * step(0.5, fract(q.y / 1.5)), abs(q.y) - 9.6 + 0.4 * step(0.5, fract(q.x / 1.5)));
    over(c, vec3(0.93, 0.87, 0.74), 1.0 - smoothstep(-soft, soft, rim));
    over(c, SKYBLUE, 1.0 - smoothstep(-soft, soft, max(abs(q.x) - 6.6, abs(q.y) - 8.2)));
    vec2 b = mat2(0.707, 0.707, -0.707, 0.707) * (q - vec2(0.0, 1.0));
    float pill = length(vec2(b.x, max(0.0, abs(b.y) - 2.6))) - 2.3;
    over(c, b.y > 0.0 ? RED : vec3(0.95, 0.9, 0.78), 1.0 - smoothstep(-soft, soft, pill));
    over(c, vec3(0.95, 0.9, 0.78), max(word(34, (q + vec2(4.9, 6.4)) / 2.7 + 0.5), word(29, (q + vec2(3.1, 6.4)) / 2.7 + 0.5)));
    vec2 mark = q - vec2(-9.0, 7.0);
    float ring = length(mark);
    over(c, INK, max(max(rule(ring - 5.6, 0.16, soft), rule(ring - 3.7, 0.1, soft)), step(5.6, ring) * step(mark.x, -1.0) * step(-18.0, mark.x) * step(abs(mark.y), 4.4) * rule((fract((mark.y + 0.5 * sin(mark.x * 1.1)) / 1.7) - 0.5) * 1.7, 0.12, soft)) * 0.6);
  } else if (form == LINEN) {
    // Gingham: two washes that are darker where they cross.
    vec2 g = step(0.5, fract(p / 5.2));
    over(c, mix(vec3(0.72, 0.22, 0.17), RED, g.x * g.y), (g.x + g.y) * 0.46);
  } else if (form == PLEATS) {
    float zag = 3.4 * abs(1.0 - 4.0 * abs(fract(p.x / 26.0 + 1.0) - 0.5));
    float leaf = (p.y + zag - 3.4) / 17.0;
    float side = step(0.5, fract(leaf));
    over(c, side > 0.5 ? vec3(0.72, 0.13, 0.08) : vec3(0.93, 0.62, 0.3), side > 0.5 ? 0.9 : 0.5);
    // The chain it is folded from, a letter to a facet.
    float n = floor(p.x / 6.5);
    vec2 q = vec2(fract(p.x / 6.5), (fract(leaf * 2.0) - 0.2) * 17.0 / 2.0 / 6.5 * 1.25);
    float seed = dice(vec2(n, floor(leaf * 2.0)));
    over(c, side > 0.5 ? vec3(0.95, 0.84, 0.66) : BLUE, word(int(seed * 25.99), q) * 0.86);
  } else if (form == ROTOR) {
    float a = atan(p.x, p.y) / 6.2831853;
    float sector = floor(a * 26.0 + 0.5);
    float off = (a * 26.0 - sector) * r * 6.2831853 / 26.0;
    // A wire from each contact, that jogs to its neighbour on the way out, with the current running along it.
    float jog = (dice(vec2(sector, 3.0)) - 0.5) * 2.4 * smoothstep(17.0, 21.0, r) * smoothstep(26.0, 22.0, r);
    float wire = rule(off - jog, 0.11, soft) * step(14.8, r) * step(r, 34.0);
    float pulse = exp(-6.0 * fract((r - 14.0) / 20.0 - uRun * 1.7 + dice(vec2(sector, 9.0))));
    over(c, BLUE, step(14.6, r) * 0.86 * (1.0 - smoothstep(33.6, 34.0, r)));
    over(c, GOLD, rule(r - 15.6, 0.1, soft) * 0.9);
    over(c, mix(vec3(0.62, 0.32, 0.08), vec3(3.4, 1.9, 0.6), pulse * uTick), wire);
    over(c, RED, smoothstep(34.0, 34.1, r) * step(0.5, fract(a * 13.0 + 0.25)) * 0.88);
  } else if (form == BOOK) {
    over(c, SKYBLUE, rule((fract(p.y / 4.0) - 0.5) * 4.0, 0.05, soft) * 0.75 * step(abs(p.x), 52.0));
    over(c, RED, rule((fract(p.y / 4.0 + 0.33) - 0.5) * 4.0, 0.035, soft) * 0.5);
    float out1 = abs(p.x) - 28.0;
    vec2 cell = vec2(out1 / 11.0, (p.y + 34.0) / 11.0);
    if (cell.x > 0.0 && cell.x < 2.0 && cell.y > 0.0 && cell.y < 6.0) {
      float n = floor(cell.x) + 2.0 * (5.0 - floor(cell.y)) + (p.x > 0.0 ? 12.0 : 0.0);
      vec2 q = fract(cell);
      if (p.x < 0.0) q.x = 1.0 - q.x;
      vec3 tone = mod(n, 3.0) < 0.5 ? RED : mod(n, 3.0) < 1.5 ? BLUE : GOLD;
      over(c, tone, word(int(n + 1.5), q) * 0.92);
    }
  } else if (form == BITS) {
    vec2 cell = floor(p / ${BIT.toFixed(1)} + 0.5), q = fract(p / ${BIT.toFixed(1)} + 0.5);
    float on = step(0.5, dice(cell + floor(uBeat * 2.0)));
    float edge = max(abs(q.x - 0.5), abs(q.y - 0.5));
    bool own = dot(cell, cell) < 0.5;
    over(c, own ? RED : BLUE, (own ? 0.95 : on * 0.9) * step(edge, 0.41));
    over(c, own || on > 0.5 ? vec3(0.95, 0.88, 0.74) : BLUE, own ? 0.0 : word(on > 0.5 ? 27 : 26, (q - 0.5) * 1.5 + 0.5) * 0.92 * step(edge, 0.41));
    over(c, SKYBLUE, (1.0 - step(edge, 0.485)) * 0.8);
  } else if (form == WEEK) {
    for (int i = 0; i < 7; i++) {
      float at = (p.y - uEdges[i]) / max(0.01, uEdges[i + 1] - uEdges[i]);
      if (at < 0.0 || at > 1.0 || abs(p.x) > ${DAY.wide.toFixed(1)}) continue;
      vec2 q = vec2(p.x, (at - 0.5) * ${DAY.long.toFixed(1)});
      bool free = i > 4;
      over(c, free ? RED : vec3(0.93, 0.87, 0.75), free ? 0.9 : 0.4);
      over(c, free ? GOLD : RED, step(0.78, at) * 0.95);
      int which = i == 0 ? 12 : i == 1 ? 19 : i == 2 ? 22 : i == 3 ? 19 : i == 4 ? 5 : 18;
      over(c, free ? vec3(0.96, 0.88, 0.72) : INK, word(which, vec2(q.x / 5.2 + 0.5, (q.y + 0.75) / 5.2 + 0.5)) * 0.94);
      over(c, INK, (1.0 - step(abs(p.x), ${(DAY.wide - 0.12).toFixed(2)})) * 0.7);
    }
    // Down in the valley lies the rest of the year, a week to a row.
    if (abs(p.x) > ${(DAY.wide + 1).toFixed(1)}) {
      vec2 cell = floor(p / 6.5), q = fract(p / 6.5);
      float day = mod(cell.x + 98.0, 7.0), date = mod(day + 7.0 * (cell.y + 40.0), 31.0) + 1.0;
      bool free = day > 4.5;
      float edge = max(abs(q.x - 0.5), abs(q.y - 0.5));
      over(c, free ? vec3(0.74, 0.12, 0.07) : dice(cell) > 0.72 ? vec3(0.86, 0.6, 0.24) : vec3(0.9, 0.83, 0.7), (free ? 0.9 : 0.5) * step(edge, 0.47));
      float tens = floor(date / 10.0), ones = mod(date, 10.0);
      vec2 b = (q - vec2(0.5, 0.47)) * 1.75;
      vec3 number = free ? vec3(0.96, 0.88, 0.72) : BLUE;
      if (tens > 0.5) { over(c, number, word(26 + int(tens), b + vec2(0.82, 0.5)) * 0.9); over(c, number, word(26 + int(ones), b + vec2(0.24, 0.5)) * 0.9); }
      else over(c, number, word(26 + int(ones), b + 0.5) * 0.9);
      over(c, INK, step(0.47, edge) * 0.65);
    }
  } else if (form == FIELD) {
    // Under the day there is another sheet, with the night on it.
    float under = 1.0 - smoothstep(26.8 - soft, 26.8 + soft, r);
    vec2 cell = floor(p / 13.0 + 0.4 * sin(p.yx / 31.0));
    float d = dice(cell), a = d * 6.28;
    vec3 tone = d < 0.25 ? vec3(0.79, 0.5, 0.16) : d < 0.45 ? vec3(0.62, 0.17, 0.1) : d < 0.7 ? vec3(0.2, 0.42, 0.42) : vec3(0.86, 0.74, 0.5);
    over(c, tone, 0.75);
    over(c, tone * 0.5, 0.35 * rule((fract(dot(p, vec2(cos(a), sin(a))) / 1.7) - 0.5) * 1.7, 0.12, soft * 1.5) * (1.0 - smoothstep(0.3, 1.0, soft)));
    vec2 q = p / 2.6, star = floor(q), off = fract(q) - 0.5;
    float big = dice(star + 3.0);
    over(c, vec3(0.012, 0.022, 0.075), under);
    over(c, GOLD, under * step(0.6, big) * (1.0 - smoothstep(0.1 * big, 0.1 * big + soft, length(off + 0.3 * vec2(dice(star) - 0.5, dice(star + 9.0) - 0.5)))));
    over(c, GOLD, under * max(rule(r - 26.0, 0.09, soft), max(rule(r - 13.0, 0.05, soft), rule(r - 19.5, 0.05, soft))) * 0.8);
  }
  return c;
}`;

/** The sheet, as far as anybody can see. */
export function buildGround(page: Page, light: Record<string, THREE.IUniform>, letters: THREE.Texture) {
  const geometry = lattice();
  const uniforms = {
    ...light,
    tGlyph: { value: letters },
    tPage: { value: page.texture },
    uNow: { value: new THREE.Vector3() },
    uBefore: { value: new THREE.Vector3() },
    uForms: { value: new THREE.Vector2() },
    uBeat: { value: 0 },
    uEdges: { value: days(0) },
    /** Current in the wires, and how bright. */
    uRun: { value: 0 },
    uTick: { value: 0 },
  };
  const mesh = new THREE.Mesh(
    geometry,
    new THREE.ShaderMaterial({
      uniforms,
      side: THREE.DoubleSide,
      vertexShader: placed,
      fragmentShader: /* glsl */ `
${paperChunk}
${glyphChunk}
${inkChunk}
uniform sampler2D tPage; uniform vec3 uBefore, uNow; uniform vec2 uForms;
varying vec2 vLocal; varying vec3 vWorld;
float heightAt(vec2 p) { return texture2D(tPage, ((p / ${HALF.toFixed(1)} * 0.5 + 0.5) * ${(SIDE - 1).toFixed(1)} + 0.5) / ${SIDE.toFixed(1)}).r; }
void main() {
  vec2 p = vLocal;
  float h = heightAt(p);
  vec2 e = vec2(${CELL.toFixed(2)}, 0.0);
  float right = heightAt(p + e), left = heightAt(p - e), ahead = heightAt(p + e.yx), behind = heightAt(p - e.yx);
  vec3 slope = vec3(left - right, 2.0 * e.x, behind - ahead);
  float c = cos(uNow.z), s = sin(uNow.z);
  vec3 n = normalize(vec3(slope.x * c - slope.z * s, slope.y, -slope.x * s - slope.z * c));
  // How far the ground stands above what is round it, near and further off: worn on a ridge, dark in a valley.
  float crease = (h * 4.0 - right - left - ahead - behind) * 0.5;
  float wide = 0.0;
  for (int i = 0; i < 8; i++) {
    float a = float(i) * 0.785398;
    wide += heightAt(p + vec2(cos(a), sin(a)) * (i % 2 == 0 ? 2.2 : 4.6));
  }
  float shut = clamp(1.0 - 0.17 * max(0.0, wide / 8.0 - h), 0.32, 1.0);
  float soft = max(length(fwidth(p)) * 0.6, 0.012);
  float k = texture2D(tPage, ((p / ${HALF.toFixed(1)} * 0.5 + 0.5) * ${(SIDE - 1).toFixed(1)} + 0.5) / ${SIDE.toFixed(1)}).g;
  vec3 base = vec3(0.72, 0.635, 0.49);
  float far = length(cameraPosition - vWorld);
  vec4 ink = printed(int(uForms.y + 0.5), p, soft, far);
  if (k < 1.0) {
    float bc = cos(uBefore.z), bs = sin(uBefore.z);
    vec2 d = vWorld.xz - uBefore.xy;
    vec4 was = printed(int(uForms.x + 0.5), vec2(d.x * bc - d.y * bs, -d.x * bs - d.y * bc), soft, far);
    // The print turns over with the leaf it is on.
    float turn = smoothstep(0.3, 0.7, k);
    ink = vec4(mix(was.a > 0.0 ? was.rgb : ink.rgb, ink.a > 0.0 ? ink.rgb : was.rgb, turn), mix(was.a, ink.a, turn));
  }
  // The mill's mark is thinner than the rest of the sheet. Over it somebody has pencilled how all this is to be folded, and put down a cup.
  float mill = abs(length(fract(p / 46.0 + 0.5) * 46.0 - 23.0) - 8.0);
  base *= 1.0 + 0.16 * (1.0 - smoothstep(0.5, 0.8, mill)) + 0.1 * step(0.94, fract(p.x / 3.1)) * smoothstep(0.4, 0.05, soft);
  base = mix(base, ink.rgb, ink.a * 0.97);
  base = mix(base, vec3(0.16, 0.15, 0.17), 0.62 * planned(p, 11.0, soft));
  vec2 cup = p - vec2(-21.0, 24.0);
  float ring = abs(length(cup) - 11.0 - 0.3 * sin(atan(cup.y, cup.x) * 3.0));
  base = mix(base, base * vec3(0.55, 0.36, 0.2), (0.85 * smoothstep(0.75, 0.55, ring) * smoothstep(-0.6, 0.3, sin(atan(cup.y, cup.x) + 2.0)) + 0.2 * step(length(cup), 11.0)) * step(uForms.y, 5.5));
  base = mix(base, vec3(0.88, 0.81, 0.67), smoothstep(0.05, 0.4, crease) * (uForms.y > 4.5 && uForms.y < 5.5 ? 0.12 : 0.4));
  base *= 1.0 - 0.35 * smoothstep(0.05, 0.5, -crease);
  vec3 view = normalize(cameraPosition - vWorld);
  vec3 lit = paper(vWorld, n, view, p, base, shut, 0.0);
  lit += ink.rgb * step(1.0, max(ink.r, ink.g)) * ink.a * 0.5;
  gl_FragColor = vec4(airy(lit, vWorld), 1.0);
}`,
    }),
  );
  const caster = new THREE.Mesh(geometry, new THREE.ShaderMaterial({ uniforms, side: THREE.DoubleSide, vertexShader: placed, fragmentShader: DARK }));
  mesh.frustumCulled = caster.frustumCulled = false;
  return {
    mesh,
    caster,
    uniforms,
    /** After the page has been posed. */
    update(time: number, beat: number) {
      const { now, before, index } = page;
      uniforms.uNow.value.set(now.x, now.z, now.yaw);
      uniforms.uBefore.value.set(before.x, before.z, before.yaw);
      uniforms.uForms.value.set(FORM[FOLDS[Math.max(0, index - 1)].form], FORM[FOLDS[index].form]);
      uniforms.uBeat.value = beat;
      uniforms.uEdges.value = days(time);
    },
  };
}
