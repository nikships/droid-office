import type * as THREE from 'three';
import { PALETTE } from '../act';
import { clamp01 } from '../stage/kit';

type Pen = CanvasRenderingContext2D;
type Random = () => number;
/** Metres from the middle of the drawing: across, up and towards whoever it is drawn for. The last is read by the shader that moves it. */
export type Dot = [x: number, y: number, z: number, part: number];
/**
 * Something solid to be drawn in lights, close enough to touch. `copies` stand all round the owner so that there is one
 * wherever they look, `away` metres off and `high` over the ground.
 */
export type Drawing = { color: THREE.ColorRepresentation; copies: number; away: number; high: number; dots(count: number, random: Random): Dot[] };

type V3 = readonly [number, number, number];

/** Evenly along a line, and a little to every side of it. */
function along(line: readonly V3[], count: number, thick: number, random: Random, part = 0): Dot[] {
  const gone = [0];
  for (let i = 1; i < line.length; i++) gone.push(gone[i - 1] + Math.hypot(...line[i].map((v, n) => v - line[i - 1][n])));
  let at = 1;
  return Array.from({ length: count }, (_, i) => {
    const far = ((i + 0.5) / count) * gone.at(-1)!;
    while (gone[at] < far) at++;
    const k = (far - gone[at - 1]) / (gone[at] - gone[at - 1] || 1);
    const off = () => (random() - 0.5) * 2 * thick;
    return [...line[at].map((v, n) => line[at - 1][n] + (v - line[at - 1][n]) * k + off()), part] as unknown as Dot;
  });
}
/** Several lines, each given as many lights as it is long. */
function lines(all: readonly { line: readonly V3[]; thick: number; part?: number }[], count: number, random: Random): Dot[] {
  const long = all.map(({ line }) => line.reduce((sum, p, i) => (i ? sum + Math.hypot(...p.map((v, n) => v - line[i - 1][n])) : 0), 0));
  const total = long.reduce((sum, l) => sum + l, 0);
  let left = count;
  return all.flatMap(({ line, thick, part }, i) => {
    const share = i === all.length - 1 ? left : Math.min(left, Math.round((long[i] / total) * count));
    left -= share;
    return along(line, share, thick, random, part);
  });
}
const curve = (steps: number, at: (k: number) => V3) => Array.from({ length: steps + 1 }, (_, i) => at(i / steps));
const hoop = (r: number, z: number, y = 0) => curve(48, (k) => [Math.cos(k * Math.PI * 2) * r, y + Math.sin(k * Math.PI * 2) * r, z]);

/** Handwriting, bent round whoever reads it. `half` is how many radians it goes to either side. */
function written(text: string, half: number, away: number) {
  return (count: number, random: Random): Dot[] => {
    const [w, h] = [512, 192];
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const c: Pen = canvas.getContext('2d', { willReadFrequently: true })!;
    c.fillStyle = c.strokeStyle = '#fff';
    c.font = 'italic 150px "Snell Roundhand", "Brush Script MT", Georgia, serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.lineWidth = 5;
    const wide = c.measureText(text).width;
    c.translate(w / 2, h / 2);
    c.scale((w * 0.94) / wide, (w * 0.94) / wide);
    c.fillText(text, 0, 0);
    c.strokeText(text, 0, 0);
    const { data } = c.getImageData(0, 0, w, h);
    const ink: number[] = [];
    for (let x = 0; x < w; x++) for (let y = 0; y < h; y++) if (data[(y * w + x) * 4 + 3] > 110) ink.push(y * w + x);
    return Array.from({ length: count }, (_, n) => {
      const i = ink[Math.floor(((n + random()) / count) * ink.length)];
      const a = (((i % w) + random()) / w) * 2 - 1;
      const y = (0.5 - (Math.floor(i / w) + random()) / h) * 2 * half * away * (h / w);
      const r = away + (random() - 0.5) * 0.12;
      return [Math.sin(a * half) * r, y, away - Math.cos(a * half) * r, a];
    });
  };
}

/** The leg, the heel and the foot of a sock, as stripes round it and a seam down each side. */
function sock(x: number, part: number) {
  const [leg, bend, foot] = [0.8, 0.4, 0.42];
  const path = curve(30, (k): V3 => {
    const far = k * (leg + bend + foot);
    const a = clamp01((far - leg) / bend) * (Math.PI / 2);
    const r = (bend / Math.PI) * 2;
    return [r * (1 - Math.cos(a)) + Math.max(0, far - leg - bend), 0.66 - Math.min(far, leg) - r * Math.sin(a), 0];
  });
  const rims = path.map(([px, py], i) => {
    const [ax, ay] = path[Math.max(0, i - 1)];
    const [bx, by] = path[Math.min(path.length - 1, i + 1)];
    const long = Math.hypot(bx - ax, by - ay);
    const r = i < 3 ? 0.225 : i > 27 ? 0.17 - 0.06 * (i - 28) : 0.195;
    // Round the heel the stripes fan out from the instep.
    return { px, py, nx: (-(by - ay) / long) * r, ny: ((bx - ax) / long) * r, r };
  });
  const round = (a: number) => rims.map(({ px, py, nx, ny, r }): V3 => [x + px + nx * Math.cos(a), py + ny * Math.cos(a), Math.sin(a) * r * 0.85]);
  const stripes = rims
    .filter((_, i) => i < 3 || i % 2 === 0)
    .map(({ px, py, nx, ny, r }) => ({ line: curve(20, (k): V3 => [x + px + nx * Math.cos(k * Math.PI * 2), py + ny * Math.cos(k * Math.PI * 2), Math.sin(k * Math.PI * 2) * r * 0.85]), thick: 0.006, part }));
  return [...stripes, ...[0, Math.PI, 0, Math.PI].map((a) => ({ line: round(a), thick: 0.012, part }))];
}

