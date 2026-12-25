import * as THREE from 'three';
import { breathe } from '../../concert/turns';
import { AROUND, PERIOD, RIVERS, seeded, smooth, toRiver, toWindow, WINDOW, type Random } from './survey';

export type Spot = { s: number; z: number; size: number; turn: number; tint: number };
export type Survey = {
  /** What the land looks like, in sRGB. */
  color: THREE.CanvasTexture;
  /** Red: standing wheat. Green: water. Blue: lamplight at night. */
  data: THREE.CanvasTexture;
  houses: Spot[];
  towers: Spot[];
  trees: Spot[];
  cypresses: Spot[];
  /** Windmills, one to a hilltop. */
  mills: Spot[];
};

const SIZE = 4096;
const DATA = 2048;
type Crop = 'wheat' | 'straw' | 'meadow' | 'orchard' | 'poppy' | 'vine' | 'fallow';
const CROPS: Record<Crop, readonly string[]> = {
  wheat: ['#dba242', '#e3ad4d', '#d1963a', '#e8b65a'],
  straw: ['#ecca82', '#e2ba6c', '#f0d394'],
  meadow: ['#86a04c', '#74954a', '#9bb05a', '#8aa862'],
  orchard: ['#93a357', '#a0a85c'],
  poppy: ['#df5b3f', '#e76a4a'],
  vine: ['#a99a4e', '#b7a659'],
  fallow: ['#b47a4c', '#a86f49'],
};
const pick = <T>(list: readonly T[], random: Random) => list[Math.floor(random() * list.length)];
const wrap = (s: number) => ((((s + AROUND / 2) % AROUND) + AROUND) % AROUND) - AROUND / 2;

