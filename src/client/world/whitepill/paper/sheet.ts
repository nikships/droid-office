import * as THREE from 'three';
import { breathe } from '../../concert/turns';
import { CIPHER, ROTOR_I } from './enigma';
import { ACROSS, BOOK, CLOUDS, DOWN, FACET, FORMS, type FormName, LAUNDRY, makeForms, NUMERALS, ROTOR, WEEK } from './forms';
import { GLYPHS, glyphChunk, type Lettering } from './glyphs';
import { lightChunk, paperLight, skyChunk } from './light';
import { HELICES, SEQUENCE, STRANDS } from './ubiquitin';
import { washi } from './washi';

const W = ACROSS + 1;
const H = DOWN + 1;
const HINGES = 8;

async function bake() {
  const forms = makeForms();
  const places = new Float32Array(W * H * 4 * FORMS.length);
  const normals = new Uint16Array(W * H * 4 * FORMS.length);
  const p = new THREE.Vector3();
  const du = new THREE.Vector3();
  const dv = new THREE.Vector3();
  const half = THREE.DataUtils.toHalfFloat;
  for (const [layer, name] of FORMS.entries()) {
    const place = forms[name];
    const base = layer * W * H * 4;
    for (let j = 0; j < H; j++) {
      await breathe();
      for (let i = 0; i < W; i++) {
        const o = base + (j * W + i) * 4;
        places[o + 3] = place(i, j, p) ?? 0;
        p.toArray(places, o);
      }
    }
    const span = (a: number, b: number, out: THREE.Vector3) => out.set(places[a] - places[b], places[a + 1] - places[b + 1], places[a + 2] - places[b + 2]);
    for (let j = 0; j < H; j++) {
      await breathe();
      for (let i = 0; i < W; i++) {
        const o = base + (j * W + i) * 4;
        span(i < ACROSS ? o + 4 : o, i ? o - 4 : o, du);
        span(j < DOWN ? o + W * 4 : o, j ? o - W * 4 : o, dv);
        p.crossVectors(dv, du).normalize();
        normals[o] = half(p.x);
        normals[o + 1] = half(p.y);
        normals[o + 2] = half(p.z);
      }
    }
  }
  const pack = (data: Float32Array | Uint16Array, type: THREE.TextureDataType) => {
    const texture = new THREE.DataArrayTexture(data as Float32Array<ArrayBuffer>, W, H, FORMS.length);
    texture.type = type;
    texture.format = THREE.RGBAFormat;
    texture.needsUpdate = true;
    return texture;
  };
  return { places: pack(places, THREE.FloatType), normals: pack(normals, THREE.HalfFloatType) };
}

function grid(stride: number) {
  const geometry = new THREE.BufferGeometry();
  const cells = new Float32Array(W * H * 3);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) cells.set([i, j, 0], (j * W + i) * 3);
  geometry.setAttribute('position', new THREE.BufferAttribute(cells, 3));
  const index = new Uint32Array((ACROSS / stride) * (DOWN / stride) * 6);
  let n = 0;
  for (let j = 0; j < DOWN; j += stride)
    for (let i = 0; i < ACROSS; i += stride) {
      const a = j * W + i;
      const [b, c, d] = [a + stride, a + stride * W, a + stride * W + stride];
      // Diagonals alternate per facet, as they do in a crumpled sheet.
      const even = (Math.floor(i / FACET) + Math.floor(j / FACET)) % 2 === 0;
      index.set(even ? [a, c, d, a, d, b] : [a, c, b, b, c, d], n);
      n += 6;
    }
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  return geometry;
}

