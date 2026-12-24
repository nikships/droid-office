import type * as THREE from 'three';
import { PALETTE } from '../act';

type Pen = CanvasRenderingContext2D;
/** A picture in lines, in -1..1 with y up. */
export type Drawing = { color: THREE.ColorRepresentation; draw(c: Pen): void; size?: number };

const circle = (c: Pen, x: number, y: number, r: number, fill = false) => {
  c.beginPath();
  c.arc(x, y, r, 0, 7);
  if (fill) c.fill();
  else c.stroke();
};

const sock = (c: Pen, x: number, lean: number) => {
  c.save();
  c.translate(x, 0);
  c.rotate(lean);
  c.beginPath();
  c.moveTo(-0.17, 0.72);
  c.lineTo(0.15, 0.72);
  c.lineTo(0.13, -0.18);
  c.bezierCurveTo(0.2, -0.36, 0.5, -0.36, 0.5, -0.54);
  c.bezierCurveTo(0.5, -0.7, 0.4, -0.72, 0.3, -0.72);
  c.lineTo(-0.02, -0.72);
  c.bezierCurveTo(-0.24, -0.7, -0.26, -0.46, -0.18, -0.22);
  c.closePath();
  c.stroke();
  for (const y of [0.5, 0.4]) {
    c.beginPath();
    c.moveTo(-0.17, y);
    c.lineTo(0.15, y);
    c.stroke();
  }
  c.restore();
};

const written = (c: Pen, text: string, size: number) => {
  c.save();
  c.scale(0.01, -0.01);
  c.font = `italic ${size}px "Snell Roundhand", "Brush Script MT", Georgia, serif`;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.lineWidth = 2;
  c.fillText(text, 0, 0);
  c.strokeText(text, 0, 0);
  c.restore();
};

const DRAWN = {
  eye: {
    color: '#ff5136',
    draw(c) {
      c.lineWidth = 0.05;
      c.beginPath();
      c.moveTo(-0.95, 0);
      c.quadraticCurveTo(0, 0.85, 0.95, 0);
      c.quadraticCurveTo(0, -0.85, -0.95, 0);
      c.stroke();
      circle(c, 0, 0, 0.36);
      circle(c, 0, 0, 0.14, true);
    },
  },
  socks: { color: '#ffb35c', draw: (c) => (sock(c, -0.45, 0.1), sock(c, 0.4, -0.06)) },
  end: { color: '#ff8a5c', draw: (c) => written(c, 'The End', 52), size: 1.3 },
  start: { color: '#fff0c4', draw: (c) => written(c, 'The Start', 46), size: 1.3 },
  coin: {
    color: PALETTE.gold,
    draw(c) {
      c.lineWidth = 0.05;
      circle(c, 0, 0, 0.85);
      circle(c, 0, 0, 0.7);
      c.rotate(0.7);
      c.beginPath();
      c.roundRect(-0.42, -0.18, 0.84, 0.36, 0.18);
      c.moveTo(0, -0.18);
      c.lineTo(0, 0.18);
      c.stroke();
    },
  },
  bell: {
    color: '#ffe2a0',
    size: 1.35,
    draw(c) {
      c.lineWidth = 0.03;
      c.beginPath();
      for (let i = 0; i <= 60; i++) {
        const x = i / 30 - 1;
        c.lineTo(x * 0.98, -0.5 + 1.15 * Math.exp(-x * x * 7));
      }
      c.stroke();
      for (let i = -8; i <= 8; i++) {
        const x = i / 9;
        c.fillRect(x - 0.014, -0.5, 0.028, 1.07 * Math.exp(-x * x * 7));
      }
      circle(c, 0, 0.78, 0.06, true);
    },
  },
} satisfies Record<string, Drawing>;

type Name = keyof typeof DRAWN;
export const DRAWINGS: readonly Drawing[] = Object.values(DRAWN);
export const ROW = Object.fromEntries(Object.keys(DRAWN).map((name, i) => [name, i])) as Record<Name, number>;
