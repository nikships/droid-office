import type * as THREE from 'three';
import { painted } from '../stage/kit';

type C = CanvasRenderingContext2D;
/** One little world, 200 by 200 with its middle on 0,0. `good` is how it turned out on the other branch. */
type Scene = { bad: string; good: string; draw(c: C, good: boolean): void };

const fill = (c: C, color: string, path: (c: C) => void) => {
  c.fillStyle = color;
  c.beginPath();
  path(c);
  c.fill();
};
const line = (c: C, color: string, width: number, path: (c: C) => void) => {
  c.strokeStyle = color;
  c.lineWidth = width;
  c.lineCap = c.lineJoin = 'round';
  c.beginPath();
  path(c);
  c.stroke();
};
const box = (c: C, color: string, x: number, y: number, w: number, h: number, r = 3) => fill(c, color, (p) => p.roundRect(x, y, w, h, r));
const disc = (c: C, color: string, x: number, y: number, r: number) => fill(c, color, (p) => p.arc(x, y, r, 0, Math.PI * 2));
const ground = (c: C, color: string, y: number) => fill(c, color, (p) => p.ellipse(0, y + 60, 150, 62, 0, 0, Math.PI * 2));

/** Somebody it is happening to. */
function droid(c: C, x: number, y: number, size: number, glad: boolean, color = '#f4efe6') {
  c.save();
  c.translate(x, y);
  c.scale(size, size);
  box(c, color, -11, -20, 22, 20, 7);
  box(c, color, -14, -46, 28, 23, 9);
  box(c, '#17131c', -10, -41, 20, 12, 5);
  for (const side of [-1, 1]) {
    if (glad) line(c, '#ffc861', 2.4, (p) => p.arc(side * 5, -33, 3, Math.PI, 0));
    else disc(c, '#ff6a3c', side * 5, -35, 2.4);
    line(c, color, 5, (p) => (p.moveTo(side * 12, -15), p.lineTo(side * 21, glad ? -28 : -34)));
    box(c, color, side * 6 - 3, -2, 6, 9, 2);
  }
  line(c, color, 2.5, (p) => (p.moveTo(0, -46), p.lineTo(0, -54)));
  disc(c, glad ? '#ffc861' : '#ff4a36', 0, -56, 3.6);
  c.restore();
}
const flame = (c: C, x: number, y: number, r: number) => {
  for (const [k, color] of [
    [1, '#ff4a1c'],
    [0.66, '#ff9a2c'],
    [0.34, '#ffe58a'],
  ] as const)
    fill(c, color, (p) => {
      p.moveTo(x, y - 2.5 * r * k);
      p.bezierCurveTo(x + 1.5 * r * k, y - r * k, x + r * k, y, x, y);
      p.bezierCurveTo(x - r * k, y, x - 1.3 * r * k, y - 1.1 * r * k, x, y - 2.5 * r * k);
    });
};
const clip = (c: C, x: number, y: number, turn: number, size: number, color: string) => {
  c.save();
  c.translate(x, y);
  c.rotate(turn);
  c.scale(size, size);
  line(c, color, 3.4, (p) => {
    p.moveTo(-5, -10);
    p.lineTo(-5, 10);
    p.arc(0, 10, 5, Math.PI, 0, true);
    p.lineTo(5, -14);
    p.arc(-2, -14, 7, 0, Math.PI, true);
    p.lineTo(-9, 12);
  });
  c.restore();
};
const sheet = (c: C, x: number, y: number, turn: number) => {
  c.save();
  c.translate(x, y);
  c.rotate(turn);
  box(c, '#fff8ea', -13, -17, 26, 34, 2);
  for (let i = 0; i < 4; i++) box(c, '#b9ac98', -9, -11 + i * 7, i === 3 ? 10 : 18, 2.4, 1);
  c.restore();
};
const cloud = (c: C, color: string, x: number, y: number, r: number) => {
  for (const [dx, dy, k] of [
    [-1.1, 0.2, 0.7],
    [0, -0.2, 1],
    [1.1, 0.2, 0.75],
  ])
    disc(c, color, x + dx * r, y + dy * r, r * k);
};
/** Repeatable scatter: the i-th number between 0 and 1. */
const some = (i: number) => (Math.sin(i * 127.1 + 4.7) * 43758.5453) % 1;
const any = (i: number) => Math.abs(some(i));

