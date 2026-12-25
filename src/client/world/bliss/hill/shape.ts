import * as THREE from 'three';
import { breathe } from '../../concert/turns';

const smooth = (a: number, b: number, x: number) => {
  const k = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return k * k * (3 - 2 * k);
};
const mound = (x: number, z: number, cx: number, cz: number, sx: number, sz: number, turn = 0) => {
  const [c, s] = [Math.cos(turn), Math.sin(turn)];
  const u = ((x - cx) * c + (z - cz) * s) / sx;
  const v = (-(x - cx) * s + (z - cz) * c) / sz;
  return Math.exp(-u * u - v * v);
};

/** Ground height in metres. One long back of a hill, a shoulder that folds in front of it, and rolling country out to blue ridges. */
export function heightAt(x: number, z: number): number {
  const r = Math.hypot(x, z);
  // The crest wanders, so its outline is an S and never an arch.
  const crest = z + 9 * Math.sin(x * 0.043 + 0.2) - 0.16 * x;
  const along = x < -4 ? (x + 4) / 58 : (x + 4) / 33;
  let y = 9.6 * Math.exp(-along * along) * Math.exp(-((crest / (crest > 0 ? 27 : 40)) ** 2));
  y += 3.4 * mound(x, z, 34, 24, 27, 15, 0.42);
  y += 2.2 * mound(x, z, -44, 31, 25, 13, -0.3);
  y += 4.6 * mound(x, z, 66, -52, 44, 24, -0.2);
  y -= 1.7 * mound(x, z, 6, 31, 30, 8, 0.36);
  const near = 1 - smooth(60, 170, r);
  y += near * (0.34 * Math.sin(x * 0.083 + z * 0.031 + 1.1) + 0.24 * Math.sin(z * 0.117 - x * 0.047) + 0.06 * Math.sin(x * 0.41 + 0.9) * Math.sin(z * 0.37));
  if (r < 60) return y;
  const out = smooth(60, 330, r);
  y += out * (7 * Math.sin(x * 0.0121 + 0.8) * Math.sin(z * 0.0103 + 2.1) + 3.2 * Math.sin(x * 0.027 - z * 0.019 + 0.4) - 9);
  if (r < 300) return y;
  const a = Math.atan2(x, -z);
  // Two rings of ridges, each cut by its own slow waves so they overlap like torn paper.
  const ridge = (at: number, wide: number, tall: number, seed: number) =>
    tall * Math.exp(-(((r - at) / wide) ** 2)) * (0.56 + 0.26 * Math.sin(a * 3 + seed) + 0.17 * Math.sin(a * 7 + seed * 2.3) + 0.09 * Math.sin(a * 17 + seed * 4.1) + 0.045 * Math.sin(a * 41 + seed + r * 0.004));
  y += smooth(300, 900, r) * 9 * Math.sin(x * 0.0061 + 0.5) * Math.sin(z * 0.0072 + 1.4);
  return y + ridge(1150, 330, 62, 0.6) + ridge(2100, 480, 150, 2.4) + ridge(3150, 520, 300, 4.4);
}

/** A hill that comes up out of the ground: its middle, how far its foot is from there, and how high it stands now. */
export type Mound = { at: { x: number; z: number }; radius: number; high: number };
/** Metres it lifts the ground at x, z. */
export function liftAt(mound: Mound | undefined, x: number, z: number): number {
  if (!mound || mound.high <= 0) return 0;
  const k = 1 - ((x - mound.at.x) ** 2 + (z - mound.at.z) ** 2) / mound.radius ** 2;
  return k > 0 ? mound.high * k ** 3 : 0;
}

/** A wave going out through the ground: how far its crest has got, how far from the crest to its foot, and how high it is now. */
export type Ripple = { at: { x: number; z: number }; radius: number; wide: number; high: number };
/** Metres it lifts the ground at x, z. */
export function rippleAt(ripple: Ripple | undefined, x: number, z: number): number {
  if (!ripple || ripple.high <= 0) return 0;
  const k = 1 - ((Math.hypot(x - ripple.at.x, z - ripple.at.z) - ripple.radius) / ripple.wide) ** 2;
  return k > 0 ? ripple.high * k ** 3 : 0;
}

/** Even steps near the origin, growing further out. */
function steps(fine: number, reach: number, end: number, growth: number): number[] {
  const out = [0];
  for (let x = 0, d = fine; x < end; ) {
    if (x >= reach) d *= growth;
    x = Math.min(end, x + d);
    out.push(end - x < d * 0.4 ? (x = end) : x);
  }
  return [
    ...out
      .slice(1)
      .reverse()
      .map((x) => -x),
    ...out,
  ];
}