const poseChunk = /* glsl */ `
precision highp sampler2DArray;
uniform sampler2DArray tPlaces, tNormals;
uniform ivec2 uForm;
uniform float uTurn, uSpread, uLift, uDent;
uniform vec3 uSweep;
uniform mat4 uHinge[${HINGES * 2}];
const ivec2 LAST = ivec2(${ACROSS}, ${DOWN});
vec4 fetchAt(ivec2 c, int slot, out vec3 n) {
  vec4 p = texelFetch(tPlaces, ivec3(c, uForm[slot]), 0);
  mat4 m = uHinge[slot * ${HINGES} + int(p.w + 0.5)];
  n = mat3(m) * texelFetch(tNormals, ivec3(c, uForm[slot]), 0).xyz;
  return m * vec4(p.xyz, 1.0);
}
float turnAt(ivec2 c) {
  vec2 q = vec2(c) / vec2(LAST);
  float late = clamp(uSweep.x * q.x + uSweep.y * q.y + uSweep.z * length(q - 0.5) * 1.4 + min(uSweep.x, 0.0) * -1.0 + min(uSweep.y, 0.0) * -1.0, 0.0, 1.0);
  float t = clamp(uTurn * (1.0 + uSpread) - uSpread * late, 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}
float grain3(ivec2 c) { return fract(sin(dot(vec2(c), vec2(12.9898, 78.233))) * 43758.5453) - 0.5; }
// Where a corner of the crease pattern is: carried from one object to the next, folding up as it goes.
vec3 corner(ivec2 cell, out vec3 n) {
  ivec2 c = min(cell * ${FACET}, LAST);
  vec3 na, nb;
  vec3 a = fetchAt(c, 0, na).xyz;
  if (uTurn <= 0.0) { n = na; return a; }
  vec3 b = fetchAt(c, 1, nb).xyz;
  float k = turnAt(c);
  float busy = 4.0 * k * (1.0 - k);
  n = normalize(mix(na, nb, k) + 1e-4);
  vec3 p = mix(a, b, k);
  float peak = float((cell.x + cell.y) & 1) * 2.0 - 1.0;
  p += n * peak * 0.10 * busy * uLift;
  p.y += busy * uLift * (0.28 + 0.3 * grain3(cell));
  p.y = max(p.y, mix(a.y, b.y, k) < 0.0 ? -1e4 : 0.012);
  return p;
}
struct Pose { vec3 place; vec3 normal; float facet; float turn; };
Pose pose() {
  ivec2 c = ivec2(position.xy + 0.5);
  Pose o;
  vec3 na, nb;
  o.place = fetchAt(c, 0, na).xyz;
  o.normal = na;
  o.turn = 0.0;
  o.facet = 0.0;
  if (uTurn > 0.0) {
    vec3 b = fetchAt(c, 1, nb).xyz;
    o.turn = turnAt(c);
    o.place = mix(o.place, b, o.turn);
    o.normal = mix(na, nb, o.turn);
    o.facet = smoothstep(0.0, 0.45, 4.0 * o.turn * (1.0 - o.turn)) * min(1.0, uLift);
  }
  if (o.facet > 0.0 || uDent > 0.0) {
    ivec2 cell = min(c / ${FACET}, LAST / ${FACET} - 1);
    vec2 f = (vec2(c) - vec2(cell * ${FACET})) / ${FACET}.0;
    bool even = ((cell.x + cell.y) & 1) == 0;
    ivec2 x = cell + ivec2(1, 0), y = cell + ivec2(0, 1), d = cell + 1;
    ivec2 i0, i1, i2;
    vec3 w;
    if (even) {
      i0 = cell; i2 = d;
      if (f.x > f.y) { i1 = x; w = vec3(1.0 - f.x, f.x - f.y, f.y); }
      else { i1 = y; w = vec3(1.0 - f.y, f.y - f.x, f.x); }
    } else if (f.x + f.y < 1.0) { i0 = cell; i1 = x; i2 = y; w = vec3(1.0 - f.x - f.y, f.x, f.y); }
    else { i0 = d; i1 = y; i2 = x; w = vec3(f.x + f.y - 1.0, 1.0 - f.x, 1.0 - f.y); }
    if (o.facet > 0.0) {
      vec3 n0, n1, n2;
      vec3 flatly = corner(i0, n0) * w.x + corner(i1, n1) * w.y + corner(i2, n2) * w.z;
      o.place = mix(o.place, flatly, o.facet);
    }
    // Only ever outward: the two faces of a thin fold would otherwise pass through each other.
    o.place += o.normal * uDent * (0.5 + grain3(i0) * w.x + grain3(i1) * w.y + grain3(i2) * w.z);
  }
  return o;
}`;

