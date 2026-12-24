import type { Drawing } from './bend';
import { FLOOR as F, Pen, type Spot } from './pen';
import { type Swing, swingShape } from './swing';

/** Versions of happy. The wire tries each one on. */

function trophy(wilt = 0) {
  const pen = new Pen([-0.85, F, 0]);
  pen.line([-0.62, F, 0], [-0.62, 0.2, 0], [-0.34, 0.2, 0], [-0.3, 0.42, 0]);
  pen.curve([-0.1, 0.56, 0], [-0.09, 0.8, 0], [-0.3, 1.04, 0], [-0.68, 1.44, 0], [-0.84, 1.9, 0], [-0.88, 2.42, 0]);
  pen.curve([-1.22, 2.42, 0.05], [-1.42, 2.1, 0.08], [-1.24, 1.68, 0.06], [-0.76, 1.52, 0.02]);
  pen.line([-0.3, 1.52, 0.04]);
  const star: Spot[] = [];
  for (let i = 0; i <= 10; i++) {
    const a = ((-126 - i * 36) * Math.PI) / 180;
    const r = i % 2 ? 0.17 : 0.4;
    star.push([Math.cos(a) * r, 1.9 + Math.sin(a) * r, 0.06]);
  }
  pen.line(...star).line([0.3, 1.52, 0.04], [0.76, 1.52, 0.02]);
  pen.curve([1.24, 1.68, 0.06], [1.42, 2.1, 0.08], [1.22, 2.42, 0.05], [0.88, 2.42, 0]);
  pen.line([-0.86, 2.43, -0.09], [0.88, 2.4, -0.1]);
  pen.curve([0.84, 1.9, 0], [0.68, 1.44, 0], [0.3, 1.04, 0], [0.09, 0.8, 0], [0.1, 0.56, 0], [0.3, 0.42, 0]);
  pen.line([0.34, 0.2, 0], [0.62, 0.2, 0], [0.62, F, 0], [0.85, F, 0]);
  return pen.done({ wilt });
}

/** The house you have, and round it the one you think you want. */
function house(wilt = 0) {
  const pen = new Pen([-2.7, F, 0]);
  const gable = (x: number, w: number, wall: number, top: number, z: number, chimney: number): Spot[] => [
    [x - w, F, z],
    [x - w, wall, z],
    [x - w - 0.16, wall - 0.05, z],
    [x, top, z],
    [x + w * 0.42, top - (top - wall) * 0.42, z],
    [x + w * 0.42, top + chimney, z],
    [x + w * 0.66, top + chimney, z],
    [x + w * 0.66, top - (top - wall) * 0.66, z],
    [x + w + 0.16, wall - 0.05, z],
    [x + w, wall, z],
    [x + w, F, z],
  ];
  pen.line([-0.95, F, 0.75], ...gable(-0.5, 0.44, 0.62, 1.02, 0.75, 0.05), [0.35, F, 0.4]);
  pen.line([2.05, F, 0.1], [2.05, F, -0.9], ...gable(0.15, 1.9, 1.52, 2.62, -0.9, 0.02).reverse());
  pen.line([-1.75, F, 0.1], ...gable(0.15, 1.9, 1.5, 2.6, 0.1, 0.02));
  pen.line([1.55, F, 0.1], [1.55, 1.02, 0.1], [1.02, 1.02, 0.1], [1.02, F, 0.1], [2.8, F, 0.14]);
  return pen.done({ wilt });
}