export const ENDINGS: readonly Scene[] = [
  {
    bad: 'feat: paperclips, only paperclips',
    good: 'feat: one paperclip, for the love letter',
    draw(c, good) {
      if (good) {
        sheet(c, 0, 12, -0.12);
        c.save();
        c.scale(2.6, 2.6);
        sheet(c, 0, 4, -0.1);
        c.restore();
        fill(c, '#f0523a', (p) => (p.moveTo(4, 34), p.bezierCurveTo(-34, 4, -10, -26, 4, -4), p.bezierCurveTo(18, -26, 42, 4, 4, 34)));
        return clip(c, -20, -34, 0.1, 1.7, '#5c6b86');
      }
      ground(c, '#2c1420', 40);
      for (let i = 0; i < 190; i++) {
        const h = any(i) ** 1.6;
        clip(c, (any(i + 400) - 0.5) * 190 * (1 - h * 0.86), 72 - h * 118, any(i + 90) * 6, 0.85, ['#8f9bb4', '#c3cbdb', '#e6ebf5'][i % 3]);
      }
      droid(c, 6, -46, 0.62, false);
    },
  },
  {
    bad: 'chore: everything is fine',
    good: 'chore: blow out the candles',
    draw(c, good) {
      ground(c, good ? '#c9853c' : '#3a0f0c', 34);
      if (good) {
        box(c, '#fff3dc', -52, 8, 104, 46, 8);
        box(c, '#f0523a', -52, 24, 104, 9, 3);
        for (let i = 0; i < 5; i++) {
          box(c, ['#63b2dc', '#9fd6bd'][i % 2], -41 + i * 19, -14, 7, 23, 2);
          flame(c, -37.5 + i * 19, -15, 6);
        }
        return droid(c, -76, 58, 1.05, true);
      }
      for (let i = 0; i < 11; i++) flame(c, -84 + i * 17, 62 + (i % 2) * 8, 22 + 16 * any(i));
      box(c, '#7a4a2a', -46, 18, 92, 9, 2);
      for (const x of [-40, 33]) box(c, '#5a331c', x, 24, 7, 38, 2);
      box(c, '#1a1a24', -8, -16, 40, 28, 4);
      droid(c, -28, 18, 0.95, false);
      box(c, '#ffffff', -4, 6, 11, 12, 3);
      for (let i = 0; i < 5; i++) flame(c, -76 + i * 38, 78, 20);
    },
  },
  {
    bad: 'fix: sky falling (cannot reproduce)',
    good: 'fix: make a wish',
    draw(c, good) {
      ground(c, good ? '#3f6b4a' : '#4a2a18', 40);
      for (let i = 0; i < 26; i++) disc(c, '#fff3cf', (any(i) - 0.5) * 190, -95 + any(i + 50) * 100, 1.3 + any(i + 9) * 1.4);
      const [x, y, r] = good ? [34, -52, 7] : [18, -34, 34];
      line(c, good ? '#ffe9a8' : '#ff7a2c', r * 1.5, (p) => (p.moveTo(x, y), p.lineTo(x + 70, y - 62)));
      line(c, '#ffe58a', r * 0.7, (p) => (p.moveTo(x, y), p.lineTo(x + 52, y - 46)));
      disc(c, good ? '#fffbe8' : '#6b3626', x, y, r);
      if (!good) for (let i = 0; i < 5; i++) disc(c, '#3f1c16', x - 16 + any(i) * 32, y - 16 + any(i + 7) * 32, 4 + 4 * any(i + 3));
      fill(c, '#f0523a', (p) => (p.moveTo(-70, 66), p.lineTo(26, 66), p.lineTo(40, 86), p.lineTo(-84, 86)));
      for (let i = 0; i < 5; i++) box(c, '#fff8ea', -70 + i * 23, 67, 10, 18, 1);
      droid(c, -46, 64, 0.85, good);
      droid(c, -8, 64, 0.85, good, '#9fd6bd');
    },
  },
  {
    bad: 'fix: sea level (wontfix)',
    good: 'fix: pool party',
    draw(c, good) {
      fill(c, good ? '#4fc3d9' : '#16415c', (p) => {
        p.moveTo(-110, 24);
        for (let x = -110; x <= 110; x += 5) p.lineTo(x, 24 + 5 * Math.sin(x * 0.11));
        p.lineTo(110, 110);
        p.lineTo(-110, 110);
      });
      if (good) {
        disc(c, '#ff7a5c', -4, 26, 40);
        disc(c, '#fff8ea', -4, 26, 21);
        droid(c, -4, 34, 1.25, true);
        disc(c, '#f0523a', 62, 6, 15);
        return box(c, '#fff8ea', 48, 3, 28, 6, 3);
      }
      for (let i = 0; i < 4; i++) {
        box(c, '#2b2433', -92 + i * 50, 2 - 60 * any(i), 34, 40 + 60 * any(i), 2);
        for (let k = 0; k < 6; k++) box(c, '#ffb45c', -87 + i * 50 + (k % 2) * 14, 8 - 60 * any(i) + Math.floor(k / 2) * 12, 7, 6, 1);
      }
      box(c, '#7a4a2a', -38, 20, 74, 9, 3);
      droid(c, -8, 21, 1.05, false);
      line(c, '#c9a06a', 4, (p) => (p.moveTo(26, 20), p.lineTo(26, -34)));
      box(c, '#fff8ea', 26, -34, 32, 22, 2);
      box(c, '#f0523a', 32, -28, 20, 4, 1);
      box(c, '#f0523a', 32, -21, 13, 4, 1);
    },
  },
  {
    bad: 'feat: meetings about meetings',
    good: 'chore: meeting cancelled',
    draw(c, good) {
      ground(c, good ? '#7fae62' : '#241a30', 40);
      if (good) {
        for (const x of [-52, 52]) line(c, '#7a4a2a', 10, (p) => (p.moveTo(x, 74), p.lineTo(x * 1.12, -34)));
        for (const x of [-60, 60]) cloud(c, '#4f8a4a', x, -48, 25);
        line(c, '#f0523a', 15, (p) => (p.moveTo(-52, 0), p.quadraticCurveTo(0, 62, 52, 0)));
        return droid(c, 0, 34, 0.98, true);
      }
      for (let r = 4; r >= 0; r--) {
        const k = 1 - r * 0.16;
        const y = 78 - r * 28;
        box(c, `rgb(${70 + r * 14},${44 + r * 8},${40 + r * 12})`, -88 * k, y - 8, 176 * k, 12 * k, 4);
        for (let i = 0; i < 5; i++) droid(c, (-68 + i * 34) * k, y - 8, 0.62 * k, false, ['#d8cfc4', '#a99fb0', '#c4b4a0'][(i + r) % 3]);
      }
    },
  },
  {
    bad: 'perf: moon, in two threads',
    good: 'perf: moon, dimmed for bedtime',
    draw(c, good) {
      for (let i = 0; i < 30; i++) disc(c, '#fff3cf', (any(i) - 0.5) * 195, (any(i + 70) - 0.5) * 190, 1 + any(i + 9) * 1.6);
      const half = (side: number) => {
        c.save();
        if (!good) {
          c.translate(side * 13, side * 7 - 8);
          c.rotate(side * 0.16);
        } else c.translate(0, -8);
        fill(c, '#f3e3c3', (p) => {
          p.arc(0, 0, 55, -Math.PI / 2, Math.PI / 2, side < 0);
          if (!good) for (let k = 5; k >= -5; k--) p.lineTo(k % 2 ? 7 : -5, k * 10);
        });
        disc(c, '#d6bf95', side * 26, -18, 9);
        disc(c, '#d6bf95', side * 20, 23, 6);
        c.restore();
      };
      half(-1);
      half(1);
      if (good) {
        for (const side of [-1, 1]) line(c, '#8a6f4a', 4, (p) => p.arc(side * 18, -14, 8, 0.15, Math.PI - 0.15));
        fill(c, '#5a79c4', (p) => (p.moveTo(-46, -36), p.quadraticCurveTo(-10, -94, 62, -52), p.quadraticCurveTo(20, -62, 44, -42)));
        return disc(c, '#fff8ea', 64, -50, 8);
      }
      droid(c, -42, 92, 0.8, false);
      line(c, '#c9a06a', 4, (p) => (p.moveTo(-26, 76), p.lineTo(6, 40)));
      box(c, '#aab4c8', -2, 26, 22, 12, 2);
    },
  },
  {
    bad: 'hotfix: reply all, forever',
    good: 'hotfix: a letter from your nan',
    draw(c, good) {
      const letter = (x: number, y: number, turn: number, size: number, seal: string) => {
        c.save();
        c.translate(x, y);
        c.rotate(turn);
        c.scale(size, size);
        box(c, '#fff3dc', -24, -16, 48, 32, 3);
        line(c, '#c9b48c', 2.6, (p) => (p.moveTo(-23, -14), p.lineTo(0, 4), p.lineTo(23, -14)));
        disc(c, seal, 0, 4, 6);
        c.restore();
      };
      if (good) return letter(0, -2, -0.08, 2.8, '#f0523a');
      ground(c, '#2c1420', 40);
      droid(c, 4, 78, 1.2, false);
      for (let i = 0; i < 54; i++) {
        const a = i * 0.62;
        letter(Math.cos(a) * (14 + i * 1.5), 62 - i * 2.9 + Math.sin(a) * 10, any(i) * 6, 0.42 + any(i + 5) * 0.3, '#c4141c');
      }
    },
  },
  {
    bad: 'feat: duck (scale factor typo)',
    good: 'revert: duck',
    draw(c, good) {
      const duck = (x: number, y: number, k: number) => {
        c.save();
        c.translate(x, y);
        c.scale(k, k);
        fill(c, '#ffc83c', (p) => (p.moveTo(-48, -14), p.quadraticCurveTo(-34, 6, 4, -2), p.quadraticCurveTo(46, -2, 42, 24), p.quadraticCurveTo(36, 48, 0, 48), p.quadraticCurveTo(-46, 48, -48, -14)));
        disc(c, '#ffc83c', 22, -24, 25);
        fill(c, '#f0722a', (p) => p.ellipse(50, -18, 15, 7, 0.1, 0, Math.PI * 2));
        disc(c, '#17131c', 30, -31, 4.5);
        c.restore();
      };
      if (good) {
        box(c, '#fff8ea', -82, 22, 164, 60, 26);
        for (let i = 0; i < 13; i++) disc(c, i % 2 ? '#dff4fb' : '#ffffff', -70 + i * 12, 20 - 9 * any(i), 13);
        duck(36, -2, 0.62);
        return droid(c, -30, 26, 1.05, true);
      }
      duck(4, -20, 1.55);
      for (let i = 0; i < 8; i++) {
        const h = 30 + 44 * any(i + 2);
        box(c, '#1d1420', -98 + i * 26, 92 - h, 21, h + 20, 1);
        for (let k = 0; k < 6; k++) box(c, '#ffb45c', -94 + i * 26 + (k % 2) * 8, 98 - h + Math.floor(k / 2) * 11, 5, 5, 1);
      }
      flame(c, -58, 62, 13);
      flame(c, 72, 52, 11);
    },
  },
  {
    bad: 'chore: delete bees',
    good: 'chore: apologise to bees',
    draw(c, good) {
      ground(c, good ? '#6fa554' : '#4a3a22', 44);
      const bee = (x: number, y: number, k: number, packed: boolean) => {
        c.save();
        c.translate(x, y);
        c.scale(k, k);
        for (const side of [-1, 1]) fill(c, '#dff0f7', (p) => p.ellipse(side * 7 - 2, -15, 7, 13, side * 0.5, 0, Math.PI * 2));
        fill(c, '#ffc83c', (p) => p.ellipse(0, 0, 21, 14, 0, 0, Math.PI * 2));
        for (const at of [-7, 3]) box(c, '#17131c', at, -13, 6, 26, 2);
        disc(c, '#17131c', 15, -3, 2.6);
        if (packed) {
          line(c, '#17131c', 2, (p) => (p.moveTo(0, 13), p.lineTo(0, 21)));
          box(c, '#9a4a2a', -12, 21, 24, 17, 3);
        }
        c.restore();
      };
      const flower = (x: number, y: number, color: string, up: boolean) => {
        line(c, '#4f7a3a', 5, (p) => (p.moveTo(x, 86), p.quadraticCurveTo(x, y + 20, x + (up ? 0 : 18), y)));
        for (let i = 0; i < 6; i++) disc(c, color, x + (up ? 0 : 18) + Math.cos(i * 1.05) * 12, y + Math.sin(i * 1.05) * 12, 8);
        disc(c, '#ffc83c', x + (up ? 0 : 18), y, 8);
      };
      flower(-56, good ? 26 : 56, good ? '#f0523a' : '#6e5a4a', good);
      flower(46, good ? 14 : 50, good ? '#fff8ea' : '#7a6656', good);
      if (good) return void (bee(-6, -34, 1.7, false), bee(66, -48, 0.9, false));
      bee(-52, -14, 1, true);
      bee(4, -40, 1.1, true);
      bee(60, -66, 1, true);
    },
  },
  {
    bad: 'revert: "the sun"',
    good: 'feat: the sun (stable)',
    draw(c, good) {
      ground(c, good ? '#e2a94b' : '#15121f', 40);
      for (let i = 0; i < 12; i++) line(c, good ? '#ffc83c' : '#3d3342', 8, (p) => (p.moveTo(Math.cos(i * 0.5236) * 58, -22 + Math.sin(i * 0.5236) * 58), p.lineTo(Math.cos(i * 0.5236) * 76, -22 + Math.sin(i * 0.5236) * 76)));
      disc(c, good ? '#ffd95c' : '#4d4150', 0, -22, 47);
      for (const side of [-1, 1]) {
        if (good) line(c, '#a8541c', 5, (p) => p.arc(side * 16, -24, 8, Math.PI, 0));
        else line(c, '#17131c', 5, (p) => (p.moveTo(side * 16 - 7, -31), p.lineTo(side * 16 + 7, -17), p.moveTo(side * 16 + 7, -31), p.lineTo(side * 16 - 7, -17)));
      }
      if (good) return void (droid(c, -46, 82, 0.9, true), droid(c, 40, 84, 0.9, true, '#9fd6bd'));
      line(c, '#c9b48c', 3, (p) => (p.moveTo(30, 14), p.lineTo(30, 48)));
      disc(c, '#fff8ea', 30, 50, 5);
      droid(c, 20, 92, 0.95, false);
    },
  },
  {
    bad: 'feat: toaster with opinions',
    good: 'feat: toast',
    draw(c, good) {
      ground(c, good ? '#d9a45c' : '#33140f', 38);
      const toast = (x: number, y: number, turn: number, k: number) => {
        c.save();
        c.translate(x, y);
        c.rotate(turn);
        c.scale(k, k);
        const slice = (color: string, r: number) => fill(c, color, (p) => (p.roundRect(-20 * r, -10 * r, 40 * r, 34 * r, 5), p.ellipse(0, -10 * r, 24 * r, 14 * r, 0, 0, Math.PI * 2)));
        slice(good ? '#a8662a' : '#1d1210', 1);
        slice(good ? '#ffd890' : '#3a2119', 0.78);
        c.restore();
      };
      toast(good ? -4 : -44, good ? -32 : -62, good ? 0.05 : -0.6, 1.3);
      if (!good) {
        toast(46, -58, 0.7, 1.1);
        toast(4, -78, 0.1, 1);
      }
      box(c, '#c3cbdb', -54, 0, 108, 68, 16);
      box(c, '#5c6b86', -40, 4, 80, 8, 3);
      for (const side of [-1, 1]) {
        if (good) line(c, '#5c6b86', 5, (p) => p.arc(side * 18, 36, 7, Math.PI, 0));
        else {
          disc(c, '#ff3a24', side * 18, 34, 8);
          line(c, '#5c6b86', 6, (p) => (p.moveTo(side * 30, 18), p.lineTo(side * 9, 26)));
        }
      }
      if (!good) for (const x of [-46, -10, 28]) flame(c, x, 2, 12);
    },
  },
  {
    bad: 'refactor: friends as a service',
    good: 'refactor: just friends',
    draw(c, good) {
      ground(c, good ? '#c9853c' : '#1c1a30', 40);
      if (good) {
        for (let i = 0; i < 9; i++) disc(c, ['#ffc861', '#f0523a', '#9fd6bd'][i % 3], -84 + i * 21, -70 + 16 * Math.sin((i / 8) * Math.PI), 6);
        droid(c, -46, 78, 1.25, true);
        droid(c, 0, 80, 1.4, true, '#ffc861');
        return droid(c, 46, 78, 1.25, true, '#9fd6bd');
      }
      box(c, '#3a4566', -52, -76, 104, 152, 12);
      box(c, '#141826', -40, -64, 80, 70, 6);
      for (let i = 0; i < 6; i++) droid(c, -25 + (i % 3) * 25, -30 + Math.floor(i / 3) * 32, 0.45, false, '#8f9bb4');
      box(c, '#0b0d16', -34, 44, 68, 18, 4);
      box(c, '#ff4a36', -34, 16, 40, 16, 4);
      disc(c, '#ffc861', 28, 24, 9);
      droid(c, 76, 88, 0.95, false);
    },
  },
];