/** Rain: seventy coins, each as many lights as make a rim and a pill. Where they are is `coinAt`. */
export const COINS = 72;
const COIN = 0.23;

const PEAK = { high: 3.9, wide: 1.55, out: 4.1 };
const bell = (r: number) => 0.12 + PEAK.high * Math.exp(-((r / PEAK.wide) ** 2));

const DRAWN = {
  /** Wide open, and watching them. */
  eye: {
    color: '#ff4326',
    copies: 3,
    away: 3.7,
    high: 1.75,
    dots(count, random) {
      const bulge = (x: number, y: number) => 0.55 * Math.sqrt(Math.max(0, 1 - (x * x) / 1.9 - y * y));
      const lid = (up: number) => curve(40, (k): V3 => [(k * 2 - 1) * 1.36, up * 0.74 * (1 - (k * 2 - 1) ** 2), bulge((k * 2 - 1) * 1.36, 0)]);
      const spokes = Array.from({ length: 22 }, (_, i) => {
        const a = (i / 22) * Math.PI * 2;
        return { line: curve(4, (k): V3 => [Math.cos(a) * (0.24 + 0.22 * k), Math.sin(a) * (0.24 + 0.22 * k), 0.66 - 0.1 * k]), thick: 0.008, part: 1 };
      });
      const shape = [
        { line: lid(1), thick: 0.022 },
        { line: lid(1.1), thick: 0.02 },
        { line: lid(-1), thick: 0.022 },
        { line: hoop(0.5, 0.56), thick: 0.016, part: 1 },
        { line: hoop(0.47, 0.57), thick: 0.016, part: 1 },
        ...spokes,
        ...[0.05, 0.1, 0.15, 0.19].map((r) => ({ line: hoop(r, 0.72), thick: 0.02, part: 1 })),
      ];
      return lines(shape, count, random);
    },
  },
  /** A pair of them, as big as the owner, that will not keep still. */
  socks: { color: '#ffb35c', copies: 3, away: 3.1, high: 1.35, dots: (count, random) => lines([...sock(-0.85, 0), ...sock(0.2, 1)], count, random) },
  end: { color: '#ff8a5c', copies: 3, away: 3.6, high: 2.72, dots: written('The End', 0.6, 3.6) },
  start: { color: '#fff0c4', copies: 3, away: 3.6, high: 2.72, dots: written('The Start', 0.66, 3.6) },
  coins: {
    color: PALETTE.gold,
    copies: 1,
    away: 0,
    high: 0,
    dots(count, random) {
      return Array.from({ length: count }, (_, i): Dot => {
        const a = random() * Math.PI * 2;
        const r = random() < 0.72 ? COIN * (0.94 + 0.12 * random()) : COIN * 0.42 * Math.sqrt(random());
        return [Math.cos(a) * r, Math.sin(a) * r, 0, i % COINS];
      });
    },
  },
  /** The curve as a hill of light. The headliner stands under the top of it. */
  bell: {
    color: '#ffe2a0',
    copies: 2,
    away: 6.2,
    high: 0,
    dots(count, random) {
      const ribs = Array.from({ length: 14 }, (_, i) => {
        const a = (i / 14) * Math.PI * 2;
        return {
          line: curve(44, (k): V3 => {
            const r = 0.25 + (PEAK.out - 0.25) * k;
            return [Math.sin(a) * r, bell(r), Math.cos(a) * r];
          }),
          thick: 0.018,
        };
      });
      const hoops = [0.55, 0.95, 1.35, 1.8, 2.5, 3.9].map((r) => ({ line: curve(60, (k): V3 => [Math.sin(k * Math.PI * 2) * r, bell(r), Math.cos(k * Math.PI * 2) * r]), thick: 0.018 }));
      return lines([...ribs, ...hoops], count, random);
    },
  },
} satisfies Record<string, Drawing>;

type Name = keyof typeof DRAWN;
export const DRAWINGS: readonly Drawing[] = Object.values(DRAWN);
export const ROW = Object.fromEntries(Object.keys(DRAWN).map((name, i) => [name, i])) as Record<Name, number>;

/** Coins fall this fast, from this high, and out to this far round the owner. */
export const FALL = { speed: 1.5, high: 6.4, near: 1, far: 5.4 };