/** Paint the whole hull unrolled: patchwork, rivers, lanes and towns, and note where to stand trees and houses. */
export async function paintSurvey(anisotropy: number): Promise<Survey> {
  const random = seeded(214);
  const make = (size: number) => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d', { alpha: false })!;
    ctx.setTransform(size / AROUND, 0, 0, -size / PERIOD, size / 2, size / 2);
    ctx.lineJoin = ctx.lineCap = 'round';
    return { canvas, ctx };
  };
  const color = make(SIZE);
  const data = make(DATA);
  const both = [color.ctx, data.ctx];
  color.ctx.fillStyle = '#c9a052';
  data.ctx.fillStyle = '#000';
  for (const ctx of both) ctx.fillRect(-AROUND / 2, -PERIOD / 2, AROUND, PERIOD);

  const [cols, rows] = [22, 20];
  const [w, h] = [AROUND / cols, PERIOD / rows];
  const jitter = Array.from({ length: cols * rows }, () => [(random() - 0.5) * w * 0.55, (random() - 0.5) * h * 0.5]);
  const corner = (i: number, j: number): [number, number] => {
    const [dx, dy] = jitter[(((j % rows) + rows) % rows) * cols + (((i % cols) + cols) % cols)];
    return [i * w - AROUND / 2 + dx, j * h - PERIOD / 2 + dy];
  };
  const houses: Spot[] = [];
  const towers: Spot[] = [];
  const trees: Spot[] = [];
  const cypresses: Spot[] = [];
  const mills: Spot[] = [];
  const plant = (list: Spot[], s: number, z: number, size: number, clear = 3) => {
    const at = wrap(s);
    if (toRiver(at, z) < clear || toWindow(at) < 6 || Math.abs(at) < 46) return;
    list.push({ s: at, z, size, turn: random() * Math.PI * 2, tint: random() });
  };
  const trace = (ctx: CanvasRenderingContext2D, quad: readonly [number, number][]) => {
    ctx.beginPath();
    for (const p of quad) ctx.lineTo(...p);
    ctx.closePath();
  };
  const between = (a: [number, number], b: [number, number], k: number): [number, number] => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];

  const field = (quad: [number, number][], crop: Crop) => {
    const [a, b, c, d] = quad;
    const base = pick(CROPS[crop], random);
    trace(color.ctx, quad);
    color.ctx.save();
    color.ctx.fillStyle = base;
    color.ctx.fill();
    color.ctx.clip();
    // Drill rows follow the longer side, as a tractor would.
    const long = Math.hypot(b[0] - a[0], b[1] - a[1]) > Math.hypot(d[0] - a[0], d[1] - a[1]);
    const [p, q, r, t] = long ? [a, b, d, c] : [a, d, b, c];
    const span = Math.hypot(r[0] - p[0], r[1] - p[1]);
    const spacing = crop === 'vine' ? 4.2 : crop === 'orchard' ? 8 : 5.5;
    const lines = Math.ceil(span / spacing);
    for (let i = 0; i <= lines; i++) {
      const [from, to] = [between(p, r, i / lines), between(q, t, i / lines)];
      color.ctx.strokeStyle = crop === 'vine' ? 'rgba(78,104,42,.75)' : i % 2 ? 'rgba(255,236,178,.13)' : 'rgba(110,58,30,.13)';
      color.ctx.lineWidth = spacing * (crop === 'vine' ? 0.5 : 0.55);
      color.ctx.beginPath();
      color.ctx.moveTo(...from);
      color.ctx.lineTo(...to);
      color.ctx.stroke();
      if (crop !== 'orchard') continue;
      const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
      for (let k = 6; k < length - 4; k += 9.5) {
        const at = between(from, to, k / length);
        if (i > 0 && i < lines) plant(trees, at[0] + random() - 0.5, at[1] + random() - 0.5, 0.75 + random() * 0.35);
      }
    }
    for (let i = 0; i < 26; i++) {
      const at = between(between(a, b, random()), between(d, c, random()), random());
      const size = 5 + random() * 16;
      const wash = color.ctx.createRadialGradient(...at, 0, ...at, size);
      wash.addColorStop(0, random() < 0.5 ? 'rgba(255,226,150,.16)' : 'rgba(120,62,34,.13)');
      wash.addColorStop(1, 'rgba(200,140,70,0)');
      color.ctx.fillStyle = wash;
      color.ctx.fillRect(at[0] - size, at[1] - size, size * 2, size * 2);
    }
    if (crop === 'wheat' || crop === 'poppy')
      for (let i = 0; i < (crop === 'poppy' ? 420 : 70); i++) {
        // Poppies drift through wheat in loose bands; only in their own field are they everywhere.
        const u = random();
        const v = crop === 'poppy' ? random() : 0.5 + 0.34 * Math.sin(u * 5 + a[0]) + (random() - 0.5) * 0.2;
        const at = between(between(a, b, u), between(d, c, u), Math.max(0, Math.min(1, v)));
        color.ctx.fillStyle = crop === 'poppy' ? pick(['#f0523a', '#c93a2c', '#f7805e', '#8aa04c'], random) : 'rgba(240,82,58,.8)';
        color.ctx.beginPath();
        color.ctx.arc(...at, (crop === 'poppy' ? 0.45 : 0.25) + random() * 0.55, 0, 7);
        color.ctx.fill();
      }
    color.ctx.restore();
    trace(data.ctx, quad);
    data.ctx.fillStyle = crop === 'wheat' ? '#f00' : crop === 'straw' ? '#900' : '#000';
    data.ctx.fill();
  };

  const town = (quad: [number, number][]) => {
    const middle = between(between(quad[0], quad[2], 0.5), between(quad[1], quad[3], 0.5), 0.5);
    const [s0, z0] = middle;
    const reach = 30 + random() * 12;
    trace(color.ctx, quad);
    color.ctx.fillStyle = '#9da858';
    color.ctx.fill();
    color.ctx.fillStyle = '#ead7ad';
    color.ctx.beginPath();
    color.ctx.ellipse(s0, z0, reach * 0.62, reach * 0.7, 0, 0, 7);
    color.ctx.fill();
    const glow = data.ctx.createRadialGradient(s0, z0, 4, s0, z0, reach * 1.25);
    glow.addColorStop(0, '#0000e0');
    glow.addColorStop(0.55, '#000070');
    glow.addColorStop(1, '#000');
    data.ctx.fillStyle = glow;
    data.ctx.fillRect(s0 - reach * 1.4, z0 - reach * 1.4, reach * 2.8, reach * 2.8);
    towers.push({ s: wrap(s0), z: z0, size: 1, turn: random() * 0.6, tint: random() });
    // Houses ring the square in loose streets, thinning towards the fields.
    for (let ring = 0; ring < 4; ring++) {
      const radius = 11 + ring * 7.5;
      const count = Math.floor((radius * 6.28) / (8.4 + ring * 2.4));
      for (let i = 0; i < count; i++) {
        if (random() < 0.12 + ring * 0.12) continue;
        const angle = ((i + random() * 0.3) / count) * Math.PI * 2 + ring;
        const at = { s: wrap(s0 + Math.cos(angle) * radius), z: z0 + Math.sin(angle) * radius };
        if (toRiver(at.s, at.z) < 5 || toWindow(at.s) < 8) continue;
        houses.push({ ...at, size: 0.85 + random() * 0.55, turn: -angle + (random() - 0.5) * 0.25, tint: random() });
      }
    }
    for (let i = 0; i < 12; i++) plant(i % 3 ? trees : cypresses, s0 + (random() - 0.5) * reach * 2.2, z0 + (random() - 0.5) * reach * 2.2, 0.9 + random() * 0.4);
  };

  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++) {
      await breathe();
      const quad = [corner(i, j), corner(i + 1, j), corner(i + 1, j + 1), corner(i, j + 1)] as [number, number][];
      const s = wrap(quad.reduce((sum, p) => sum + p[0], 0) / 4);
      const z = quad.reduce((sum, p) => sum + p[1], 0) / 4;
      const valley = Math.abs(s) < 88;
      const roll = random();
      // The nearest towns sit where a camera on the path looks up and finds them.
      const settled = !valley && toRiver(s, z) > 12 && toWindow(s) > 42 && roll < 0.17;
      if (settled) {
        town(quad);
        continue;
      }
      const choose = (): Crop => {
        const r = random();
        if (valley) return 'wheat';
        return r < 0.32 ? 'wheat' : r < 0.46 ? 'straw' : r < 0.64 ? 'meadow' : r < 0.79 ? 'orchard' : r < 0.87 ? 'poppy' : r < 0.96 ? 'vine' : 'fallow';
      };
      const cuts = valley ? 1 : 1 + Math.floor(random() * 3.4);
      const across = random() < 0.5;
      for (let k = 0; k < cuts; k++) {
        const [a, b, c, d] = quad;
        const [from, to] = [k / cuts, (k + 1) / cuts];
        field(across ? [between(a, b, from), between(a, b, to), between(d, c, to), between(d, c, from)] : [between(a, d, from), between(b, c, from), between(b, c, to), between(a, d, to)], choose());
      }
    }

  await breathe();
  // Hedges and lanes between fields, drawn once for each side of the seam.
  for (let j = 0; j <= rows; j++)
    for (let i = 0; i <= cols; i++)
      for (const [di, dj] of [
        [1, 0],
        [0, 1],
      ]) {
        const [a, b] = [corner(i, j), corner(i + di, j + dj)];
        const near = Math.abs((a[0] + b[0]) / 2) < 62;
        const lane = (i * 7 + j * 3 + di) % 5 === 0;
        if (near) continue;
        const ctx = color.ctx;
        ctx.beginPath();
        ctx.moveTo(...a);
        ctx.lineTo(...b);
        ctx.strokeStyle = lane ? '#ecd9ae' : 'rgba(96,112,52,.9)';
        ctx.lineWidth = lane ? 3.4 : 2.2;
        ctx.stroke();
        const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (j === rows || i === cols) continue;
        for (let k = 4; k < length; k += lane ? 11 : 15) {
          if (random() < (lane ? 0.25 : 0.45)) continue;
          const at = between(a, b, k / length);
          plant(lane ? cypresses : trees, at[0] + (lane ? 3.2 : 0), at[1] + (random() - 0.5) * 3, 0.7 + random() * 0.6);
        }
      }

  for (let i = 0; i < 260 && mills.length < 11; i++) {
    const at = { s: (random() < 0.5 ? -1 : 1) * (random() < 0.6 ? 96 + random() * 150 : 440 + random() * 300), z: (random() - 0.5) * PERIOD };
    const alone = [...towers, ...mills].every((o) => Math.hypot(o.s - at.s, o.z - at.z) > 85);
    if (!alone || toRiver(at.s, at.z) < 16 || toWindow(at.s) < 42) continue;
    mills.push({ ...at, size: 0.9 + random() * 0.3, turn: random() * 1.6 - 0.8, tint: random() });
    color.ctx.fillStyle = '#e6d3a4';
    color.ctx.beginPath();
    color.ctx.arc(at.s, at.z, 7, 0, 7);
    color.ctx.fill();
    data.ctx.fillStyle = '#000';
    data.ctx.beginPath();
    data.ctx.arc(at.s, at.z, 8, 0, 7);
    data.ctx.fill();
  }

  await breathe();
  for (const side of [-1, 1])
    for (const edge of [-1, 1]) {
      // Stone quays hold the land back from the glass, stepping down in terraces.
      for (const [k, tone] of ['#8f9f52', '#d9b468', '#a6ac5c', '#f3e3c3'].entries()) {
        color.ctx.fillStyle = tone;
        const outer = 34 - k * 9;
        const at = side * WINDOW.at + edge * WINDOW.half;
        color.ctx.fillRect(Math.min(at, at + edge * outer), -PERIOD / 2, outer, PERIOD);
        if (k) continue;
        data.ctx.fillStyle = '#000';
        data.ctx.fillRect(Math.min(at, at + edge * outer), -PERIOD / 2, outer, PERIOD);
      }
    }
  const flow = (ctx: CanvasRenderingContext2D, river: (typeof RIVERS)[number], width: number, style: string) => {
    ctx.beginPath();
    for (let z = -PERIOD / 2 - 20; z <= PERIOD / 2 + 20; z += 6) ctx.lineTo(river.at(z), z);
    ctx.strokeStyle = style;
    ctx.lineWidth = width;
    ctx.stroke();
  };
  for (const river of RIVERS) {
    flow(color.ctx, river, river.half * 2 + 16, '#93a552');
    flow(color.ctx, river, river.half * 2 + 7, '#7d964a');
    flow(color.ctx, river, river.half * 2 + 3, '#ecdcb2');
    flow(color.ctx, river, river.half * 2, '#3f93a8');
    flow(data.ctx, river, river.half * 2 + 14, '#000');
    flow(data.ctx, river, river.half * 2, '#0f0');
    for (let z = -PERIOD / 2; z < PERIOD / 2; z += 7) if (random() < 0.42) plant(trees, river.at(z) + (random() < 0.5 ? -1 : 1) * (river.half + 5 + random() * 4), z, 0.7 + random() * 0.7);
  }

  const texture = (canvas: HTMLCanvasElement) => {
    const made = new THREE.CanvasTexture(canvas);
    made.wrapS = made.wrapT = THREE.RepeatWrapping;
    made.anisotropy = anisotropy;
    return made;
  };
  const out = { color: texture(color.canvas), data: texture(data.canvas), houses, towers, trees, cypresses, mills };
  out.color.colorSpace = THREE.SRGBColorSpace;
  return out;
}

