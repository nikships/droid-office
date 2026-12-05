import { svgEl as el, svgStop as stop } from '../dom';

/** Nightly Orbit: planetary dawn limb, animated tilted orbital chart, orbiting probe/moon, stars and shooting star. */
export function nightlyOrbitSvg(): SVGSVGElement {
  const defs = el(
    'defs',
    {},
    el('radialGradient', { id: 'sc-no-dawn', cx: '96%', cy: '124%', r: '62%' }, stop('0%', '#ffb48b', 0.42), stop('28%', '#a97bff', 0.24), stop('62%', '#412c47', 0.12), stop('100%', '#0c1129', 0)),
    el('linearGradient', { id: 'sc-no-meteor-g', x1: '0', y1: '0', x2: '1', y2: '0' }, stop('0%', '#ffffff', 0), stop('72%', '#cbb8ff', 0.65), stop('100%', '#fff3e8', 1)),
    el('radialGradient', { id: 'sc-no-probe-g', cx: '50%', cy: '50%', r: '50%' }, stop('0%', '#fff2e2', 1), stop('40%', '#ffb08a', 0.8), stop('100%', '#ffb08a', 0)),
  );

  // Breathing dawn horizon terminator glow
  const dawn = el('rect', { class: 'sc-no-limb', width: '100%', height: '100%', fill: 'url(#sc-no-dawn)' });

  // Starboard orbital chart centered vertically on the right edge.
  // Satellites sit at (0, 0) inside the tilted orbital plane and follow exact elliptical keyframes
  // in style.css so the probe, halo and moon stay undistorted circles at every angle.
  const outerSat = el(
    'g',
    { class: 'sc-no-sat1' },
    el('circle', { cx: 0, cy: 0, r: 9.5, fill: 'url(#sc-no-probe-g)', opacity: 0.72 }),
    el('circle', { cx: 0, cy: 0, r: 4.5, stroke: '#cf9ac9', 'stroke-width': 0.9, opacity: 0.58 }),
    el('circle', { cx: 0, cy: 0, r: 2.0, fill: '#ffe0c8' }),
  );

  const innerSat = el('g', { class: 'sc-no-sat2' }, el('circle', { cx: 0, cy: 0, r: 5.5, fill: '#b4adff', opacity: 0.28 }), el('circle', { cx: 0, cy: 0, r: 1.7, fill: '#e6deff' }));

  const stars: [number, number, number, string][] = [
    [-108, -32, 1.0, 'sc-no-st1'],
    [-76, -35, 1.3, 'sc-no-st2'],
    [-38, -32, 0.9, 'sc-no-st3'],
    [-112, 18, 1.0, 'sc-no-st4'],
    [-92, 31, 1.1, 'sc-no-st5'],
    [-54, 22, 0.85, 'sc-no-st6'],
    [-20, -16, 1.15, 'sc-no-st7'],
  ];

  const chart = el(
    'svg',
    { x: '100%', y: '50%', width: '1', height: '1', overflow: 'visible' },
    // Tilted orbital plane
    el(
      'g',
      { transform: 'translate(54 18) rotate(-19)' },
      el('ellipse', { rx: 138, ry: 48, stroke: '#9a87db', 'stroke-width': 0.85, opacity: 0.36 }),
      el('ellipse', { class: 'sc-no-dash', rx: 111, ry: 36, stroke: '#b9a6ff', 'stroke-width': 0.85, 'stroke-dasharray': '2 6', opacity: 0.34 }),
      el('ellipse', { rx: 82, ry: 25, stroke: '#9a87db', 'stroke-width': 0.85, opacity: 0.34 }),
      // Calibration axis ticks
      el('path', { d: 'M-151 0h42m-25-5v10m45-5h16m-9-4v8', stroke: '#9a87db', 'stroke-width': 0.85, opacity: 0.55 }),
      outerSat,
      innerSat,
    ),
    // Reticle star placed in clear starboard sky away from the mission badge
    el('path', { class: 'sc-no-reticle', d: 'M-95-24h6m-3-3v6', stroke: '#cbb8ff', 'stroke-width': 0.95 }),
    // Twinkling stars
    ...stars.map(([cx, cy, r, cls]) => el('circle', { class: `sc-no-star ${cls}`, cx, cy, r, fill: '#ece4ff' })),
    // Periodic micro shooting star
    el('g', { class: 'sc-no-meteor' }, el('line', { x1: 0, y1: 0, x2: 34, y2: 0, stroke: 'url(#sc-no-meteor-g)', 'stroke-width': 1.1, 'stroke-linecap': 'round' })),
  );

  return el('svg', { class: 'dash-side-fx-svg', width: '100%', height: '100%', fill: 'none', 'aria-hidden': 'true' }, defs, dawn, chart);
}