/** Metres either side of the middle that are always drawn, and how many wedges the country around is cut into. */
const HOME = 60;
const WEDGES = 12;
/** The whole country in pieces that share their vertices, so what is behind the camera is never drawn. */
export async function landGeometry(): Promise<THREE.BufferGeometry[]> {
  const line = steps(1.2, 72, 3700, 1.052);
  const n = line.length;
  const position = new Float32Array(n * n * 3);
  const normal = new Float32Array(n * n * 3);
  const up = new THREE.Vector3();
  let k = 0;
  for (const z of line) {
    await breathe();
    for (const x of line) {
      const e = Math.max(0.4, Math.hypot(x, z) * 0.006);
      position.set([x, heightAt(x, z), z], k);
      up.set(heightAt(x - e, z) - heightAt(x + e, z), 2 * e, heightAt(x, z - e) - heightAt(x, z + e)).normalize();
      normal.set([up.x, up.y, up.z], k);
      k += 3;
    }
  }
  const pieces = Array.from({ length: WEDGES + 1 }, () => ({ index: [] as number[], box: new THREE.Box3() }));
  const corner = new THREE.Vector3();
  for (let j = 0; j < n - 1; j++) {
    await breathe();
    for (let i = 0; i < n - 1; i++) {
      const a = j * n + i;
      const [x, z] = [(line[i] + line[i + 1]) / 2, (line[j] + line[j + 1]) / 2];
      const wedge = Math.floor((Math.atan2(z, x) / (Math.PI * 2) + 1) * WEDGES) % WEDGES;
      const { index, box } = pieces[Math.max(Math.abs(x), Math.abs(z)) < HOME ? WEDGES : wedge];
      index.push(a, a + n, a + 1, a + 1, a + n, a + n + 1);
      for (const v of [a, a + 1, a + n, a + n + 1]) box.expandByPoint(corner.fromArray(position, v * 3));
    }
  }
  const [places, normals] = [new THREE.BufferAttribute(position, 3), new THREE.BufferAttribute(normal, 3)];
  return pieces.map(({ index, box }) => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', places);
    geometry.setAttribute('normal', normals);
    geometry.setIndex(index);
    geometry.boundingBox = box;
    geometry.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
    return geometry;
  });
}

/** Metres across the square of ground on which single blades can stand. */
export const PLOT = 460;
const TEXELS = 768;
/** Height in red and the ground's lean in green and blue, for the blades' roots. */
export async function heightTexture(): Promise<THREE.DataTexture> {
  const n = TEXELS;
  const y = new Float32Array(n * n);
  const at = (i: number) => ((i + 0.5) / n - 0.5) * PLOT;
  for (let j = 0; j < n; j++) {
    await breathe();
    for (let i = 0; i < n; i++) y[j * n + i] = heightAt(at(i), at(j));
  }
  const data = new Float32Array(n * n * 4);
  const read = (i: number, j: number) => y[Math.max(0, Math.min(n - 1, j)) * n + Math.max(0, Math.min(n - 1, i))];
  const step = (2 * PLOT) / n;
  for (let j = 0; j < n; j++) {
    await breathe();
    for (let i = 0; i < n; i++) data.set([read(i, j), (read(i - 1, j) - read(i + 1, j)) / step, (read(i, j - 1) - read(i, j + 1)) / step, 1], (j * n + i) * 4);
  }
  const texture = new THREE.DataTexture(data, n, n, THREE.RGBAFormat, THREE.FloatType);
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

/** The same heights for quick work on the processor: the nearest texel, within a few centimetres on this hill. */
export function quickHeight(texture: THREE.DataTexture): (x: number, z: number) => number {
  const data = texture.image.data as Float32Array;
  const texel = (v: number) => Math.max(0, Math.min(TEXELS - 1, Math.floor((v / PLOT + 0.5) * TEXELS)));
  return (x, z) => data[(texel(z) * TEXELS + texel(x)) * 4];
}

/** Tiling noise. Red is broad fBm, green finer, blue speckle and alpha long streaks along x. All centred near 0.5. */
export async function noiseTexture(size = 512): Promise<THREE.DataTexture> {
  const hash = (x: number, y: number, s: number) => {
    let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(s, 1274126177);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  const value = (u: number, v: number, cx: number, cy: number, s: number) => {
    const [x, y] = [u * cx, v * cy];
    const [i, j] = [Math.floor(x), Math.floor(y)];
    const f = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
    const [a, b] = [f(x - i), f(y - j)];
    const g = (p: number, q: number) => hash((i + p) % cx, (j + q) % cy, s);
    return (g(0, 0) * (1 - a) + g(1, 0) * a) * (1 - b) + (g(0, 1) * (1 - a) + g(1, 1) * a) * b;
  };
  const fbm = (u: number, v: number, cx: number, cy: number, octaves: number, s: number) => {
    let [sum, amp, total] = [0, 1, 0];
    for (let o = 0; o < octaves; o++) {
      sum += amp * value(u, v, cx << o, cy << o, s + o);
      total += amp;
      amp *= 0.55;
    }
    return sum / total;
  };
  const data = new Uint8Array(size * size * 4);
  for (let j = 0; j < size; j++) {
    await breathe();
    for (let i = 0; i < size; i++) {
      const [u, v] = [i / size, j / size];
      const spread = (x: number) => Math.max(0, Math.min(255, Math.round((0.5 + (x - 0.5) * 1.5) * 255)));
      data.set([spread(fbm(u, v, 4, 4, 5, 11)), spread(fbm(u, v, 9, 9, 5, 37)), spread(fbm(u, v, 48, 48, 3, 71)), spread(fbm(u, v, 6, 60, 3, 93))], (j * size + i) * 4);
    }
  }
  const texture = new THREE.DataTexture(data, size, size);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}