function chart(wilt = 0) {
  const pen = new Pen([-2.6, F, 0]);
  pen.line([-1.75, F, 0], [-1.75, 2.45, 0], [-1.72, 2.45, 0.04], [-1.7, F + 0.02, 0.08], [1.85, F, 0.08], [1.85, F, 0.1], [-1.5, F + 0.02, 0.16]);
  const bars = [0.42, 0.62, 0.52, 0.95, 1.3, 1.78];
  for (const [i, high] of bars.entries()) {
    const x = -1.42 + i * 0.52;
    pen.line([x, F, 0.16], [x, high, 0.16], [x + 0.32, high, 0.16], [x + 0.32, F, 0.16]);
  }
  pen.line([1.72, F, 0.1], [1.72, F, 0.5], [-1.5, F, 0.5], [-1.5, 0.66, 0.5], [-0.84, 1.06, 0.5], [-0.42, 0.84, 0.5], [0.32, 1.62, 0.5], [0.62, 1.46, 0.5], [1.55, 2.52, 0.5]);
  pen.line([1.1, 2.42, 0.5], [1.56, 2.54, 0.52], [1.6, 2.06, 0.5], [1.58, 2.5, 0.48], [2.15, F, 0.5], [2.9, F, 0.5]);
  return pen.done({ wilt });
}

/** Round in depth as well, so it turns as the camera goes by. */
function crown(wilt = 0) {
  const pen = new Pen([-2.2, F, 0]);
  const about = (turn: number, r: number, y: number): Spot => [-Math.cos(turn) * r, y, Math.sin(turn) * r * 0.82];
  const base = 0.62;
  pen.curve([-1.6, F, 0], [-1.2, 0.3, 0], about(0, 1.06, base));
  const ring = (y: number, from: number, to: number) => {
    const steps = Math.ceil(Math.abs(to - from) * 12);
    for (let i = 1; i <= steps; i++) pen.line(about(from + ((to - from) * i) / steps, 1.06, y));
  };
  const turn = Math.PI * 2;
  ring(base, 0, turn);
  pen.line(about(0, 1.06, base + 0.26));
  ring(base + 0.26, 0, turn);
  const tips = 7;
  for (let i = 0; i < tips; i++) {
    const a = ((i + 0.5) / tips) * turn;
    const b = ((i + 1) / tips) * turn;
    const lean = 1.3;
    const top = 1.86;
    pen.line(about(a - 0.03, lean, top));
    const loop: Spot[] = [];
    for (let k = 0; k <= 12; k++) {
      const c = -Math.PI / 2 - (k / 12) * turn;
      loop.push(about(a + Math.cos(c) * 0.085, lean + 0.02, top + 0.11 + Math.sin(c) * 0.11));
    }
    pen.line(...loop, about(a + 0.03, lean, top), about(b, 1.08, base + 0.3));
  }
  pen.curve(about(0, 1.12, base - 0.05), [-1.05, 0.2, 0.5], [0, F, 1.1], [1.4, F, 0.8], [2.4, F, 0.2]);
  return pen.done({ radius: 0.025, wilt });
}

/** Not a line and not anything else: slack wire, lying where it fell. `breath` lifts it. */
function slack(breath: number) {
  const pen = new Pen([-2.6, F, 0]);
  const up = 1 + breath;
  pen.curve([-2.0, 0.1 * up, 0.1], [-1.5, 0.34 * up, 0.2], [-1.0, 0.12 * up, 0.35], [-0.45, 0.2 * up, 0.5], [0.1, 0.62 * up, 0.25]);
  pen.curve([0.42, 0.5 * up, -0.2], [0.2, 0.2 * up, -0.45], [-0.35, 0.16 * up, -0.3], [-0.3, 0.44 * up, 0.05], [0.4, 0.3 * up, 0.35], [0.95, 0.1 * up, 0.3], [1.5, 0.3 * up, 0.1], [2.1, 0.08, 0], [2.7, F, 0]);
  return pen.done();
}

type Tried = 'trophy' | 'house' | 'chart' | 'crown';
export type Happiness = { line: Drawing; swing: Swing; slack: Drawing; sigh: Drawing } & Record<Tried | `${Tried}Gone`, Drawing>;
export const happiness = (): Happiness => ({
  line: new Pen([-1, F, 0]).line([1, F, 0]).done(),
  trophy: trophy(),
  trophyGone: trophy(0.8),
  house: house(),
  houseGone: house(0.7),
  chart: chart(),
  chartGone: chart(0.8),
  crown: crown(),
  crownGone: crown(1.1),
  slack: slack(0),
  sigh: slack(0.55),
  swing: swingShape(),
});
