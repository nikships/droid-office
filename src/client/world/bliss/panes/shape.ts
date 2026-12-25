import * as THREE from 'three';
import { breathe } from '../../concert/turns';

/** What a vertex belongs to. The shader paints by it. */
export const PART = { frame: 0, title: 1, close: 2, button: 3, opening: 4, glass: 5, choice: 6 } as const;

/**
 * A point on a pane that keeps its place at any size: `a` is where on the pane it hangs, -1 to 1,
 * and `o` how far from there in units. Borders and buttons stay the same thickness when a window is wide.
 */
type Spot = { ax: number; ay: number; ox: number; oy: number };
type Rect = { left: Spot; right: Spot; top: Spot; bottom: Spot };
type Corner = { spot: Spot; nx: number; ny: number };
export type Detail = 'hero' | 'mid' | 'far' | 'card';

const LEVELS = {
  hero: { columns: 28, rows: 32, corner: 7, rings: 5, pieces: 46 },
  mid: { columns: 6, rows: 8, corner: 2, rings: 2, pieces: 18 },
  far: { columns: 2, rows: 3, corner: 1, rings: 1, pieces: 6 },
  card: { columns: 2, rows: 2, corner: 1, rings: 0, pieces: 6 },
} as const;

const spot = (ax: number, ay: number, ox: number, oy: number): Spot => ({ ax, ay, ox, oy });
const between = (a: Spot, b: Spot, k: number): Spot => ({ ax: a.ax + (b.ax - a.ax) * k, ay: a.ay + (b.ay - a.ay) * k, ox: a.ox + (b.ox - a.ox) * k, oy: a.oy + (b.oy - a.oy) * k });
export const rect = (ax0: number, ox0: number, ax1: number, ox1: number, ay0: number, oy0: number, ay1: number, oy1: number): Rect => ({
  left: spot(ax0, 0, ox0, 0),
  right: spot(ax1, 0, ox1, 0),
  bottom: spot(0, ay0, 0, oy0),
  top: spot(0, ay1, 0, oy1),
});

/** One long side of a rounded rectangle, left to right, from where the left edge starts to curve to where the right one stops. */
function side(r: Rect, up: 1 | -1, radius: number, corner: number, columns: number): Corner[] {
  const y = up > 0 ? r.top : r.bottom;
  const out: Corner[] = [];
  const arc = (x: Spot, sign: 1 | -1) => {
    for (let i = 0; i <= corner; i++) {
      const a = ((sign < 0 ? i : corner - i) / corner) * (Math.PI / 2);
      const nx = sign * Math.cos(a);
      const ny = up * Math.sin(a);
      out.push({ spot: spot(x.ax, y.ay, x.ox - sign * radius + nx * radius, y.oy - up * radius + ny * radius), nx, ny });
    }
  };
  arc(r.left, -1);
  const from = out[out.length - 1].spot;
  const to = spot(r.right.ax, y.ay, r.right.ox - radius, y.oy);
  for (let i = 1; i < columns; i++) out.push({ spot: between(from, to, i / columns), nx: 0, ny: up });
  arc(r.right, 1);
  return out;
}

class Builder {
  private readonly anchor: number[] = [];
  private readonly offset: number[] = [];
  private readonly normal: number[] = [];
  private readonly paint: number[] = [];
  private readonly shard: number[] = [];

