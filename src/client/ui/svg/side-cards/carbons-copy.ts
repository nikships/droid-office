import { svgEl as el, svgStop as stop } from '../dom';

/** Carbon's Copy: forged carbon sheen, machined corner bracket + beacon, hearth glow and rising sparks. */
export function carbonsCopySvg(): SVGSVGElement {
  const defs = el(
    'defs',
    {},
    el(
      'linearGradient',
      { id: 'sc-cc-sheen', x1: '0', y1: '0', x2: '1', y2: '1' },
      stop('0%', '#ffffff', 0),
      stop('44%', '#ffffff', 0),
      stop('50%', '#ffffff', 0.085),
      stop('56%', '#ffb067', 0.045),
      stop('62%', '#ffffff', 0),
      stop('100%', '#ffffff', 0),
    ),
    el('radialGradient', { id: 'sc-cc-hearth', cx: '92%', cy: '105%', r: '58%' }, stop('0%', '#ff6a1f', 0.34), stop('46%', '#ff7a2b', 0.11), stop('78%', '#7484ff', 0.06), stop('100%', '#ff6a1f', 0)),
    el('radialGradient', { id: 'sc-cc-spark-hot', cx: '50%', cy: '50%', r: '50%' }, stop('0%', '#fff0d6', 1), stop('45%', '#ff8c38', 0.85), stop('100%', '#ff6a1f', 0)),
    el('radialGradient', { id: 'sc-cc-spark-arc', cx: '50%', cy: '50%', r: '50%' }, stop('0%', '#eef2ff', 1), stop('45%', '#7484ff', 0.8), stop('100%', '#7484ff', 0)),
  );

  // Diagonal clear-coat carbon specular sheen
  const sheen = el('rect', { class: 'sc-cc-sheen', x: '-60%', y: '-40%', width: '220%', height: '180%', fill: 'url(#sc-cc-sheen)' });
  // Warm lower-right forge hearth breath
  const hearth = el('rect', { class: 'sc-cc-glow', width: '100%', height: '100%', fill: 'url(#sc-cc-hearth)' });

  // Starboard machined telemetry corner bracket & rising forge sparks
  const sparks: [number, number, number, string, string][] = [
    [-18, 86, 2.2, 'sc-cc-s1', 'url(#sc-cc-spark-hot)'],
    [-34, 92, 1.8, 'sc-cc-s2', 'url(#sc-cc-spark-hot)'],
    [-54, 88, 1.5, 'sc-cc-s3', 'url(#sc-cc-spark-hot)'],
    [-25, 96, 1.4, 'sc-cc-s4', 'url(#sc-cc-spark-hot)'],
    [-70, 94, 1.7, 'sc-cc-s5', 'url(#sc-cc-spark-arc)'],
    [-42, 95, 2.0, 'sc-cc-s6', 'url(#sc-cc-spark-hot)'],
  ];

  const starboard = el(
    'svg',
    { x: '100%', y: '0', width: '1', height: '1', overflow: 'visible' },
    // Machined corner L-bracket + precision index ticks
    el('path', { d: 'M-46 10h34l2 2v18', stroke: '#ffffff', 'stroke-opacity': 0.14, 'stroke-width': 1 }),
    el('path', { d: 'M-42 14h22m-32-4v3m-6-3v2m-6-2v2', stroke: '#ff7a2b', 'stroke-opacity': 0.34, 'stroke-width': 1 }),
    el('path', { d: 'M-14 36v14m0 5v6', stroke: '#7484ff', 'stroke-opacity': 0.24, 'stroke-width': 1 }),
    // Calm telemetry LED dot inside corner bracket
    el('circle', { class: 'sc-cc-led-halo', cx: -16, cy: 16, r: 5, fill: '#ff6a1f', opacity: 0.25 }),
    el('circle', { class: 'sc-cc-led', cx: -16, cy: 16, r: 1.6, fill: '#ff975d' }),
    // Rising embers
    ...sparks.map(([cx, cy, r, cls, fill]) => el('g', { class: `sc-cc-spark ${cls}` }, el('circle', { cx, cy, r: r * 2.1, fill, opacity: 0.55 }), el('circle', { cx, cy, r: r * 0.65, fill: '#fff5e4' }))),
  );

  return el('svg', { class: 'dash-side-fx-svg', width: '100%', height: '100%', fill: 'none', 'aria-hidden': 'true' }, defs, hearth, sheen, starboard);
}
