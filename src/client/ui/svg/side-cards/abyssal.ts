import { svgEl as el, svgStop as stop } from '../dom';

/** Abyssal: undulating deep-sea caustics, bathymetric soundings, sonar ping and drifting bioluminescent motes. */
export function abyssalSvg(): SVGSVGElement {
  const defs = el(
    'defs',
    {},
    el('radialGradient', { id: 'sc-ab-c1', cx: '78%', cy: '18%', r: '54%' }, stop('0%', '#2ee6d6', 0.22), stop('52%', '#146f85', 0.09), stop('100%', '#020b14', 0)),
    el('radialGradient', { id: 'sc-ab-c2', cx: '88%', cy: '86%', r: '52%' }, stop('0%', '#7a6bff', 0.24), stop('50%', '#2e3a88', 0.1), stop('100%', '#020b14', 0)),
    el('radialGradient', { id: 'sc-ab-mote-c', cx: '50%', cy: '50%', r: '50%' }, stop('0%', '#e8ffff', 1), stop('45%', '#2ee6d6', 0.78), stop('100%', '#2ee6d6', 0)),
    el('radialGradient', { id: 'sc-ab-mote-v', cx: '50%', cy: '50%', r: '50%' }, stop('0%', '#f0ecff', 1), stop('45%', '#9b86ff', 0.75), stop('100%', '#7a6bff', 0)),
    el('path', { id: 'sc-ab-shelf', d: 'M-220 14c22 10 44 16 68 10s34-24 58-20 30 26 52 25 26-16 48-15' }),
    el('path', { id: 'sc-ab-shoal', d: 'M-58 44c11-9 30-11 43-5s10 11 3 15-16 5-24 10-23 5-28-2 0-13 6-18Z' }),
  );

  // Gently drifting deep-water caustic light curtains
  const caustic1 = el('rect', { class: 'sc-ab-caustic1', x: '-16%', y: '-16%', width: '132%', height: '132%', fill: 'url(#sc-ab-c1)' });
  const caustic2 = el('rect', { class: 'sc-ab-caustic2', x: '-16%', y: '-16%', width: '132%', height: '132%', fill: 'url(#sc-ab-c2)' });

  const motes: [number, number, number, string, string][] = [
    [-22, 86, 4.0, 'sc-ab-m1', 'url(#sc-ab-mote-c)'],
    [-54, 90, 3.4, 'sc-ab-m2', 'url(#sc-ab-mote-v)'],
    [-82, 84, 3.8, 'sc-ab-m3', 'url(#sc-ab-mote-c)'],
    [-36, 94, 3.0, 'sc-ab-m4', 'url(#sc-ab-mote-c)'],
    [-108, 88, 3.2, 'sc-ab-m5', 'url(#sc-ab-mote-v)'],
    [-68, 92, 2.8, 'sc-ab-m6', 'url(#sc-ab-mote-c)'],
  ];

  // Starboard bathymetric contours, shoal rings, sonar ping and pelagic plankton
  const starboard = el(
    'svg',
    { x: '100%', y: '0', width: '1', height: '1', overflow: 'visible' },
    // Layered trench shelf contours
    el(
      'g',
      { class: 'sc-ab-contours', stroke: '#6adacb', 'stroke-opacity': 0.24, 'stroke-width': 0.8 },
      ...[undefined, 'translate(0 9) scale(1 .9)', 'translate(0 20) scale(1 .78)'].map((transform) => el('use', { href: '#sc-ab-shelf', transform })),
    ),
    // Bathymetric shoal contours
    el(
      'g',
      { stroke: '#a497ff', 'stroke-opacity': 0.3, 'stroke-width': 0.85 },
      el('use', { href: '#sc-ab-shoal' }),
      el('use', { href: '#sc-ab-shoal', transform: 'translate(-35 53) scale(.68 .66) translate(35 -53)' }),
      el('use', { href: '#sc-ab-shoal', transform: 'translate(-35 53) scale(.38 .34) translate(35 -53)' }),
    ),
    // Expanding sonar ping centered on the shoal
    el(
      'g',
      { transform: 'translate(-35 53)' },
      el('circle', { class: 'sc-ab-ping sc-ab-p1', r: 34, stroke: '#2ee6d6', 'stroke-width': 0.9 }),
      el('circle', { class: 'sc-ab-ping sc-ab-p2', r: 34, stroke: '#9b86ff', 'stroke-width': 0.75 }),
      el('circle', { class: 'sc-ab-beacon', r: 1.6, fill: '#a6fff0' }),
    ),
    // Sounding survey crosshairs
    el('path', { class: 'sc-ab-cross', d: 'M-86 24h7m-3.5-3.5v7M-16 82h6m-3-3v6', stroke: '#90f4ec', 'stroke-width': 0.85, 'stroke-opacity': 0.46 }),
    // Drifting bioluminescent motes
    ...motes.map(([cx, cy, r, cls, fill]) => el('g', { class: `sc-ab-mote ${cls}` }, el('circle', { cx, cy, r, fill, opacity: 0.72 }), el('circle', { cx, cy, r: r * 0.28, fill: '#ffffff' }))),
  );

  return el('svg', { class: 'dash-side-fx-svg', width: '100%', height: '100%', fill: 'none', 'aria-hidden': 'true' }, defs, caustic1, caustic2, starboard);
}