  private vertex(s: Spot, z: number, n: readonly [number, number, number], part: number, u: number, v: number) {
    this.anchor.push(s.ax, s.ay);
    this.offset.push(s.ox, s.oy, z);
    this.normal.push(...n);
    this.paint.push(part, u, v);
  }
  triangle(points: readonly { s: Spot; z: number; n: readonly [number, number, number]; u?: number; v?: number }[], part: number) {
    for (const p of points) this.vertex(p.s, p.z, p.n, part, p.u ?? 0, p.v ?? 0);
  }
  /** A flat face between two long sides, cut into rows so that it can bend. `wobble` breaks up the grid into glass splinters. */
  face(top: readonly Corner[], bottom: readonly Corner[], z: number, facing: 1 | -1, rows: number, part: number, wobble = 0) {
    const n = [0, 0, facing] as const;
    const grid = Array.from({ length: rows + 1 }, (_, j) =>
      top.map((t, i) => {
        const inner = j > 0 && j < rows && i > 0 && i < top.length - 1;
        const shake = inner ? wobble * 0.35 * Math.sin(i * 12.9898 + j * 78.233) : 0;
        const s = between(bottom[i].spot, t.spot, (j + shake) / rows);
        return { s, z, n, u: i / (top.length - 1), v: (j + shake) / rows };
      }),
    );
    for (let j = 0; j < rows; j++)
      for (let i = 0; i < top.length - 1; i++) {
        const [a, b, c, d] = [grid[j][i], grid[j][i + 1], grid[j + 1][i + 1], grid[j + 1][i]];
        const flip = (i + j) % 2 === 1;
        const tris = flip
          ? [
              [a, b, d],
              [b, c, d],
            ]
          : [
              [a, b, c],
              [a, c, d],
            ];
        for (const t of tris) this.triangle(facing > 0 ? t : [t[0], t[2], t[1]], part);
      }
  }
  /** Carry a cross-section round an outline. Each step of the profile is [out from the outline, z, normal out, normal z]. */
  sweep(outline: readonly Corner[], profile: readonly (readonly [number, number, number, number])[], part: number | ((step: number) => number), uv?: (s: Spot) => readonly [number, number]) {
    const at = (c: Corner, [d, z, no, nz]: (typeof profile)[number]) => {
      const s = spot(c.spot.ax, c.spot.ay, c.spot.ox + c.nx * d, c.spot.oy + c.ny * d);
      const [u, v] = uv?.(s) ?? [0, 0];
      return { s, z, n: [c.nx * no, c.ny * no, nz] as const, u, v };
    };
    for (let i = 0; i < outline.length; i++) {
      const p = outline[i];
      const q = outline[(i + 1) % outline.length];
      for (let k = 0; k < profile.length - 1; k++) {
        const paint = typeof part === 'number' ? part : part(k);
        const [a, b, c, d] = [at(p, profile[k]), at(q, profile[k]), at(q, profile[k + 1]), at(p, profile[k + 1])];
        this.triangle([a, b, c], paint);
        this.triangle([a, c, d], paint);
      }
    }
  }
  /**
   * Glass breaks into a few big pieces, front and back together. Up close (`cut`) every triangle is sliced along the
   * straight lines between them; further off each just joins the nearest. The last number is how far a point is from a break.
   */
  async splinter(pieces: number, cut: boolean) {
    const seeds = Array.from({ length: pieces }, (_, i) => {
      const r = Math.sqrt((i + 0.5) / pieces) * 1.35 * (1 + 0.16 * Math.sin(i * 7.3));
      const a = i * 2.399963 + 0.5 * Math.sin(i * 4.1);
      return [r * Math.cos(a), r * Math.sin(a), ((i * 0.618034) % 0.98) + 0.01] as const;
    });
    type Seed = (typeof seeds)[number];
    const x = (p: readonly number[]) => p[0] + p[2] * 0.07;
    const y = (p: readonly number[]) => p[1] + p[3] * 0.07;
    const inside = (p: readonly number[], own: Seed, other: Seed) => ((x(p) - other[0]) ** 2 + (y(p) - other[1]) ** 2 - (x(p) - own[0]) ** 2 - (y(p) - own[1]) ** 2) / (2 * Math.hypot(own[0] - other[0], own[1] - other[1]));
    const nearest = (p: readonly number[]) => seeds.reduce((best, seed) => (inside(p, seed, best) > 0 ? seed : best));
    const whole: number[][][] = [];
    for (let t = 0; t < this.anchor.length / 6; t++) {
      if (t % 128 === 0) await breathe();
      whole.push(
        [0, 1, 2].map((k) => {
          const v = t * 3 + k;
          return [...this.anchor.slice(v * 2, v * 2 + 2), ...this.offset.slice(v * 3, v * 3 + 3), ...this.normal.slice(v * 3, v * 3 + 3), ...this.paint.slice(v * 3, v * 3 + 3)];
        }),
      );
    }
    for (const list of [this.anchor, this.offset, this.normal, this.paint, this.shard]) list.length = 0;
    const keep = (points: readonly number[][], own: Seed) => {
      for (const p of points) {
        this.anchor.push(p[0], p[1]);
        this.offset.push(p[2], p[3], p[4]);
        this.normal.push(p[5], p[6], p[7]);
        this.paint.push(p[8], p[9], p[10]);
        this.shard.push(...own, cut ? Math.max(0, Math.min(...seeds.map((other) => (other === own ? 9 : inside(p, own, other))))) : 1);
      }
    };
    for (const triangle of whole) {
      await breathe();
      const owners = new Set(triangle.map(nearest));
      if (!cut) {
        keep(triangle, nearest(triangle[0].map((_, i) => (triangle[0][i] + triangle[1][i] + triangle[2][i]) / 3)));
        continue;
      }
      if (owners.size === 1) {
        keep(triangle, nearest(triangle[0]));
        continue;
      }
      for (const own of seeds) {
        let shape: number[][] = triangle;
        for (const other of seeds) {
          if (other === own || !shape.length) continue;
          const next: number[][] = [];
          shape.forEach((p, i) => {
            const q = shape[(i + 1) % shape.length];
            const [a, b] = [inside(p, own, other), inside(q, own, other)];
            if (a >= 0) next.push(p);
            if (a >= 0 !== b >= 0) next.push(p.map((value, n) => value + (q[n] - value) * (a / (a - b))));
          });
          shape = next;
        }
        for (let i = 1; i < shape.length - 1; i++) keep([shape[0], shape[i], shape[i + 1]], own);
      }
    }
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    const put = (name: string, data: number[], size: number) => g.setAttribute(name, new THREE.Float32BufferAttribute(data, size));
    // three.js counts vertices by `position`; the shader works out the real one.
    put('position', this.offset, 3);
    put('anchor', this.anchor, 2);
    put('normal', this.normal, 3);
    put('paint', this.paint, 3);
    put('shard', this.shard, 4);
    return g;
  }
}

