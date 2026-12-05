import { encode } from 'uqr';
import { svgEl } from './dom';

/** Quiet zone, in modules. Scanners want four; three still reads well on a white tile with padding. */
const QUIET = 3;
/** The badge in the middle, in modules; Q error correction covers far more than it hides. */
const BADGE = 9;

/**
 * The QR code's dark modules as one SVG path of unit squares, minus the square in the middle the
 * badge sits on. `size` counts the quiet zone. The finder eyes stay square: rounded ones look
 * friendlier but some phone scanners (OpenCV's, for one) stop finding the code.
 */
export function qrShape(text: string): { size: number; path: string; badge: number } {
  const qr = encode(text, { ecc: 'Q', border: QUIET });
  const n = qr.size - 2 * QUIET;
  const badge = BADGE + ((n - BADGE) % 2);
  const lo = (qr.size - badge) / 2;
  const inBadge = (x: number, y: number) => x >= lo && x < lo + badge && y >= lo && y < lo + badge;
  let path = '';
  qr.data.forEach((row, y) =>
    row.forEach((dark, x) => {
      if (dark && !inBadge(x, y)) path += `M${x} ${y}h1v1h-1z`;
    }),
  );
  return { size: qr.size, path, badge };
}

/** The pairing link drawn as a QR code, with the office's badge in the middle. */
export function qrCode(text: string): SVGSVGElement {
  const { size, path, badge } = qrShape(text);
  const at = (size - badge) / 2;
  return svgEl(
    'svg',
    { viewBox: `0 0 ${size} ${size}`, role: 'img', 'aria-label': 'Pairing QR code for Droid Office for Android', 'shape-rendering': 'crispEdges' },
    svgEl('rect', { width: size, height: size, fill: '#ffffff' }),
    svgEl('path', { d: path, fill: '#0a0a0a' }),
    svgEl('rect', { x: at + 0.5, y: at + 0.5, width: badge - 1, height: badge - 1, rx: 1.6, fill: '#ffffff', 'shape-rendering': 'geometricPrecision' }),
    svgEl('image', { href: '/favicon.svg', x: at + 1.25, y: at + 1.25, width: badge - 2.5, height: badge - 2.5 }),
  );
}