/** Four tiling octaves of value noise: red is broad, alpha is fine. */
export async function noiseTexture(size = 256): Promise<THREE.DataTexture> {
  const random = seeded(77);
  const octave = (cells: number) => {
    const lattice = Float32Array.from({ length: cells * cells }, random);
    return (x: number, y: number) => {
      const [u, v] = [(x / size) * cells, (y / size) * cells];
      const [i, j] = [Math.floor(u), Math.floor(v)];
      const [a, b] = [smooth(0, 1, u - i), smooth(0, 1, v - j)];
      const at = (p: number, q: number) => lattice[(q % cells) * cells + (p % cells)];
      return (at(i, j) * (1 - a) + at(i + 1, j) * a) * (1 - b) + (at(i, j + 1) * (1 - a) + at(i + 1, j + 1) * a) * b;
    };
  };
  const [a, b, c, d, e] = [6, 13, 29, 61, 127].map(octave);
  const pixels = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    await breathe();
    for (let x = 0; x < size; x++) {
      const [p, q, r, s, t] = [a(x, y), b(x, y), c(x, y), d(x, y), e(x, y)];
      pixels.set([255 * (p * 0.6 + q * 0.28 + r * 0.12), 255 * (q * 0.6 + r * 0.4), 255 * (r * 0.5 + s * 0.5), 255 * (s * 0.4 + t * 0.6)], (y * size + x) * 4);
    }
  }
  const texture = new THREE.DataTexture(pixels, size, size);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