/** Clockwise as seen from the front, so that a profile walked from the front to the back faces outwards. */
function round(r: Rect, top: number, bottom: number, corner: number, columns: number, rows: number): Corner[] {
  const over = side(r, 1, top, corner, columns);
  const under = side(r, -1, bottom, corner, columns);
  const upright = (from: Corner, to: Corner, nx: number) => Array.from({ length: rows - 1 }, (_, i) => ({ spot: between(from.spot, to.spot, (i + 1) / rows), nx, ny: 0 }));
  return [...over, ...upright(over[over.length - 1], under[under.length - 1], 1), ...[...under].reverse(), ...upright(under[0], over[0], -1)];
}

/** An inflated cushion: the title bar and every button. */
function cushion(b: Builder, r: Rect, size: { width: number | null; height: number }, z: number, rise: number, radius: number, part: number, level: (typeof LEVELS)[Detail], columns: number) {
  const { rings, corner } = level;
  const reach = Math.min(size.height / 2, 0.52) * 0.92;
  const steps = Array.from({ length: rings + 1 }, (_, i) => {
    const a = (i / rings) * (Math.PI / 2);
    return [-reach * (1 - Math.cos(a)), z + rise * Math.sin(a), Math.cos(a), Math.sin(a) + 0.02] as const;
  });
  const middle = { x: (r.left.ox + r.right.ox) / 2, y: (r.top.oy + r.bottom.oy) / 2 };
  const uv = (s: Spot) => [size.width === null ? s.ax * 0.5 + 0.5 : (s.ox - middle.x) / size.width + 0.5, (s.oy - middle.y) / size.height + 0.5] as const;
  const outline = round(r, radius, radius, corner, columns, 1);
  b.sweep(outline, [...steps].reverse(), part, uv);
  // The flat top is what is left inside the last ring.
  const last = steps[steps.length - 1];
  const inner = (up: 1 | -1) => side(r, up, radius, corner, columns).map((c) => ({ ...c, spot: spot(c.spot.ax, c.spot.ay, c.spot.ox + c.nx * last[0], c.spot.oy + c.ny * last[0]) }));
  const top = inner(1);
  const bottom = inner(-1);
  const n = [0, 0, 1] as const;
  const point = (c: Corner) => {
    const [u, v] = uv(c.spot);
    return { s: c.spot, z: last[1], n, u, v };
  };
  for (let i = 0; i < top.length - 1; i++) {
    b.triangle([point(bottom[i]), point(bottom[i + 1]), point(top[i + 1])], part);
    b.triangle([point(bottom[i]), point(top[i + 1]), point(top[i])], part);
  }
}

