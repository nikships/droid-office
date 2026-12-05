import { svgEl as el, svgStop as stop } from '../dom';

/** Astral Cathedral: vaulted chapel arches, levitating gold-tipped amethyst monolith, breathing Vesper star and nebula dust. */
export function astralCathedralSvg(): SVGSVGElement {
  const defs = el(
    'defs',
    {},
    el('radialGradient', { id: 'sc-ac-mist', cx: '82%', cy: '45%', r: '56%' }, stop('0%', '#c39bff', 0.24), stop('45%', '#f0cb91', 0.1), stop('100%', '#120e1f', 0)),
    el('radialGradient', { id: 'sc-ac-halo', cx: '50%', cy: '50%', r: '50%' }, stop('0%', '#ffe8b3', 0.8), stop('48%', '#cc9fff', 0.25), stop('100%', '#cc9fff', 0)),
    el('linearGradient', { id: 'sc-ac-arch-fade', x1: '0', y1: '0', x2: '0', y2: '1' }, stop('0%', '#ffffff', 0.95), stop('62%', '#ffffff', 0.75), stop('100%', '#ffffff', 0.08)),
    el('mask', { id: 'sc-ac-mask' }, el('rect', { x: -160, y: 0, width: 170, height: 120, fill: 'url(#sc-ac-arch-fade)' })),
  );

  // Drifting nebula mist behind the chapel arches
  const mist = el('rect', { class: 'sc-ac-mist', x: '-14%', y: '-14%', width: '128%', height: '128%', fill: 'url(#sc-ac-mist)' });

  const motes: [number, number, number, string][] = [
    [-22, 86, 1.1, 'sc-ac-m1'],
    [-58, 92, 1.3, 'sc-ac-m2'],
    [-86, 84, 0.95, 'sc-ac-m3'],
    [-40, 95, 1.0, 'sc-ac-m4'],
    [-106, 90, 1.15, 'sc-ac-m5'],
  ];

  // Starboard vaulted chapel arcade with levitating monolith & Vesper star
  const arcade = el(
    'svg',
    { x: '100%', y: '0', width: '1', height: '1', overflow: 'visible' },
    el(
      'g',
      { mask: 'url(#sc-ac-mask)' },
      // Secondary faint nave arch to the left for depth
      el('path', { d: 'M-156 120V46a34 34 0 0 1 68 0v74', stroke: '#e6bd84', 'stroke-opacity': 0.14, 'stroke-width': 0.75 }),
      // Primary vaulted starboard chapel arch
      el('path', { d: 'M-82 120V44a37 37 0 0 1 74 0v76Z', fill: '#8460ac', 'fill-opacity': 0.14 }),
      el('path', { d: 'M-82 120V44a37 37 0 0 1 74 0v76M-78 120V44a33 33 0 0 1 66 0v76', stroke: '#e6bd84', 'stroke-opacity': 0.36, 'stroke-width': 0.8 }),
      el('path', { d: 'M-74 120V60c0-18 13-23 29-37 16 14 29 19 29 37v60', stroke: '#e6bd84', 'stroke-opacity': 0.22, 'stroke-width': 0.75 }),
      el('path', { d: 'M-45 10v9m0 6v8', stroke: '#e6bd84', 'stroke-opacity': 0.38, 'stroke-width': 0.8 }),
    ),
    // Levitating amethyst-and-gold monolith inside the chapel arch
    el(
      'g',
      { class: 'sc-ac-monolith' },
      el('circle', { class: 'sc-ac-aureole', cx: -45, cy: 52, r: 15, fill: 'url(#sc-ac-halo)', opacity: 0.34 }),
      el('path', { d: 'm-45 36 4.5 3.4v15.6l-4.5 3.4-4.5-3.4V39.4Z', fill: '#b784d8', 'fill-opacity': 0.34, stroke: '#e6bd84', 'stroke-opacity': 0.32, 'stroke-width': 0.6 }),
      el('path', { d: 'm-45 36 4.5 3.4v15.6l-4.5 3.4Z', fill: '#371c4e', 'fill-opacity': 0.82 }),
      el('path', { d: 'm-49.5 55 4.5-2.2 4.5 2.2-4.5 3.4Z', fill: '#f0cb91', 'fill-opacity': 0.82 }),
    ),
    // Breathing four-point Vesper star beneath the monolith
    el('g', { transform: 'translate(-45 73)' }, el('path', { class: 'sc-ac-star', d: 'M0-7 1.3-1.3 7 0 1.3 1.3 0 7 -1.3 1.3 -7 0 -1.3-1.3Z', fill: '#fff0cd' })),
    // Quiet companion star in the secondary arch
    el('g', { transform: 'translate(-122 36)' }, el('path', { class: 'sc-ac-star2', d: 'M0-3.5 .7-.7 3.5 0 .7 .7 0 3.5 -.7 .7 -3.5 0 -.7-.7Z', fill: '#f0cb91', opacity: 0.55 })),
    // Ascending celestial dust motes
    ...motes.map(([cx, cy, r, cls]) => el('circle', { class: `sc-ac-mote ${cls}`, cx, cy, r, fill: '#ffe8b8' })),
  );

  return el('svg', { class: 'dash-side-fx-svg', width: '100%', height: '100%', fill: 'none', 'aria-hidden': 'true' }, defs, mist, arcade);
}
