import { svgEl as el, svgStop as stop } from '../dom';

/** Kyoto Firefly: backlit washi shoji warmth, cedar lattice, pond ripples and wandering fireflies. */
export function kyotoFireflySvg(): SVGSVGElement {
  const defs = el(
    'defs',
    {},
    el('radialGradient', { id: 'sc-kf-lantern', cx: '94%', cy: '42%', r: '56%' }, stop('0%', '#f3c45a', 0.28), stop('38%', '#8c6028', 0.16), stop('74%', '#1c3b2f', 0.08), stop('100%', '#061510', 0)),
    el('radialGradient', { id: 'sc-kf-halo-gold', cx: '50%', cy: '50%', r: '50%' }, stop('0%', '#fff8cc', 1), stop('32%', '#ffd76a', 0.72), stop('100%', '#ffd76a', 0)),
    el('radialGradient', { id: 'sc-kf-halo-lime', cx: '50%', cy: '50%', r: '50%' }, stop('0%', '#f5ffd4', 1), stop('32%', '#c9ff7a', 0.72), stop('100%', '#4fd1a1', 0)),
    el('linearGradient', { id: 'sc-kf-shoji-mask', x1: '0', y1: '0', x2: '1', y2: '0' }, stop('0%', '#ffffff', 0), stop('46%', '#ffffff', 0.08), stop('76%', '#ffffff', 0.78), stop('100%', '#ffffff', 1)),
    el('mask', { id: 'sc-kf-fade' }, el('rect', { width: '100%', height: '100%', fill: 'url(#sc-kf-shoji-mask)' })),
  );

  // Soft breathing lantern warmth behind the shoji paper
  const lantern = el('rect', { class: 'sc-kf-lantern', width: '100%', height: '100%', fill: 'url(#sc-kf-lantern)' });

  // Delicate cedar-and-gold shoji mullions fading cleanly away from the left text column
  const mullions = el(
    'svg',
    { x: '100%', y: '0', width: '1', height: '1', overflow: 'visible' },
    el('path', { d: 'M-29 0v130M-58 0v130M-87 0v130M-116 0v130M-130 24h130M-130 48h130M-130 72h130M-130 96h130', stroke: '#0b1511', 'stroke-width': 1.8, 'stroke-opacity': 0.65 }),
    el('path', { d: 'M-28 0v130M-57 0v130M-86 0v130M-115 0v130M-130 25h130M-130 49h130M-130 73h130M-130 97h130', stroke: '#d8b464', 'stroke-width': 0.7, 'stroke-opacity': 0.24 }),
  );
  const shojiGroup = el('g', { mask: 'url(#sc-kf-fade)' }, mullions);

  // Tranquil pond ripples + 6 wandering bioluminescent fireflies on the starboard garden side
  const flies: [number, number, number, string, string][] = [
    [-24, 28, 7.6, 'sc-kf-f1', 'url(#sc-kf-halo-gold)'],
    [-62, 50, 6.6, 'sc-kf-f2', 'url(#sc-kf-halo-lime)'],
    [-40, 72, 8.0, 'sc-kf-f3', 'url(#sc-kf-halo-gold)'],
    [-84, 26, 5.8, 'sc-kf-f4', 'url(#sc-kf-halo-gold)'],
    [-16, 62, 6.2, 'sc-kf-f5', 'url(#sc-kf-halo-lime)'],
    [-90, 46, 5.4, 'sc-kf-f6', 'url(#sc-kf-halo-gold)'],
  ];

  const garden = el(
    'svg',
    { x: '100%', y: '0', width: '1', height: '1', overflow: 'visible' },
    // Expanding pond ripples at lower right
    el('ellipse', { class: 'sc-kf-ripple sc-kf-rp1', cx: -46, cy: 84, rx: 28, ry: 8, stroke: '#b9e7af', 'stroke-width': 0.85 }),
    el('ellipse', { class: 'sc-kf-ripple sc-kf-rp2', cx: -46, cy: 84, rx: 28, ry: 8, stroke: '#f3c45a', 'stroke-width': 0.75 }),
    // Wandering fireflies (outer group wanders, inner dot blinks organically)
    ...flies.map(([cx, cy, r, cls, fill]) => el('g', { class: `sc-kf-fly ${cls}` }, el('g', { class: 'sc-kf-blink' }, el('circle', { cx, cy, r, fill }), el('circle', { cx, cy, r: Math.max(1.2, r * 0.22), fill: '#fffbe0' })))),
  );

  return el('svg', { class: 'dash-side-fx-svg', width: '100%', height: '100%', fill: 'none', 'aria-hidden': 'true' }, defs, lantern, shojiGroup, garden);
}