/** Four cumulus in a row. Red is how much sun reaches the puff, green is how thick it is, alpha is its body. */
export async function cloudTexture(tile = 256): Promise<THREE.DataTexture> {
  const random = seeded(9);
  const width = tile * 4;
  const pixels = new Uint8Array(width * tile * 4);
  const lattice = Float32Array.from({ length: 64 * 64 }, random);
  const value = (x: number, y: number) => {
    const [i, j] = [Math.floor(x), Math.floor(y)];
    const [a, b] = [smooth(0, 1, x - i), smooth(0, 1, y - j)];
    const at = (p: number, q: number) => lattice[(q & 63) * 64 + (p & 63)];
    return (at(i, j) * (1 - a) + at(i + 1, j) * a) * (1 - b) + (at(i, j + 1) * (1 - a) + at(i + 1, j + 1) * a) * b;
  };
  // Billows are round on top and creased between, which plain noise is not.
  const billow = (x: number, y: number) => {
    let sum = 0;
    for (const [scale, share] of [
      [1, 0.5],
      [2.1, 0.27],
      [4.3, 0.15],
      [8.9, 0.08],
    ])
      sum += share * (1 - Math.abs(2 * value(x * scale, y * scale) - 1));
    return sum;
  };
  const heights = new Float32Array(tile * tile);
  for (let n = 0; n < 4; n++) {
    const puffs = Array.from({ length: 15 }, (_, i) => {
      const x = (i / 14 - 0.5) * 1.35;
      return { x, y: -0.3 + (0.44 - x * x * 0.9) * random() * 1.3, r: (0.2 + 0.24 * random()) * (1.1 - Math.abs(x) * 0.7) };
    });
    for (let y = 0; y < tile; y++) {
      await breathe();
      for (let x = 0; x < tile; x++) {
        const [u, v] = [(x / tile) * 2 - 1, (y / tile) * 2 - 1];
        let body = 0;
        for (const p of puffs) body += Math.max(0, 1 - ((u - p.x) ** 2 + (v - p.y) ** 2) / p.r ** 2) ** 2;
        heights[y * tile + x] = 1 - Math.exp(-body * 1.5) - 0.34 * (1 - billow(u * 3.1 + n * 17 + 20, v * 3.1 + 20));
      }
    }
    const at = (x: number, y: number) => heights[Math.max(0, Math.min(tile - 1, y)) * tile + Math.max(0, Math.min(tile - 1, x))];
    for (let y = 0; y < tile; y++)
      for (let x = 0; x < tile; x++) {
        const [u, v] = [(x / tile) * 2 - 1, (y / tile) * 2 - 1];
        const d = at(x, y);
        const edge = 1 - smooth(0.7, 0.98, Math.max(Math.abs(u), Math.abs(v)));
        // Lit from the upper left: how much the cloud falls away in that direction, near and further off.
        const slope = (d - at(x - 3, y + 4)) * 2.4 + (d - at(x - 11, y + 15)) * 1.1;
        const sun = smooth(-0.55, 0.75, slope + 0.55 * (v + 0.25));
        pixels.set([255 * sun, 255 * smooth(0, 0.8, d), 0, 255 * smooth(0.03, 0.42, d) * edge * smooth(-0.72, -0.3, v)], (y * width + n * tile + x) * 4);
      }
  }
  const texture = new THREE.DataTexture(pixels, width, tile);
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}
