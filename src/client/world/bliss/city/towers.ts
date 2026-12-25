import * as THREE from 'three';
import { GLOBE_GLSL, globeUniforms } from './globe';
import { buildShutters, HOURS_GLSL } from './hours';
import { BAY, DOORS, STOREY, towers, type Tower } from './plan';

/** What a face of a tower is, for the shader. */
const FACE = { windows: 0, solid: 1, lobby: 2 } as const;

export type Skyline = { mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> };

class Builder {
  position: number[] = [];
  normal: number[] = [];
  cell: number[] = [];
  about: number[] = [];
  hub: number[] = [];
  index: number[] = [];
  quad(corners: readonly number[][], normal: readonly number[], cells: readonly number[][], face: number, tower: Tower) {
    const at = this.position.length / 3;
    corners.forEach((corner, i) => {
      this.position.push(...corner);
      this.normal.push(...normal);
      this.cell.push(...cells[i]);
      this.about.push(tower.id, face, tower.style, tower.storeys);
      this.hub.push(tower.tiers[0].x, tower.tiers[0].z, tower.late);
    });
    this.index.push(at, at + 1, at + 2, at, at + 2, at + 3);
  }
  /** Four walls and a lid. Walls are counted in bays and storeys, so windows never get cut in half at a corner. */
  block(x: number, z: number, w: number, d: number, from: number, to: number, face: number, tower: Tower) {
    const sides = [
      { n: [0, 0, 1], a: [x - w / 2, z + d / 2], b: [x + w / 2, z + d / 2], long: w },
      { n: [1, 0, 0], a: [x + w / 2, z + d / 2], b: [x + w / 2, z - d / 2], long: d },
      { n: [0, 0, -1], a: [x + w / 2, z - d / 2], b: [x - w / 2, z - d / 2], long: w },
      { n: [-1, 0, 0], a: [x - w / 2, z - d / 2], b: [x - w / 2, z + d / 2], long: d },
    ];
    sides.forEach(({ n, a, b, long }, s) => {
      const u0 = s * 40;
      const u1 = u0 + long / BAY;
      const v0 = from / STOREY;
      const v1 = to / STOREY;
      this.quad(
        [
          [a[0], from, a[1]],
          [b[0], from, b[1]],
          [b[0], to, b[1]],
          [a[0], to, a[1]],
        ],
        n,
        [
          [u0, v0],
          [u1, v0],
          [u1, v1],
          [u0, v1],
        ],
        face,
        tower,
      );
    });
    const [l, r, f, k] = [x - w / 2, x + w / 2, z + d / 2, z - d / 2];
    this.quad(
      [
        [l, to, f],
        [r, to, f],
        [r, to, k],
        [l, to, k],
      ],
      [0, 1, 0],
      [
        [0, to / STOREY],
        [0, to / STOREY],
        [0, to / STOREY],
        [0, to / STOREY],
      ],
      FACE.solid,
      tower,
    );
  }
}