/** Measured in units. A default window is about fourteen units tall. */
export const TRIM = { border: 0.34, title: 2.15, depth: 0.85, button: 1.16, gap: 1.34, inset: 0.96 } as const;

/** A window: a slab of blue glass, a silver frame, a gel title bar, three buttons and an opening. */
export async function paneGeometry(detail: Detail, choices: readonly { x: number; width: number }[] = []): Promise<THREE.BufferGeometry> {
  const level = LEVELS[detail];
  const { columns, rows, corner } = level;
  const b = new Builder();
  const { border, title, depth, button, gap, inset } = TRIM;
  const outer = rect(-1, 0, 1, 0, -1, 0, 1, 0);
  const outline = round(outer, 1.05, 0.5, corner, columns, rows);
  const lip = 0.16;
  const profile: readonly (readonly [number, number, number, number])[] =
    detail === 'hero'
      ? [
          [-border, -0.12, -1, 0],
          [-border, lip * 0.5, -1, 0.2],
          [-border + 0.08, lip, -0.4, 1],
          [-0.1, lip, 0.3, 1],
          [-0.03, lip * 0.72, 0.8, 0.7],
          [0, lip * 0.2, 1, 0.1],
          [0, -0.1, 1, 0],
          [0, -depth + 0.08, 1, -0.1],
          [-0.08, -depth, 0.5, -1],
        ]
      : detail === 'mid'
        ? [
            [-border, 0, -0.7, 0.7],
            [-border + 0.1, lip, 0, 1],
            [0, 0, 0.9, 0.5],
            [0, -depth, 1, -0.2],
          ]
        : [[-border, lip, 0, 1], [0, lip * 0.5, 0.5, 0.8], ...(detail === 'far' ? ([[0, -depth, 1, 0]] as const) : [])];
  const glassy = detail === 'hero' ? 6 : detail === 'mid' ? 2 : 1;
  b.sweep(outline, profile, (step) => (step >= glassy ? PART.glass : PART.frame));

  const hole = rect(-1, border, 1, -border, -1, border, 1, -title);
  b.face(side(hole, 1, 0.02, 1, columns), side(hole, -1, 0.16, 1, columns), -0.1, 1, rows, PART.opening, 1);
  const near = detail === 'hero' || detail === 'mid';
  // Nobody gets behind the ones far away.
  if (near) b.face(side(outer, 1, 1.05, corner, columns), side(outer, -1, 0.5, corner, columns), -depth, -1, rows, PART.glass, 1);
  const bar = rect(-1, border * 0.75, 1, -border * 0.75, 1, -title, 1, -border * 0.75);
  if (level.rings) cushion(b, bar, { width: null, height: title - border * 0.75 }, 0, 0.42, 0.62, PART.title, level, Math.max(columns, 2));
  else b.face(side(bar, 1, 0.02, 1, 1), side(bar, -1, 0.02, 1, 1), 0.3, 1, 1, PART.title);
  if (near)
    for (let i = 0; i < 3; i++) {
      const x = -inset - i * gap;
      const y = -(title + border * 0.6) / 2;
      const h = button / 2;
      cushion(b, rect(1, x - h, 1, x + h, 1, y - h, 1, y + h), { width: button, height: button }, 0.34, i ? 0.22 : 0.34, 0.26, i ? PART.button + i * 0.1 : PART.close, level, detail === 'hero' ? 4 : 1);
    }
  choices.forEach(({ x, width }, i) => {
    cushion(b, rect(0, x - width / 2, 0, x + width / 2, -1, 1.1, -1, 3.1), { width, height: 2 }, -0.02, 0.5, 0.46, PART.choice + i * 0.1, level, 8);
  });
  await b.splinter(level.pieces, detail === 'hero');
  return b.geometry();
}
