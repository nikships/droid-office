import * as THREE from 'three';
import { breathe } from '../../concert/turns';

const FAR = 1e20;
const COLUMNS = 8;
const ROWS = 5;
const CELL = 256;
/** Pixels of distance either side of the outline that the texture can express. */
const REACH = 32;
export const GLYPHS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

// Felzenszwalb and Huttenlocher's linear-time squared distance transform, one row at a time.
function transform(grid: Float64Array, offset: number, stride: number, length: number, f: Float64Array, v: Int32Array, z: Float64Array) {
  for (let q = 0; q < length; q++) f[q] = grid[offset + q * stride];
  let k = 0;
  v[0] = 0;
  z[0] = -FAR;
  z[1] = FAR;
  for (let q = 1; q < length; q++) {
    let s: number;
    do {
      const r = v[k];
      s = (f[q] - f[r] + q * q - r * r) / (q - r) / 2;
    } while (s <= z[k] && --k > -1);
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = FAR;
  }
  k = 0;
  for (let q = 0; q < length; q++) {
    while (z[k + 1] < q) k++;
    const r = v[k];
    grid[offset + q * stride] = f[r] + (q - r) * (q - r);
  }
}

/** Signed distance to the outline of whatever a canvas draws, in pixels, positive inside. */
export async function distances(ctx: CanvasRenderingContext2D): Promise<Float32Array> {
  const { width: w, height: h } = ctx.canvas;
  await breathe();
  const { data } = ctx.getImageData(0, 0, w, h);
  await breathe();
  const outer = new Float64Array(w * h);
  const inner = new Float64Array(w * h);
  for (let i = 0; i < w * h; i++) {
    if (i % (w * 64) === 0) await breathe();
    const a = data[i * 4 + 3] / 255;
    outer[i] = a === 1 ? 0 : a === 0 ? FAR : Math.max(0, 0.5 - a) ** 2;
    inner[i] = a === 1 ? FAR : a === 0 ? 0 : Math.max(0, a - 0.5) ** 2;
  }
  const size = Math.max(w, h);
  const f = new Float64Array(size);
  const v = new Int32Array(size);
  const z = new Float64Array(size + 1);
  for (const grid of [outer, inner]) {
    for (let x = 0; x < w; x++) {
      if (x % 32 === 0) await breathe();
      transform(grid, x, w, h, f, v, z);
    }
    for (let y = 0; y < h; y++) {
      if (y % 32 === 0) await breathe();
      transform(grid, y * w, 1, w, f, v, z);
    }
  }
  const field = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    if (i % (w * 64) === 0) await breathe();
    field[i] = Math.sqrt(inner[i]) - Math.sqrt(outer[i]);
  }
  await breathe();
  return field;
}

/** Pack distances into a texture whose 0.5 is the outline. Rows are flipped so v points up. */
export async function distanceTexture(field: Float32Array, w: number, h: number, reach: number): Promise<THREE.DataTexture> {
  const bytes = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    if (y % 32 === 0) await breathe();
    for (let x = 0; x < w; x++) bytes[(h - 1 - y) * w + x] = Math.max(0, Math.min(255, 127.5 + (field[y * w + x] / reach) * 127.5));
  }
  const texture = new THREE.DataTexture(bytes, w, h, THREE.RedFormat);
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  return texture;
}

let face: Promise<string> | null = null;
/** The office's own typeface, which the preview stage has no stylesheet for. */
export function typeface(): Promise<string> {
  face ??= (async () => {
    const loaded = await new FontFace('Whitepill Geist', "url('/fonts/Geist-Variable.woff2')", { weight: '100 900' }).load();
    document.fonts.add(loaded);
    return "'Whitepill Geist'";
  })();
  return face;
}

/** Shapes to be cut out, each drawn in a square from 0 to 1. They have the places after the last digit. */
const CUTOUTS: readonly string[] = [
  'M.33 .09C.4 .17 .6 .17 .67 .09L.86 .17L.985 .4L.83 .5L.755 .4L.755 .93L.245 .93L.245 .4L.17 .5L.015 .4L.14 .17Z',
  'M.3 .05L.62 .05L.62 .5C.62 .56 .66 .6 .72 .63L.86 .7C.97 .76 .95 .93 .8 .95L.58 .95C.5 .95 .43 .92 .37 .87C.31 .82 .3 .76 .3 .68Z',
  'M.16 .72A.13 .13 0 0 1 .14 .47A.17 .17 0 0 1 .36 .33A.2 .2 0 0 1 .7 .34A.15 .15 0 0 1 .86 .49A.12 .12 0 0 1 .85 .72Z',
  'M.5 .03L.625 .345L.965 .37L.705 .59L.79 .925L.5 .74L.21 .925L.295 .59L.035 .37L.375 .345Z',
];
export const SHIRT = GLYPHS.length;
export const SOCK = SHIRT + 1;
export const CLOUD = SHIRT + 2;
export const STAR = SHIRT + 3;

export type Lettering = { texture: THREE.DataTexture; dispose(): void };
/** One bold capital or digit per cell, as distances, so ink and cut edges stay sharp at any size. */
export async function lettering(): Promise<Lettering> {
  const family = await typeface();
  const canvas = document.createElement('canvas');
  canvas.width = COLUMNS * CELL;
  canvas.height = ROWS * CELL;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.font = `800 ${CELL * 0.98}px ${family}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  for (const [i, glyph] of [...GLYPHS].entries()) ctx.fillText(glyph, ((i % COLUMNS) + 0.5) * CELL, (Math.floor(i / COLUMNS) + 0.85) * CELL);
  for (const [i, outline] of CUTOUTS.entries()) {
    const n = GLYPHS.length + i;
    ctx.setTransform(CELL, 0, 0, CELL, (n % COLUMNS) * CELL, Math.floor(n / COLUMNS) * CELL);
    ctx.fill(new Path2D(outline));
  }
  ctx.resetTransform();
  const texture = await distanceTexture(await distances(ctx), canvas.width, canvas.height, REACH);
  return { texture, dispose: () => texture.dispose() };
}

/** GLSL `glyph(index, p)`: signed distance in cell units, positive inside. p runs 0 to 1 across the cell, y up. */
export const glyphChunk = /* glsl */ `
uniform sampler2D tGlyph;
float glyph(int index, vec2 p) {
  vec2 q = clamp(p, 0.02, 0.98);
  vec2 cell = vec2(float(index % ${COLUMNS}), float(${ROWS - 1} - index / ${COLUMNS}));
  float d = textureLod(tGlyph, (cell + q) / vec2(${COLUMNS}.0, ${ROWS}.0), 0.0).r - 0.5;
  return d * ${((2 * REACH) / CELL).toFixed(4)} - length(p - q);
}`;
