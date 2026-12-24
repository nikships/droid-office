import { SANS } from '../../../fonts';
import { PALETTE } from '../act';
import { painted } from '../stage/kit';
import { seeded } from './survey';

const PX = 96;
const WOOD = ['#c08a4a', '#b47c3d', '#cb9855', '#a97237'];

/**
 * The crew has painted the office floor into a ship's deck: planks, a line to stay inside of, and a compass.
 * `plan` is the hull seen from above with the bow at −z; the texture covers `bounds`, bow at the top.
 */
export function paintDeck(plan: readonly (readonly [x: number, z: number])[], bounds: { x: number; z: number; width: number; depth: number }, half: (z: number) => number) {
  const random = seeded(77);
  return painted(bounds.width * PX, bounds.depth * PX, (c) => {
    c.scale(PX, PX);
    c.translate(-bounds.x, -bounds.z);
    for (let x = -9.6, i = 0; x < 9.5; x += 0.46, i++) {
      // Rolled on by hand, so no two runs stop in the same place.
      let from = bounds.z;
      while (half(from) < Math.abs(x + 0.23) + 0.45) from += 0.1;
      from += 0.25 + random() * 0.45;
      const to = bounds.z + bounds.depth - 0.35 - random() * 0.6;
      c.fillStyle = WOOD[(i * 3 + Math.floor(random() * 2)) % WOOD.length];
      c.globalAlpha = 0.93;
      c.fillRect(x, from, 0.435, to - from);
      c.globalAlpha = 0.2;
      c.strokeStyle = '#5e3414';
      c.lineWidth = 0.014;
      for (let g = 0; g < 4; g++) {
        const gx = x + 0.05 + random() * 0.34;
        c.beginPath();
        c.moveTo(gx, from);
        c.bezierCurveTo(gx + 0.05, from + (to - from) * 0.3, gx - 0.05, from + (to - from) * 0.7, gx, to);
        c.stroke();
      }
      c.globalAlpha = 0.75;
      c.fillStyle = '#4b2a16';
      for (let z = from + 1 + random() * 3; z < to - 0.5; z += 3.2 + random() * 1.6) c.fillRect(x, z, 0.435, 0.03);
    }
    c.globalAlpha = 1;
    c.lineJoin = 'round';
    c.strokeStyle = PALETTE.cream;
    c.lineWidth = 0.2;
    c.beginPath();
    for (const [i, [x, z]] of plan.entries()) c[i ? 'lineTo' : 'moveTo'](x * 0.885, z * 0.9 - 0.1);
    c.closePath();
    c.stroke();

    c.translate(0, 1.6);
    const ring = (r: number, width: number, color: string) => {
      c.beginPath();
      c.arc(0, 0, r, 0, Math.PI * 2);
      c.strokeStyle = color;
      c.lineWidth = width;
      c.stroke();
    };
    c.beginPath();
    c.arc(0, 0, 2.05, 0, Math.PI * 2);
    c.fillStyle = '#1f5e63';
    c.fill();
    ring(2.05, 0.16, PALETTE.cream);
    ring(1.5, 0.05, PALETTE.cream);
    for (let i = 0; i < 8; i++) {
      const point = i % 2 ? 1.05 : 1.72;
      c.save();
      c.rotate((i * Math.PI) / 4);
      for (const side of [-1, 1]) {
        c.beginPath();
        c.moveTo(0, -point);
        c.lineTo(side * 0.3, -0.36);
        c.lineTo(0, 0);
        c.closePath();
        c.fillStyle = side < 0 ? PALETTE.cream : i % 2 ? '#d98a3a' : PALETTE.poppy;
        c.fill();
      }
      c.restore();
    }
    c.fillStyle = PALETTE.cream;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.font = `800 0.8px ${SANS}`;
    // Every way is up from here.
    for (const [text, x, z] of [
      ['UP', 0, -2.62],
      ['UP', 2.72, 0],
      ['UP', 0, 2.64],
      ['UP', -2.72, 0],
    ] as const)
      c.fillText(text, x, z);
  });
}