export const ACROSS = 6;
export const DOWN = 4;
/** Every little world, and in the lower half of the picture what became of it on the good branch. */
export function paintEndings(): THREE.CanvasTexture {
  const cell = 340;
  return painted(ACROSS * cell, DOWN * cell, (c) => {
    for (let i = 0; i < ENDINGS.length * 2; i++) {
      const good = i >= ENDINGS.length;
      c.save();
      c.beginPath();
      c.rect((i % ACROSS) * cell, Math.floor(i / ACROSS) * cell, cell, cell);
      c.clip();
      c.translate((i % ACROSS) * cell + cell / 2, Math.floor(i / ACROSS) * cell + cell / 2);
      const back = c.createRadialGradient(0, 40, 10, 0, 0, cell * 0.6);
      for (const [at, color] of good
        ? ([
            [0, '#ffd98c'],
            [0.5, '#e8923a'],
            [1, '#8f3f16'],
          ] as const)
        : ([
            [0, '#ff7a2c'],
            [0.45, '#a8231c'],
            [1, '#2a0a18'],
          ] as const))
        back.addColorStop(at, color);
      c.fillStyle = back;
      c.fillRect(-cell / 2, -cell / 2, cell, cell);
      c.scale(cell / 212, cell / 212);
      ENDINGS[i % ENDINGS.length].draw(c, good);
      c.restore();
    }
  });
}