// Pop-up letters are cut out of the page they stand on. The cuts open and close with the fold.
const cutChunk = /* glsl */ `
bool cutAway(vec2 cell, ivec2 form, float turn) {
  float open = (form.x == BOOK ? 1.0 - turn : 0.0) + (form.y == BOOK ? turn : 0.0) + (form.x == SHUT ? 1.0 - turn : 0.0) + (form.y == SHUT ? turn : 0.0);
  if (open < 0.02) return false;
  float lean = cell.y < ${BOOK.top}.0 ? (cell.y - ${BOOK.rise}.0) / ${BOOK.top - BOOK.rise}.0 : 1.0 - max(0.0, cell.y - ${BOOK.top + 8}.0) / ${BOOK.fall - BOOK.top - 8}.0;
  if (lean <= 0.012 || lean > 1.0) return false;
  float x = (cell.x / ${ACROSS}.0 * 2.0 - 1.0) * 1.92 / 1.17;
  float at = clamp(floor(x + 0.5), -1.0, 1.0);
  float d = glyph(int(at) + 1, vec2(0.5 + (x - at) * 1.17 / 1.95, 0.145 + lean * 0.7));
  return d < -0.9 * (1.0 - smoothstep(0.0, 1.0, open));
}`;

const define = Object.fromEntries(FORMS.map((name, i) => [name.replace(/[A-Z]/g, '_$&').toUpperCase(), i]));
const constants = Object.entries(define)
  .map(([name, i]) => `const int ${name} = ${i};`)
  .join('\n');

