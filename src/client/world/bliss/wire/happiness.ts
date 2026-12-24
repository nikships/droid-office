import type { Drawing } from './bend';
import { FLOOR as F, Pen, type Spot } from './pen';

/** Versions of happy. The wire tries each one on. */

function trophy() {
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
  return pen.done();
}

/** The house you have, and round it the one you think you want. */
function house() {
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
  return pen.done();
}

function chart() {
  const pen = new Pen([-2.6, F, 0]);
  pen.line([-1.75, F, 0], [-1.75, 2.45, 0], [-1.72, 2.45, 0.04], [-1.7, F + 0.02, 0.08], [1.85, F, 0.08], [1.85, F, 0.1], [-1.5, F + 0.02, 0.16]);
  const bars = [0.42, 0.62, 0.52, 0.95, 1.3, 1.78];
  for (const [i, high] of bars.entries()) {
    const x = -1.42 + i * 0.52;
    pen.line([x, F, 0.16], [x, high, 0.16], [x + 0.32, high, 0.16], [x + 0.32, F, 0.16]);
  }
  pen.line([1.72, F, 0.1], [1.72, F, 0.5], [-1.5, F, 0.5], [-1.5, 0.66, 0.5], [-0.84, 1.06, 0.5], [-0.42, 0.84, 0.5], [0.32, 1.62, 0.5], [0.62, 1.46, 0.5], [1.55, 2.52, 0.5]);
  pen.line([1.1, 2.42, 0.5], [1.56, 2.54, 0.52], [1.6, 2.06, 0.5], [1.58, 2.5, 0.48], [2.15, F, 0.5], [2.9, F, 0.5]);
  return pen.done();
}

export const happiness = (): Record<'line' | 'trophy' | 'house' | 'chart', Drawing> => ({
  line: new Pen([-1, F, 0]).line([1, F, 0]).done(),
  trophy: trophy(),
  house: house(),
  chart: chart(),
});
