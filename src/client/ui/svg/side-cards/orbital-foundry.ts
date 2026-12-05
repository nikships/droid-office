import { svgEl as el, svgStop as stop } from '../dom';

/** Orbital Foundry: heat-blued temper sweep, riveted chamfered deck plate, forge under-glow and rising sparks. */
export function orbitalFoundrySvg(): SVGSVGElement {
  const defs = el(
    'defs',
    {},
    // Straw -> bronze -> plum -> temper-blue alloy iridescence
    el(
      'linearGradient',
      { id: 'sc-of-temper', x1: '0', y1: '0', x2: '1', y2: '0.28' },
      stop('0%', '#d9b26a', 0),
      stop('34%', '#d9b26a', 0),
      stop('42%', '#d9b26a', 0.14),
      stop('48%', '#b9773f', 0.16),
      stop('54%', '#6a3f8a', 0.18),
      stop('61%', '#4f86c0', 0.2),
      stop('69%', '#4f86c0', 0),
      stop('100%', '#4f86c0', 0),
    ),
    el('radialGradient', { id: 'sc-of-hearth', cx: '96%', cy: '106%', r: '56%' }, stop('0%', '#ff5a36', 0.36), stop('36%', '#b95a2a', 0.16), stop('70%', '#222834', 0.04), stop('100%', '#131821', 0)),
    el('radialGradient', { id: 'sc-of-ember', cx: '50%', cy: '50%', r: '50%' }, stop('0%', '#fff1cf', 1), stop('42%', '#ffb347', 0.85), stop('100%', '#ff5a36', 0)),
    el('g', { id: 'sc-of-pin' }, el('circle', { r: 3.1, fill: '#080c12' }), el('circle', { cy: 0.4, r: 2.0, fill: '#6c7582' }), el('path', { d: 'm-1.1 1.2 2.2-2.2', stroke: '#1b2029', 'stroke-width': 0.9 })),
  );

  const hearth = el('rect', { class: 'sc-of-hearth', width: '100%', height: '100%', fill: 'url(#sc-of-hearth)' });
  const temper = el('rect', { class: 'sc-of-temper', x: '-65%', y: '-25%', width: '230%', height: '150%', fill: 'url(#sc-of-temper)' });

  // Chamfered alloy seam & top-left rivet
  const plateSeam = el(
    'g',
    {},
    el('path', { d: 'M2 2000V15L15 2H5000', stroke: '#060a11', 'stroke-opacity': 0.72, 'stroke-width': 3 }),
    el('path', { d: 'M4 2000V16L16 4H5000', stroke: '#adb6bd', 'stroke-opacity': 0.24, 'stroke-width': 1 }),
    el('use', { href: '#sc-of-pin', x: 8, y: 8 }),
  );

  // Starboard rivet, forged deck hatch ticks and rising sparks
  const embers: [number, number, number, string][] = [
    [-16, 88, 2.0, 'sc-of-e1'],
    [-33, 94, 1.7, 'sc-of-e2'],
    [-51, 90, 1.4, 'sc-of-e3'],
    [-24, 96, 1.5, 'sc-of-e4'],
    [-64, 95, 1.8, 'sc-of-e5'],
  ];

  const starboard = el(
    'svg',
    { x: '100%', y: '0', width: '1', height: '1', overflow: 'visible' },
    el('use', { href: '#sc-of-pin', x: -8, y: 8 }),
    // Subtle forge vent louver lines on the right steel plate
    el('path', { d: 'M-30 34h16M-26 39h12M-22 44h8', stroke: '#7d8c99', 'stroke-opacity': 0.22, 'stroke-width': 1 }),
    ...embers.map(([cx, cy, r, cls]) => el('g', { class: `sc-of-ember ${cls}` }, el('circle', { cx, cy, r: r * 2.2, fill: 'url(#sc-of-ember)', opacity: 0.6 }), el('circle', { cx, cy, r: r * 0.65, fill: '#fff6de' }))),
  );

  return el('svg', { class: 'dash-side-fx-svg', width: '100%', height: '100%', fill: 'none', 'aria-hidden': 'true' }, defs, hearth, temper, plateSeam, starboard);
}
