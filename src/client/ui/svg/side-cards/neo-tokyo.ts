import { svgEl as el, svgStop as stop } from '../dom';

/** Neo Tokyo: Shibaura wet glass neon reflections, sliding raindrops, canal ripples and glass sheen. */
export function neoTokyoSvg(): SVGSVGElement {
  const defs = el(
    'defs',
    {},
    el('linearGradient', { id: 'sc-nt-cyan', x1: '0', y1: '0', x2: '0', y2: '1' }, stop('0%', '#83f5ff', 0.92), stop('52%', '#39caee', 0.55), stop('100%', '#39caee', 0)),
    el('linearGradient', { id: 'sc-nt-rose', x1: '0', y1: '0', x2: '0', y2: '1' }, stop('0%', '#ff82bd', 0.88), stop('60%', '#ff428a', 0.4), stop('100%', '#ff428a', 0)),
    el('linearGradient', { id: 'sc-nt-drop-c', x1: '0', y1: '0', x2: '0', y2: '1' }, stop('0%', '#9feaff', 0), stop('70%', '#9feaff', 0.55), stop('100%', '#ffffff', 0.95)),
    el('linearGradient', { id: 'sc-nt-drop-r', x1: '0', y1: '0', x2: '0', y2: '1' }, stop('0%', '#ff8cc0', 0), stop('70%', '#ff8cc0', 0.5), stop('100%', '#ffd8ec', 0.9)),
    el(
      'linearGradient',
      { id: 'sc-nt-sheen', x1: '0', y1: '0', x2: '1', y2: '0.4' },
      stop('0%', '#2fe0ff', 0),
      stop('46%', '#2fe0ff', 0),
      stop('50%', '#9feaff', 0.09),
      stop('54%', '#ff599d', 0.06),
      stop('60%', '#ff599d', 0),
      stop('100%', '#ff599d', 0),
    ),
  );

  const sheen = el('rect', { class: 'sc-nt-sheen', x: '-60%', y: '-20%', width: '220%', height: '140%', fill: 'url(#sc-nt-sheen)' });

  // Vertical neon reflections + sliding rain streaks on the starboard wet glass
  const drops: [number, number, number, string, string][] = [
    [-12, 20, 0.95, 'sc-nt-r1', 'url(#sc-nt-drop-c)'],
    [-25, 26, 1.0, 'sc-nt-r2', 'url(#sc-nt-drop-r)'],
    [-41, 18, 0.85, 'sc-nt-r3', 'url(#sc-nt-drop-c)'],
    [-56, 24, 0.95, 'sc-nt-r4', 'url(#sc-nt-drop-c)'],
    [-72, 16, 0.8, 'sc-nt-r5', 'url(#sc-nt-drop-r)'],
    [-19, 15, 0.8, 'sc-nt-r6', 'url(#sc-nt-drop-c)'],
    [-48, 21, 0.9, 'sc-nt-r7', 'url(#sc-nt-drop-r)'],
  ];

  const starboard = el(
    'svg',
    { x: '100%', y: '0', width: '1', height: '1', overflow: 'visible' },
    // Neon reflections in wet glass (breathing + rare subtle ballast micro-flicker on bar 2)
    el('path', { class: 'sc-nt-bar sc-nt-b1', fill: 'url(#sc-nt-cyan)', d: 'M-14 0h3v24h-3z M-13 28h1v44h-1z' }),
    el('path', { class: 'sc-nt-bar sc-nt-b2', fill: 'url(#sc-nt-cyan)', d: 'M-22 0h1v9h-1z M-22 14h1v36h-1z' }),
    el('path', { class: 'sc-nt-bar sc-nt-b3', fill: 'url(#sc-nt-rose)', d: 'M-31 0h4v13h-4z M-30 17h2v32h-2z M-37 0h1v24h-1z' }),
    el('path', { class: 'sc-nt-bar sc-nt-b4', fill: 'url(#sc-nt-cyan)', d: 'M-46 0h1.5v16h-1.5z M-46 20h1v18h-1z', opacity: 0.45 }),
    // Sliding raindrops
    ...drops.map(([x, len, w, cls, stroke]) =>
      el('g', { class: `sc-nt-rain ${cls}` }, el('line', { x1: x, y1: -len, x2: x, y2: 0, stroke, 'stroke-width': w, 'stroke-linecap': 'round' }), el('circle', { cx: x, cy: 0, r: w * 0.78, fill: '#ffffff', opacity: 0.72 })),
    ),
  );

  // Shibaura canal water reflection ripples anchored beneath the starboard neon pane
  const bottom = el(
    'svg',
    { x: '100%', y: '100%', width: '1', height: '1', overflow: 'visible' },
    el('path', { class: 'sc-nt-ripple sc-nt-rip1', stroke: '#fd65a1', 'stroke-width': 1, opacity: 0.5, d: 'M-64-13h16m5 0h12M-52-9h24' }),
    el('path', { class: 'sc-nt-ripple sc-nt-rip2', stroke: '#6bdff7', 'stroke-width': 1, opacity: 0.44, d: 'M-78-6h34m6 0h14' }),
  );

  return el('svg', { class: 'dash-side-fx-svg', width: '100%', height: '100%', fill: 'none', 'aria-hidden': 'true' }, defs, sheen, starboard, bottom);
}