const inkChunk = /* glsl */ `
uniform int uChain[76];
uniform int uWire[26];
uniform float uTape[12];
uniform float uGlow[12];
uniform float uLamps, uBars;
const vec3 RED = vec3(0.55, 0.030, 0.022);
const vec3 BLUE = vec3(0.028, 0.085, 0.250);
const vec3 GOLD = vec3(0.86, 0.46, 0.09);
const vec3 INK = vec3(0.060, 0.040, 0.075);
float stroke(float d) { return clamp(0.5 + d / max(fwidth(d), 1e-5), 0.0, 1.0); }
float along(vec2 p, vec2 a, vec2 b) { vec2 d = b - a; return length(p - a - d * clamp(dot(p - a, d) / dot(d, d), 0.0, 1.0)); }
vec2 spoke(int k, float r) { float a = 1.5707963 - (float(k) + 0.5) / 26.0 * 6.2831853; return vec2(cos(a), sin(a)) * r; }
// Printed colour in rgb and coverage in a. Light from lamps behind the paper goes to glow.
vec4 ink(int form, vec2 cell, inout vec3 glow) {
  float s = cell.y / 260.0;
  if (form == PROTEIN) {
    float at = cell.x / ${ACROSS}.0 * 75.0 + 0.5;
    int letter = uChain[clamp(int(at), 0, 75)];
    // The ribbon's back is printed too, so the sequence can be read from either side.
    s = cell.y > 280.0 ? (cell.y - 280.0) / 100.0 : s;
    if (letter < 0 || s > 1.0) return vec4(0);
    vec2 p = vec2((fract(at) - 0.5) * 1.8, (0.5 - s) * 1.35) + 0.5;
    return vec4(INK, stroke(glyph(letter, p)) * 0.78);
  }
  if (form == LAUNDRY) {
    if (cell.x <= ${LAUNDRY.shirt}.0) {
      if (s > 1.0) return vec4(INK, 0.24 * step(0.5, fract((cell.y - 260.0) / 5.0)) * step(cell.y, 280.0));
      float x = (s - 0.5) * 1.96, z = cell.x / ${LAUNDRY.shirt}.0 * 2.32 - 1.2;
      float seam = min(abs(abs(x) - 0.058), abs(max(abs(x - 0.5) - 0.18, max(-0.28 - z, z - 0.18 + abs(x - 0.5) * 0.45))));
      float dash = step(0.35, fract((z + x) * 26.0));
      float neck = 1.0 - smoothstep(0.75, 1.0, length(vec2(x, z + 1.12)) / 0.27);
      vec4 tag = vec4(RED, step(abs(x), 0.09) * step(abs(z + 1.27), 0.045));
      vec4 c = vec4(INK, (1.0 - smoothstep(0.003, 0.007, seam)) * dash * 0.4);
      return tag.a > 0.0 ? tag : vec4(c.rgb, max(c.a, neck * 0.35));
    }
    bool one = cell.x >= ${LAUNDRY.first}.0 && cell.x <= ${LAUNDRY.turn}.0;
    if (!one && cell.x < ${LAUNDRY.second}.0) return vec4(0);
    float t = one ? (cell.x - ${LAUNDRY.first}.0) / ${LAUNDRY.turn - LAUNDRY.first}.0 : (cell.x - ${LAUNDRY.second}.0) / ${ACROSS - LAUNDRY.second}.0;
    float bands = min(min(abs(t - 0.215), abs(t - 0.275)), abs(t - 0.335)) - 0.017;
    float tip = 0.885 - t;
    return vec4(abs(t - 0.275) < 0.03 ? BLUE : RED, max(stroke(-bands), stroke(-tip)) * 0.9);
  }
  if (form == ROTOR) {
    if (cell.x <= ${ROTOR.wheel}.0) {
      float at = cell.x / ${ROTOR.wheel}.0 * 26.0;
      int k = int(mod(floor(at), 26.0));
      if (cell.y > 201.0 && cell.y < 261.0) return vec4(k == 0 ? RED : INK, 0.92 * stroke(glyph(k, vec2(fract(at), (cell.y - 201.0) / 60.0))));
      if (cell.y < 52.0 || cell.y > 190.0) return vec4(0);
      float r = mix(0.36, 1.02, (cell.y - 52.0) / 138.0);
      float a = 1.5707963 - at / 26.0 * 6.2831853;
      vec2 p = vec2(cos(a), sin(a)) * r;
      float wire = 1.0, lit = 1.0;
      for (int i = 0; i < 26; i++) {
        float d = along(p, spoke(i, ${ROTOR.contacts}), spoke(uWire[i], ${ROTOR.exits}));
        wire = min(wire, d);
        if (float(i) < uLamps) lit = min(lit, d);
      }
      float pin = length(p - spoke(k, ${ROTOR.contacts})) - 0.058;
      float on = step(float(k), uLamps - 0.5);
      glow += vec3(1.0, 0.50, 0.13) * (exp(-max(pin, 0.0) * 26.0) * on * 1.7 + smoothstep(0.012, 0.004, lit) * 1.1);
      float line = 1.0 - smoothstep(0.0055, 0.0085, wire);
      vec3 colour = mix(BLUE, GOLD, max(on * step(pin, 0.0), step(lit, 0.009)));
      return vec4(colour, max(line * 0.85, stroke(-pin) * 0.9));
    }
    if (cell.x < ${ROTOR.tape}.0 || s > 1.0) return vec4(0);
    float at = (cell.x - ${ROTOR.tape}.0) / ${((ACROSS - ROTOR.tape) / ROTOR.panels).toFixed(1)};
    int panel = clamp(int(at), 0, ${ROTOR.panels - 1});
    if (panel == 4 || panel == 8) return vec4(0);
    int k = panel - (panel > 4 ? 1 : 0) - (panel > 8 ? 1 : 0);
    float roll = fract(uTape[k]);
    vec2 p = vec2((fract(at) - 0.5) * 0.62 + 0.5, (0.5 - s) * 1.5 + 0.5);
    int first = int(uTape[k]) % 26;
    float d = max(glyph(first, p + vec2(0, -1.5 * roll)), glyph((first + 1) % 26, p + vec2(0, 1.5 - 1.5 * roll)));
    float inked = stroke(d);
    glow += vec3(1.0, 0.52, 0.16) * uGlow[k] * (0.8 - 0.4 * length((p - 0.5) * vec2(1.6, 0.8))) * (1.0 - 0.96 * inked);
    return vec4(INK, inked * 0.96);
  }
  if (form == BOOK || form == SHUT) {
    float x = (cell.x / ${ACROSS}.0 * 2.0 - 1.0) * 1.92;
    if (cell.y > ${BOOK.rise}.0 && cell.y < ${BOOK.fall}.0) {
      float at = clamp(floor(x / 1.17 + 0.5), -1.0, 1.0);
      return vec4(at < 0.0 ? RED : at > 0.0 ? GOLD : BLUE, 0.93);
    }
    if (cell.y > ${BOOK.front}.0) return vec4(INK, 0.3 * step(0.55, fract((cell.y - ${BOOK.front}.0) / 4.0)));
    float z = cell.y <= ${BOOK.rise}.0 ? cell.y / ${BOOK.rise}.0 : (cell.y - ${BOOK.fall}.0) / ${BOOK.front - BOOK.fall}.0;
    float row = z * 7.0, side = abs(x);
    float reach = 1.62 - 0.55 * fract(sin(floor(row) * 41.3 + step(0.0, x) * 7.7) * 91.7) * step(4.0, floor(row));
    float line = step(0.42, fract(row)) * step(fract(row), 0.58) * step(0.36, side) * step(side, reach) * step(0.6, row) * step(row, 6.4);
    float words = step(0.16, fract(side * 3.7 + floor(row) * 0.37));
    return vec4(INK, line * words * 0.42);
  }
  if (form == FORTY_TWO) {
    if (s > 1.0) return vec4(0);
    float x = abs(s - 0.5) * 2.0;
    float run = (cell.x > ${NUMERALS.two}.0 ? cell.x - ${NUMERALS.two}.0 : cell.x) / 9.2;
    float bar = stroke(0.25 - abs(fract(run * 0.5) - 0.5)) * step(x, 0.72);
    float hole = stroke(0.052 - length(vec2((fract(run) - 0.5) * 0.36, (x - 0.86) * 0.42)));
    vec4 c = vec4(vec3(0.20, 0.52, 0.33), bar * 0.34 * uBars);
    return hole > 0.0 ? vec4(INK, hole * 0.8 * uBars) : c;
  }
  if (form == WEEK && s <= 1.0) {
    float at = min(cell.x / ${WEEK.cell}.0, 6.999);
    int day = int(at);
    vec2 p = vec2(fract(at), 1.0 - s);
    int letters[7] = int[7](12, 19, 22, 19, 5, 18, 18);
    vec3 colour = day > 4 ? RED : INK;
    float head = stroke(p.y - 0.84);
    float mark = stroke(glyph(letters[day], (p - vec2(0.5, 0.42)) * vec2(${(WEEK.wide / WEEK.tall).toFixed(4)}, 1.0) * 1.22 + 0.5));
    return vec4(mix(colour, day > 4 ? RED : BLUE, head), max(mark, head) * 0.92);
  }
  return vec4(0);
}`;