function raise(all: readonly Tower[]): THREE.BufferGeometry {
  const b = new Builder();
  for (const tower of all) {
    const last = tower.tiers.length - 1;
    tower.tiers.forEach(({ x, z, w, d, from, to }, t) => {
      const street = t === 0 ? STOREY * 1.5 : from;
      if (t === 0) b.block(x, z, w - 1.6, d - 1.6, 0, street, FACE.lobby, tower);
      b.block(x, z, w, d, street, to, FACE.windows, tower);
      const lip = tower.style === 2 ? 0.25 : 0.7;
      b.block(x, z, w + lip, d + lip, to, to + (tower.style === 2 ? 0.5 : 1.3), FACE.solid, tower);
      if (!tower.near) return;
      if (tower.style !== 1) {
        const deep = tower.style === 0 ? 0.5 : 0.2;
        const thick = tower.style === 0 ? 0.62 : 0.16;
        for (let s = 0; s <= Math.round(w / BAY); s++) for (const side of [-1, 1]) b.block(x - w / 2 + s * BAY, z + side * (d / 2 + deep / 2), thick, deep, t === 0 ? 0 : from, to + 0.8, FACE.solid, tower);
        for (let s = 0; s <= Math.round(d / BAY); s++) for (const side of [-1, 1]) b.block(x + side * (w / 2 + deep / 2), z - d / 2 + s * BAY, deep, thick, t === 0 ? 0 : from, to + 0.8, FACE.solid, tower);
      } else for (let y = street; y < to - 1; y += STOREY) b.block(x, z, w + 1.1, d + 1.1, y - 0.22, y + 0.22, FACE.solid, tower);
    });
    const { x, z, w, d, to } = tower.tiers[last];
    // Roofs: a plant room, and on some a water tower's drum or a mast.
    b.block(x + w * 0.1, z - d * 0.08, w * 0.42, d * 0.36, to, to + 4.4, FACE.solid, tower);
    if (tower.id % 3 === 0) b.block(x - w * 0.24, z + d * 0.2, 3.4, 3.4, to + 2, to + 6.4, FACE.solid, tower);
    if (tower.id % 5 === 0) {
      b.block(x, z, 0.9, 0.9, to + 4, to + 17, FACE.solid, tower);
      b.block(x, z, 0.35, 0.35, to + 17, to + 27, FACE.solid, tower);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(b.position, 3));
  geometry.setAttribute(
    'normal',
    new THREE.Int8BufferAttribute(
      b.normal.map((n) => n * 127),
      3,
      true,
    ),
  );
  geometry.setAttribute('aCell', new THREE.Float32BufferAttribute(b.cell, 2));
  geometry.setAttribute('aAbout', new THREE.Float32BufferAttribute(b.about, 4));
  geometry.setAttribute('aHub', new THREE.Float32BufferAttribute(b.hub, 3));
  geometry.setIndex(b.index);
  geometry.computeBoundingSphere();
  return geometry;
}

export const HASH_GLSL = /* glsl */ `float hash1(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yzx + 33.33); return fract((p.x + p.y) * p.z); }`;
/** A lit room behind the glass, by parallax alone: walls, a lamp, a picture, a desk, and somebody at it. Metres, looking in along +z. */
export const ROOM_GLSL = /* glsl */ `
${HASH_GLSL}
float slab2(vec2 p, vec2 half1, float r) { vec2 d = abs(p) - half1 + r; return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - r; }
float cover(float d, float px) { return clamp(0.5 - d / px, 0.0, 1.0); }
vec3 candy(float h) {
  return h < 0.2 ? vec3(0.25, 0.56, 0.95) : h < 0.36 ? vec3(0.62, 0.86, 0.2) : h < 0.5 ? vec3(0.9, 0.93, 0.98) : h < 0.64 ? vec3(0.42, 0.86, 0.95) : h < 0.78 ? vec3(0.52, 0.34, 0.86) : h < 0.9 ? vec3(1.0, 0.8, 0.2) : vec3(0.86, 0.26, 0.42);
}
vec3 wallOf(float h) {
  return h < 0.4 ? vec3(1.0, 0.86, 0.6) : h < 0.62 ? vec3(0.98, 0.93, 0.78) : h < 0.78 ? vec3(0.66, 0.84, 0.98) : h < 0.9 ? vec3(0.78, 0.92, 0.66) : vec3(0.98, 0.76, 0.72);
}
vec3 lampOf(float h) { return h < 0.72 ? vec3(1.0, 0.7, 0.31) : h < 0.9 ? vec3(1.0, 0.86, 0.58) : vec3(0.6, 0.82, 1.0); }
// Somebody in the room, facing out over a laptop. 'q' has its feet at the floor under the desk.
// 'glad' puts their arms up, for whoever goes past the window.
void somebody(inout vec3 c, vec2 q, float px, vec4 dice, float beat, vec3 lamp, float glad) {
  vec3 own = candy(dice.y);
  float nod = 0.5 + 0.5 * cos(6.28318 * (beat + dice.z * 0.2));
  nod *= 0.035 * nod;
  nod -= 0.1 * glad * abs(sin(3.14159 * beat + dice.z * 6.0));
  vec2 h = q - vec2(0.05 * sin(beat * 1.5708 + dice.x * 6.0), 1.62 - nod);
  float light = 0.62 + 0.5 * clamp(h.y * 1.4 + 0.5, 0.0, 1.0);
  c = mix(c, own * 0.6 * light * lamp, cover(slab2(q - vec2(0.0, 1.08), vec2(0.3, 0.3), 0.14), px));
  c = mix(c, vec3(0.05, 0.07, 0.12), cover(slab2(q - vec2(0.0, 1.34 - nod), vec2(0.09, 0.08), 0.02), px));
  // At their sides, or up beside their head and waving.
  float wave = 0.16 * sin(6.28318 * beat + dice.x * 6.0) * glad;
  vec2 arm = mix(vec2(abs(q.x) - 0.38, q.y - 1.02), vec2(abs(q.x) - 0.52 - (q.y - 1.4) * (0.22 + wave), q.y - 1.56 + nod), glad);
  c = mix(c, own * mix(0.5, 0.8, glad) * light * lamp, cover(slab2(arm, vec2(0.075, 0.24 + 0.07 * glad), 0.07), px));
  c = mix(c, vec3(0.62, 0.7, 0.8) * light, cover(slab2(h - vec2(0.0, -0.01), vec2(0.4, 0.075), 0.06), px));
  c = mix(c, own * light * lamp, cover(slab2(h, vec2(0.35, 0.215), 0.13), px));
  c = mix(c, vec3(0.018, 0.03, 0.07) + vec3(0.02, 0.05, 0.1) * smoothstep(-0.2, 0.1, -h.y), cover(slab2(h - vec2(0.0, -0.02), vec2(0.27, 0.15), 0.09), px));
  float lid = smoothstep(0.0, 0.05, abs(mod(beat * 0.46 + dice.x * 9.0, 5.0) - 2.0));
  c = mix(c, vec3(1.1, 1.6, 2.0), cover(slab2(vec2(abs(h.x) - 0.115, h.y + 0.01), vec2(0.042, 0.055 * lid + 0.006), 0.04), px));
  c = mix(c, vec3(0.3, 0.35, 0.45), cover(slab2(h - vec2(0.0, 0.25), vec2(0.014, 0.05), 0.01), px));
  c = mix(c, own * 2.0 + 0.4, cover(length(h - vec2(0.0, 0.325)) - 0.045, px));
}
vec3 room(vec3 at, vec3 ray, vec2 size, vec4 dice, vec4 more, float beat, float px, float glad) {
  const float DEEP = 4.6;
  vec3 r = ray / max(ray.z, 0.02);
  vec3 far = vec3(ray.x > 0.0 ? size.x : 0.0, ray.y > 0.0 ? size.y : 0.0, DEEP);
  vec2 t2 = (far.xy - at.xy) / (r.xy + vec2(abs(r.x) < 1e-4 ? 1e-4 : 0.0, abs(r.y) < 1e-4 ? 1e-4 : 0.0));
  float t = min(DEEP, min(t2.x, t2.y));
  vec3 p = at + r * t;
  vec3 wall = wallOf(dice.z);
  vec3 lamp = lampOf(dice.w);
  vec3 hang = vec3(size.x * 0.5, size.y - 0.75, 2.4);
  vec3 to = hang - p;
  vec3 n = t == DEEP ? vec3(0.0, 0.0, -1.0) : t == t2.x ? vec3(-sign(ray.x), 0.0, 0.0) : vec3(0.0, -sign(ray.y), 0.0);
  float fall = (0.3 + 0.9 * max(0.0, dot(n, normalize(to)))) * 4.2 / (2.2 + dot(to, to));
  float corner = smoothstep(0.0, 0.5, min(DEEP - p.z + step(t, DEEP - 1e-3) * 0.0 + float(n.z < -0.5) * 1.0, 1.0)) * 0.3 + 0.7;
  vec3 c = wall;
  if (n.y > 0.5) c = mix(vec3(0.5, 0.3, 0.16), vec3(0.32, 0.36, 0.44), step(0.6, more.x)) * (0.9 + 0.1 * step(0.5, fract(p.x * 2.2)));
  else if (n.y < -0.5) c = vec3(0.95);
  else if (n.z < -0.5) {
    if (more.y < 0.42) {
      // The only grass most of them have: a framed picture.
      vec2 f = p.xy - vec2(size.x * (0.3 + 0.4 * more.z), 1.95);
      float hill = f.y + 0.1 - 0.13 * sin(f.x * 2.2 + more.w * 3.0);
      c = mix(c, vec3(0.94), cover(slab2(f, vec2(0.6, 0.42), 0.02), px));
      c = mix(c, mix(vec3(0.2, 0.62, 0.1), vec3(0.14, 0.42, 0.95), cover(-hill, px)), cover(slab2(f, vec2(0.53, 0.35), 0.01), px));
    } else if (more.y < 0.75) {
      // Shelves of files.
      vec2 f = p.xy - vec2(size.x * 0.5, 0.0);
      float shelf = fract(p.y * 1.65);
      vec3 book = candy(hash1(vec3(floor(p.x * 9.0), floor(p.y * 1.65), more.w * 50.0))) * 0.62;
      c = mix(c, shelf < 0.12 ? vec3(0.42, 0.26, 0.14) : shelf < 0.5 + 0.35 * hash1(vec3(floor(p.x * 9.0), floor(p.y * 1.65), 3.0)) ? book : vec3(0.3, 0.2, 0.13), step(abs(f.x), 1.15) * step(p.y, 2.45));
    } else c = mix(c, wall * 0.72, step(p.y, 1.05));
  }
  c *= fall * lamp * corner;
  // The lamp itself hangs in the middle of the room.
  vec2 shade = (at + r * (hang.z - at.z)).xy - hang.xy;
  c += lamp * 0.35 * exp(-dot(shade, shade) * 5.0);
  c = mix(c, lamp * 2.6 + 0.4, cover(slab2(shade, vec2(0.34, 0.1), 0.08), px));
  c = mix(c, vec3(0.1), cover(slab2(shade - vec2(0.0, 0.42), vec2(0.012, 0.34), 0.004), px));
  if (more.w > 0.55) {
    // A tall plant by the back wall.
    vec2 f = (at + r * (3.4 - at.z)).xy - vec2(more.z > 0.5 ? size.x - 0.5 : 0.5, 0.0);
    float a = atan(f.x, f.y - 0.75);
    float leaf = length(f - vec2(0.0, 0.75)) - (0.35 + 0.55 * pow(abs(cos(a * 4.0 + more.x * 6.0)), 1.5)) * step(-0.2, f.y - 0.7);
    c = mix(c, vec3(0.1, 0.3, 0.08) * lamp * (0.5 + 0.5 * f.y), cover(leaf, px * 1.5));
    c = mix(c, vec3(0.8, 0.82, 0.86) * 0.6 * lamp, cover(slab2(f - vec2(0.0, 0.25), vec2(0.2, 0.25), 0.05), px));
  }
  float place = size.x * (0.36 + 0.28 * more.x);
  vec2 q = (at + r * (1.7 - at.z)).xy - vec2(place, 0.0);
  // Only where there is any of them to see over the desk, because this costs more than the rest of the tower.
  if (dice.x > 0.16 && abs(q.x) < 0.47 + 0.36 * glad + px && abs(q.y - 1.38 - 0.1 * glad) < 0.62 + 0.1 * glad + px) somebody(c, q, px, dice, beat, lamp, glad);
  q = (at + r * (1.25 - at.z)).xy - vec2(place, 0.0);
  if (q.y > 1.25 + px || abs(q.x) > 1.15 + px) return c;
  vec3 wood = mix(vec3(0.62, 0.4, 0.2), vec3(0.85, 0.88, 0.92), step(0.5, more.y)) * lamp;
  c = mix(c, wood * 0.42, cover(slab2(q - vec2(0.0, 0.42), vec2(1.0, 0.42), 0.02), px));
  c = mix(c, wood * 0.95, cover(slab2(q - vec2(0.0, 0.85), vec2(1.08, 0.045), 0.02), px));
  if (dice.x > 0.16) c = mix(c, vec3(0.5, 0.55, 0.62) * lamp, cover(slab2(q - vec2(0.0, 1.03), vec2(0.27, 0.15), 0.03), px));
  c = mix(c, candy(more.x) * 0.8 * lamp, cover(slab2(q - vec2(0.62, 0.98), vec2(0.06, 0.085), 0.02), px));
  return c;
}`;

/** Metres to the furthest window with a room behind it. Beyond that nobody can tell it from a lit pane. */
const ROOMS = 170;

const vertexShader = /* glsl */ `
attribute vec2 aCell;
attribute vec3 aHub;
attribute vec4 aAbout;
varying vec2 vCell;
varying vec3 vAt, vN;
flat varying vec4 vAbout;
flat varying vec3 vHub;
void main() {
  vCell = aCell; vAbout = aAbout; vHub = aHub;
  vAt = position; vN = normal;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;
const fragmentShader = /* glsl */ `
varying vec2 vCell;
varying vec3 vAt, vN;
flat varying vec4 vAbout;
flat varying vec3 vHub;
uniform float uBeat, uDusk, uTown, uStars, uWake;
uniform vec3 uAir, uHigh;
uniform mat3 uGalaxy;
${ROOM_GLSL}
${HOURS_GLSL}
${GLOBE_GLSL}
// The Milky Way and a few stars, in a pane.
vec3 starsIn(vec3 back) {
  vec3 g = uGalaxy * back;
  vec3 q = back * 90.0;
  float star = step(0.985, hash1(floor(q))) * smoothstep(0.4, 0.1, length(fract(q) - 0.5));
  return uStars * smoothstep(0.0, 0.25, back.y) * (vec3(0.34, 0.46, 0.7) * exp(-g.y * g.y * 28.0) * (0.55 + 0.45 * g.x) + vec3(0.9, 0.95, 1.1) * star * 1.4);
}
// 1 while it is lit, a quick fall on its beat, and a last ember in the filament.
float lit(float off) { float since = uBeat - off; return since < 0.0 ? 1.0 : 0.16 * exp(-since * 3.0) + 0.84 * exp(-since * 26.0); }
// Seconds since a window came on, when the evening is only starting: from the far end of the avenue in towards the park.
float woken(float dice) { return uWake - 1.15 * (1.0 - min(1.0, length(vAt.xz - vec2(0.0, -62.0)) / 420.0)) - 0.42 * dice; }
void main() {
  vec3 n = normalize(vN);
  vec3 ray = vAt - cameraPosition;
  float far = length(ray);
  ray /= far;
  int face = int(vAbout.y + 0.5);
  float tower = vAbout.x;
  float own = ownOf(tower);
  vec2 shut = shutOf(tower, n.z > 0.5 ? 0.0 : n.x > 0.5 ? 1.0 : n.z < -0.5 ? 2.0 : 3.0);
  vec3 stone = mix(vec3(0.3, 0.33, 0.42), vec3(0.42, 0.4, 0.42), own);
  if (vAbout.z > 1.5) stone = vec3(0.16, 0.22, 0.32);
  float open1 = clamp(vAt.y / 150.0, 0.0, 1.0);
  vec3 sky = mix(uAir, uHigh, 0.5 + 0.5 * n.y);
  // Dusk still has a bright side; after it there is only the sky.
  float west = max(0.0, dot(n, normalize(vec3(-0.8, 0.25, -0.5))));
  float ownOff = outAt(vHub, tower, vAbout.w, vAt.y / ${STOREY.toFixed(1)});
  vec3 c = stone * (sky * (0.35 + 0.5 * open1) + vec3(1.0, 0.72, 0.42) * uDusk * west * 0.55);
  // Light thrown out by the windows beside it.
  c += stone * vec3(1.0, 0.72, 0.38) * 0.3 * uTown * lit(ownOff) * smoothstep(0.0, 0.4, woken(0.0)) * (1.0 - abs(n.y)) * (face == 1 ? 1.0 : 0.6);
  // The daylight he carries, on every wall that can see it.
  c += stone * dayOn(vAt, n);
  if (face != 1) {
    vec2 cell = floor(vCell);
    vec2 in1 = vCell - cell;
    vec2 wide = fwidth(vCell);
    float px = max(wide.x * ${BAY.toFixed(1)}, wide.y * ${STOREY.toFixed(1)});
    vec4 dice = vec4(hash1(vec3(cell, tower)), hash1(vec3(cell.yx, tower + 0.5)), hash1(vec3(cell + 17.0, tower)), hash1(vec3(cell.yx + 31.0, tower)));
    bool lobby = face == 2;
    vec4 frame = lobby ? vec4(0.04, 0.0, 0.96, 0.9) : vAbout.z < 0.5 ? vec4(0.17, 0.2, 0.83, 0.86) : vAbout.z < 1.5 ? vec4(0.03, 0.22, 0.97, 0.9) : vec4(0.04, 0.05, 0.96, 0.97);
    // Box filtered, so a window two pixels wide neither shimmers nor vanishes.
    vec2 lo = clamp((in1 - frame.xy) / wide + 0.5, 0.0, 1.0);
    vec2 hi = clamp((frame.zw - in1) / wide + 0.5, 0.0, 1.0);
    float glass = lo.x * lo.y * hi.x * hi.y;
    float small = smoothstep(0.35, 1.1, max(wide.x, wide.y));
    glass = mix(glass, (frame.z - frame.x) * (frame.w - frame.y), small);
    float storey = cell.y;
    // Everybody has to get out past the lobbies, so those are last.
    float out1 = lobby ? 12.5 + floor(own * 4.0) * 0.5 : outAt(vHub, tower, vAbout.w, storey);
    float off = out1 + (lobby ? 0.0 : 0.16 * dice.y * dice.y + 0.012 * mod(cell.x, 40.0));
    float home = lobby ? 1.0 : step(0.11, dice.x);
    // A bright line runs up and down a face somebody shuts, and it is dark behind it.
    float ago = lobby ? -1.0 : shutAt(shut, storey, uBeat);
    float swept = shut.x < 0.0 || lobby ? 1.0 : (ago > 0.0 ? exp(-ago * 14.0) : 1.0) * (1.0 + 1.6 * exp(-abs(ago) * 9.0) * step(shut.x, uBeat));
    float woke = woken(dice.z);
    // A lamp jumps up brighter than it stays.
    float on = lit(off) * swept * home * step(0.0, woke) * (1.0 + 1.1 * exp(-max(0.0, woke) * 7.0));
    float mean = lit(out1) * swept * 0.89 * smoothstep(0.0, 0.42, woken(0.0));
    vec4 more = vec4(hash1(vec3(cell + 3.0, tower)), hash1(vec3(cell + 5.0, tower)), hash1(vec3(cell + 7.0, tower)), hash1(vec3(cell + 11.0, tower)));
    vec3 lamp = lampOf(dice.w);
    vec3 inside = wallOf(dice.z) * lamp * (0.42 + 0.55 * in1.y) * 1.15;
    if (lobby) {
      // A lit hall behind the glass, and two pairs of doors on the avenue that everybody comes out of.
      vec3 look1 = ray / max(0.05, -dot(ray, n));
      vec2 hall = vec2(dot(vAt.xz, vec2(n.z, -n.x)), vAt.y) + vec2(dot(look1.xz, vec2(n.z, -n.x)), look1.y) * 5.0;
      float floor1 = smoothstep(0.2, -0.3, hall.y), top = smoothstep(4.6, 5.2, hall.y);
      inside = vec3(1.4, 0.98, 0.52) * (0.6 + 0.5 * exp(-pow(fract(hall.x / 3.4) * 3.4 - 1.7, 2.0) * 1.4) * smoothstep(0.0, 3.0, hall.y));
      inside = mix(mix(inside, vec3(0.5, 0.36, 0.22), floor1), vec3(1.9, 1.5, 0.95), top * step(0.35, fract(hall.x / 1.7)));
      if (n.x * vHub.x < -0.5 && vAt.y < 3.1) {
        float leaf = abs(abs(vAt.z - vHub.y) - ${DOORS.toFixed(1)});
        float open = 1.35 * smoothstep(4.0, 4.5, uBeat);
        float line = max(cover(abs(leaf - open) - 0.05, px), cover(abs(leaf - open - 1.35) - 0.05, px)) * step(leaf, 2.8);
        line = max(line, cover(abs(vAt.y - 3.0) - 0.07, px) * step(leaf, 2.8));
        inside = mix(inside * mix(1.0, 1.7, cover(leaf - open, px)), vec3(0.05, 0.06, 0.09), line);
      }
    }
    else if (px < 0.32 && far < ${ROOMS.toFixed(1)} && on > 0.002) {
      vec3 side = normalize(cross(vec3(0.0, 1.0, 0.0), n));
      vec3 look1 = vec3(dot(ray, side), ray.y, -dot(ray, n));
      vec3 seen = room(vec3(in1.x * ${BAY.toFixed(1)}, in1.y * ${STOREY.toFixed(1)}, 0.0), look1, vec2(${BAY.toFixed(1)}, ${STOREY.toFixed(1)}), dice, more, uBeat, px * 1.3, smoothstep(0.0, 6.0, 40.0 - 14.0 * dice.y - far));
      // Some have a blind half way down.
      if (more.x > 0.74) {
        float blind = step(1.0 - 0.45 * more.y, in1.y);
        seen = mix(seen, lamp * vec3(0.9, 0.84, 0.7) * (0.55 + 0.25 * step(0.35, fract(in1.y * 22.0))), blind);
      }
      inside = mix(seen, inside, max(smoothstep(0.16, 0.32, px), smoothstep(${(ROOMS * 0.7).toFixed(1)}, ${ROOMS.toFixed(1)}, far)));
    }
    inside = mix(inside * on, vec3(1.0, 0.66, 0.31) * 0.85 * mean, lobby ? 0.0 : small);
    vec3 back = reflect(ray, n);
    float fresnel = 0.05 + 0.95 * pow(1.0 - max(0.0, dot(-ray, n)), 5.0);
    vec3 mirrored = mix(uAir, uHigh, smoothstep(-0.05, 0.7, back.y)) * 0.75;
    // No two panes hang quite straight, so whatever they show is broken up between them.
    vec3 bent = normalize(back + vec3(n.z, 0.0, -n.x) * (dice.y - 0.5) * 0.05 + vec3(0.0, (dice.w - 0.5) * 0.04, 0.0));
    if (uDay.b > 0.0) mirrored += globeIn(vAt, bent) * 2.4;
    if (uStars > 0.0) mirrored += starsIn(bent) * 2.0;
    vec3 pane = inside * 1.45 + (mirrored + vec3(0.012, 0.016, 0.03)) * mix(0.16, 1.0, fresnel) * mix(1.0, 0.45, on);
    // A mullion across the bigger windows, and the reveal's shadow.
    float bar = lobby ? 0.0 : cover(abs(in1.x - 0.5) * ${BAY.toFixed(1)} - 0.045, px) * (1.0 - small) * step(vAbout.z, 1.5);
    float reveal = 1.0 - 0.45 * smoothstep(0.09, 0.0, frame.w - in1.y) * (1.0 - small);
    c = mix(c, mix(pane * reveal, c * 0.6, bar), glass);
  }
  float haze = 1.0 - exp(-max(0.0, far - 40.0) / 520.0);
  c = mix(c, uAir * (0.8 + 0.2 * uDusk), haze * 0.72 * exp(-max(0.0, vAt.y - 20.0) / 160.0));
  gl_FragColor = vec4(c, 1.0);
}`;

/**
 * `uWake`, when given, is how many seconds ago the city started to put its lights on. Left out, they are all on.
 * `uGlobe` and `uDay` are where the headliner's globe is and how bright, for its light on the walls and in the glass.
 * They go out again in rings round `uFrom` once `uBeat` gets that far, and at once on any face in `tShut`.
 */
export function buildSkyline(uniforms: Record<string, THREE.IUniform>): Skyline {
  const all = towers();
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uWake: { value: 1e3 },
      uFrom: { value: new THREE.Vector2() },
      tShut: { value: buildShutters().texture },
      ...globeUniforms(),
      uGalaxy: { value: new THREE.Matrix3() },
      ...uniforms,
    },
    vertexShader,
    fragmentShader,
  });
  // Nearest first, so the ones behind are hidden before they are shaded.
  const mesh = new THREE.Mesh(raise([...all].sort((a, b) => b.tiers[0].z - a.tiers[0].z)), material);
  mesh.frustumCulled = false;
  return { mesh };
}
