import { drawing, type Drawing, GAUGE, LENGTH, STEP } from './bend';

/** A place in the picture. Without a third number the pen stays at the depth it is at. */
export type Spot = readonly [x: number, y: number, z?: number];

/** Draws without ever being lifted. `line` turns sharp corners and `curve` runs smoothly through its spots. */
export class Pen {
  private readonly path: number[] = [];
  private depth = 0;
  private readonly marks: number[] = [];

  constructor(start: Spot) {
    this.put(start);
  }
  private put([x, y, z = this.depth]: Spot) {
    this.depth = z;
    this.path.push(x, y, z);
  }
  private get last(): Spot {
    const n = this.path.length;
    return [this.path[n - 3], this.path[n - 2], this.path[n - 1]];
  }
  /** Metres drawn so far. */
  get length(): number {
    const { path } = this;
    let sum = 0;
    for (let i = 3; i < path.length; i += 3) sum += Math.hypot(path[i] - path[i - 3], path[i + 1] - path[i - 2], path[i + 2] - path[i - 1]);
    return sum;
  }
  /** Remember this place. Its index along the finished wire comes back in `marks`. */
  mark() {
    this.marks.push(this.path.length);
    return this;
  }
  line(...spots: Spot[]) {
    for (const spot of spots) this.put(spot);
    return this;
  }
  curve(...spots: Spot[]) {
    let depth = this.depth;
    const through = [this.last, ...spots].map(([x, y, z = depth]) => {
      depth = z;
      return [x, y, z] as const;
    });
    const n = through.length;
    const beyond = (a: readonly number[], b: readonly number[]) => a.map((v, i) => 2 * v - b[i]);
    for (let i = 0; i < n - 1; i++) {
      const p1 = through[i];
      const p2 = through[i + 1];
      const p0 = i ? through[i - 1] : beyond(p1, p2);
      const p3 = i < n - 2 ? through[i + 2] : beyond(p2, p1);
      const gap = (a: readonly number[], b: readonly number[]) => Math.max(1e-4, Math.sqrt(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])));
      const t1 = gap(p0, p1);
      const t2 = t1 + gap(p1, p2);
      const t3 = t2 + gap(p2, p3);
      for (let step = 1; step <= 24; step++) {
        const t = t1 + ((t2 - t1) * step) / 24;
        const at = [0, 1, 2].map((axis) => {
          const mix = (a: number, b: number, from: number, to: number) => (a * (to - t) + b * (t - from)) / (to - from);
          const a1 = mix(p0[axis], p1[axis], 0, t1);
          const a2 = mix(p1[axis], p2[axis], t1, t2);
          const a3 = mix(p2[axis], p3[axis], t2, t3);
          return mix(mix(a1, a2, 0, t2), mix(a2, a3, t1, t3), t1, t2);
        });
        this.put([at[0], at[1], at[2]]);
      }
    }
    return this;
  }
  /** Round a centre from one angle to another, in degrees anticlockwise from the right. `rise` carries it towards the camera as it goes. */
  round([x, y, z = this.depth]: Spot, radius: number | readonly [number, number], from: number, to: number, rise = 0) {
    const [rx, ry] = typeof radius === 'number' ? [radius, radius] : radius;
    const steps = Math.max(8, Math.ceil(Math.abs(to - from) / 5));
    for (let i = 0; i <= steps; i++) {
      const a = ((from + ((to - from) * i) / steps) * Math.PI) / 180;
      this.put([x + Math.cos(a) * rx, y + Math.sin(a) * ry, z + (rise * i) / steps]);
    }
    return this;
  }

  /**
   * Finish the drawing. What is left of the wire runs off along the floor to both sides,
   * so the more a drawing uses, the further its ends are pulled in.
   */
  done({ left = 0.5, radius = 0.035, wilt = 0 }: { left?: number; radius?: number; wilt?: number } = {}): Drawing & { marks: number[] } {
    const { path } = this;
    // Given up on: it leans over and sinks, the top of it most.
    for (let i = 0; wilt && i < path.length; i += 3) {
      const high = Math.max(0, path[i + 1] - GAUGE);
      path[i] += wilt * 0.24 * high * high;
      path[i + 1] -= wilt * (0.2 * high + 0.075 * high * high);
      path[i + 2] += wilt * 0.16 * high;
    }
    let used = 0;
    const run = [0];
    for (let i = 3; i < path.length; i += 3) run.push((used += Math.hypot(path[i] - path[i - 3], path[i + 1] - path[i - 2], path[i + 2] - path[i - 1])));
    const spare = LENGTH - used;
    if (spare < 0) throw new Error(`A drawing needs ${used.toFixed(1)} m of wire and there are ${LENGTH}`);
    const n = path.length;
    const before = [path[0] - spare * left, path[1], path[2]];
    const after = [path[n - 3] + spare * (1 - left), path[n - 2], path[n - 1]];
    const marks = this.marks.map((at) => Math.round((spare * left + run[at / 3 - 1]) / STEP));
    return { ...drawing(new Float32Array([...before, ...path, ...after]), radius), marks };
  }
}

export const FLOOR = GAUGE;