export type Lamps = { shade: number; open: number };
export type Sheet = Awaited<ReturnType<typeof makeSheet>>;

export async function makeSheet(letters: Lettering) {
  const { places, normals } = await bake();
  const light = paperLight();
  await breathe();
  const fibre = washi();
  const hinges = Array.from({ length: HINGES * 2 }, () => new THREE.Matrix4());
  const structured = (r: number) => [...HELICES, ...STRANDS].some(([from, to]) => r >= from && r <= to);
  const uniforms = {
    ...light.uniforms,
    tPlaces: { value: places },
    tNormals: { value: normals },
    tGlyph: { value: letters.texture },
    tWashi: { value: fibre },
    uForm: { value: new THREE.Vector2() },
    uTurn: { value: 0 },
    uSpread: { value: 0.6 },
    uSweep: { value: new THREE.Vector3(1, 0, 0) },
    uLift: { value: 1 },
    uDent: { value: 0 },
    uCrease: { value: 0 },
    uCloud: { value: 0 },
    uHinge: { value: hinges },
    uOpen: { value: 0 },
    uNight: { value: 0 },
    uChain: { value: [...SEQUENCE].map((a, k) => (structured(k + 1) ? GLYPHS.indexOf(a) : -1)) },
    uWire: { value: [...ROTOR_I].map((a) => a.charCodeAt(0) - 65) },
    uTape: { value: [...CIPHER].map((a) => a.charCodeAt(0) - 65) },
    uGlow: { value: Array.from({ length: 12 }, () => 0) },
    uLamps: { value: 0 },
    uBars: { value: 0 },
  };
  const paper = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms,
    vertexShader: /* glsl */ `
${poseChunk}
varying vec3 vWorld, vNormal;
varying vec2 vCell;
varying float vFacet, vTurn;
void main() {
  Pose p = pose();
  vWorld = p.place;
  vNormal = p.normal;
  vFacet = p.facet;
  vTurn = p.turn;
  vCell = position.xy;
  gl_Position = projectionMatrix * viewMatrix * vec4(p.place, 1.0);
}`,
    fragmentShader: /* glsl */ `
varying vec3 vWorld, vNormal;
varying vec2 vCell;
varying float vFacet, vTurn;
uniform ivec2 uForm;
uniform float uCrease, uCloud;
uniform sampler2D tWashi;
${constants}
${glyphChunk}
${lightChunk}
${skyChunk}
${cutChunk}
${inkChunk}
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float creases(vec2 cell) {
  vec2 q = cell / ${FACET}.0, f = fract(q);
  bool even = mod(floor(q.x) + floor(q.y), 2.0) < 0.5;
  float d = min(min(min(f.x, 1.0 - f.x), min(f.y, 1.0 - f.y)), abs(even ? f.x - f.y : f.x + f.y - 1.0) * 0.7071);
  return d;
}
void main() {
  if (cutAway(vCell, uForm, vTurn)) discard;
  vec3 view = normalize(cameraPosition - vWorld);
  vec3 dx = dFdx(vWorld), dy = dFdy(vWorld);
  vec3 flatly = normalize(cross(dx, dy));
  if (dot(flatly, view) < 0.0) flatly = -flatly;
  vec3 n = normalize(vNormal + 1e-5);
  if (dot(n, flatly) < 0.0) n = -n;
  n = normalize(mix(n, flatly, max(vFacet, 0.18 * (1.0 - uCloud))));

  // Paper laid at a constant scale on the object, whichever way the sheet is stretched there.
  vec3 lie = abs(n);
  vec2 q = lie.y > max(lie.x, lie.z) ? vWorld.xz : lie.x > lie.z ? vWorld.zy : vWorld.xy;
  float near = 1.0 - smoothstep(9.0, 26.0, length(cameraPosition - vWorld));
  float fine = near * (1.0 - uCloud);
  vec2 pulpy = texture2D(tWashi, q * 0.62).rg;
  float strand = pulpy.r * fine, tooth = mix(0.5, pulpy.g, fine);
  float memory = creases(vCell);
  float crease = exp(-memory * memory * 1600.0) * uCrease * (1.0 - uCloud);
  float height = (strand * 0.0011 + tooth * 0.0005) * fine - crease * 0.0035;
  vec3 r1 = cross(dy, n), r2 = cross(n, dx);
  float det = dot(dx, r1);
  vec3 bump = sign(det) * (dFdx(height) * r1 + dFdy(height) * r2);
  vec3 bent = normalize(abs(det) * n - bump);
  n = normalize(mix(n, bent, fine));
  vec2 facet = floor(vCell / ${FACET}.0) ;
  n = normalize(n + (vec3(hash(facet), hash(facet + 7.0), hash(facet + 13.0)) - 0.5) * 0.13 * uCrease * (1.0 - uCloud));

  vec3 glow = vec3(0);
  vec4 before = vTurn < 0.45 ? ink(uForm.x, vCell, glow) * vec4(1, 1, 1, 1.0 - smoothstep(0.0, 0.4, vTurn)) : vec4(0);
  vec4 after = vTurn > 0.55 ? ink(uForm.y, vCell, glow) * vec4(1, 1, 1, smoothstep(0.6, 1.0, vTurn)) : vec4(0);
  vec4 print = vTurn < 0.5 ? before : after;
  if (uForm.y == CLOUDS) print.a = 0.0;
  if (uForm.x == SHUT && uForm.y == BOOK) print = ink(BOOK, vCell, glow);
  glow *= print.a >= 0.0 ? 1.0 - smoothstep(0.0, 0.3, 4.0 * vTurn * (1.0 - vTurn)) : 1.0;

  vec3 pulp = vec3(0.90, 0.815, 0.675) * (0.965 + 0.05 * tooth) + vec3(0.05, 0.045, 0.03) * strand;
  pulp = mix(pulp, vec3(0.93, 0.90, 0.87), uCloud);
  vec3 colour = mix(pulp, print.rgb * (0.9 + 0.16 * tooth), print.a * (1.0 - 0.10 * strand));
  colour *= 1.0 - 0.08 * crease;

  vec3 face = normalize(mix(n, flatly, max(vFacet, 0.2)));
  vec2 sun = sunlight(vWorld, face);
  float open = openSky(vWorld, face);
  float facing = dot(n, uSun);
  float lit = max(facing, 0.0) * sun.x;
  vec3 warm = vec3(1.62, 1.18, 0.74);
  vec3 cool = mix(vec3(0.245, 0.225, 0.290), vec3(0.330, 0.375, 0.440), n.y * 0.5 + 0.5);
  // Washi is thin: a sheet lit from behind glows, and two or three sheets glow less.
  float through = max(-facing, 0.0) * exp(-sun.y * 9.0) * 0.5 + 0.06 * exp(-sun.y * 5.0);
  vec3 bounce = vec3(0.055, 0.12, 0.155) * max(-n.y * 0.5 + 0.5, 0.0) * (1.0 - uCloud);
  vec3 c = colour * (warm * lit + cool * open + bounce) + colour * colour * vec3(1.25, 0.72, 0.34) * through * (1.0 - 0.7 * print.a);
  c += pow(1.0 - max(dot(n, view), 0.0), 4.0) * vec3(0.10, 0.08, 0.06) * open;
  c += glow * mix(vec3(1.0), colour, 0.35);

  if (uCloud > 0.0) {
    vec3 low = normalize(vec3(-0.70, 0.34, -0.42));
    float soft = clamp(dot(n, low) * 0.62 + 0.38, 0.0, 1.0);
    float deep = smoothstep(${CLOUDS.height}.0, ${CLOUDS.height + 24}.0, vWorld.y + dot(vWorld.xz, vWorld.xz) / 60000.0);
    vec3 shade = mix(vec3(0.46, 0.50, 0.66), vec3(0.70, 0.71, 0.78), deep);
    vec3 cloud = mix(shade, vec3(1.16, 1.02, 0.86), soft * soft * (0.45 + 0.55 * deep));
    float rim = pow(1.0 - max(dot(n, view), 0.0), 3.0) * max(dot(-view, low), 0.0);
    cloud += vec3(0.55, 0.38, 0.24) * rim;
    vec3 dusk = mix(vec3(0.030, 0.034, 0.085), vec3(0.30, 0.135, 0.135), soft * soft * (0.3 + 0.7 * deep)) + vec3(0.30, 0.10, 0.06) * rim;
    cloud = mix(cloud, dusk, uNight);
    float away = length(cameraPosition - vWorld);
    vec3 dir = -view;
    cloud = mix(sky(normalize(vec3(dir.x, max(dir.y, 0.015), dir.z))), cloud, exp(-away / 950.0));
    c = mix(c, cloud, uCloud);
  }
  gl_FragColor = vec4(c, 1.0);
}`,
  });
  const caster = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms,
    vertexShader: `${poseChunk}
varying vec2 vCell;
varying float vTurn;
void main() { Pose p = pose(); vCell = position.xy; vTurn = p.turn; gl_Position = projectionMatrix * viewMatrix * vec4(p.place, 1.0); }`,
    fragmentShader: `varying vec2 vCell;
varying float vTurn;
uniform ivec2 uForm;
${constants}
${glyphChunk}
${cutChunk}
void main() { if (cutAway(vCell, uForm, vTurn)) discard; gl_FragColor = vec4(1.0); }`,
  });
  const mesh = new THREE.Mesh(grid(1), paper);
  const shadow = new THREE.Mesh(grid(2), caster);
  const casters = new THREE.Scene();
  casters.add(shadow);
  for (const m of [mesh, shadow]) m.frustumCulled = false;

  return {
    mesh,
    uniforms,
    /** Pose one hinge of an object, whether it is being left, made or held. Call after `turn`. */
    hang(name: FormName, k: number, pose: THREE.Matrix4) {
      const form = FORMS.indexOf(name);
      if (uniforms.uForm.value.x === form) hinges[k].copy(pose);
      if (uniforms.uForm.value.y === form) hinges[HINGES + k].copy(pose);
    },
    /** The sheet is part-way from one object to the next. */
    turn(from: FormName, to: FormName, k: number) {
      const whole = k >= 1;
      uniforms.uForm.value.set(FORMS.indexOf(whole ? to : from), FORMS.indexOf(to));
      uniforms.uTurn.value = whole ? 0 : Math.max(0, k);
      for (const m of hinges) m.identity();
    },
    castShadows: (renderer: THREE.WebGLRenderer) => light.render(renderer, casters),
    dispose() {
      for (const item of [places, normals, fibre, paper, caster, mesh.geometry, shadow.geometry, light]) item.dispose();
    },
  };
}
