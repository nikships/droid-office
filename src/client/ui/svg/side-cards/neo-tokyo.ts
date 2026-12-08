import { svgEl as el, svgStop as stop } from '../dom';

/** Neo Tokyo: Shibaura wet glass neon reflections, canal ripples and glass sheen. */
export function neoTokyoSvg(): SVGSVGElement {
  const defs = el(
    'defs',
    {},
    el('linearGradient', { id: 'sc-nt-cyan', x1: '0', y1: '0', x2: '0', y2: '1' }, stop('0%', '#83f5ff', 0.92), stop('52%', '#39caee', 0.55), stop('100%', '#39caee', 0)),
    el('linearGradient', { id: 'sc-nt-rose', x1: '0', y1: '0', x2: '0', y2: '1' }, stop('0%', '#ff82bd', 0.88), stop('60%', '#ff428a', 0.4), stop('100%', '#ff428a', 0)),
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

  const starboard = el(
    'svg',
    { x: '100%', y: '0', width: '1', height: '1', overflow: 'visible' },
    // Neon reflections in wet glass (breathing + rare subtle ballast micro-flicker on bar 2)
    el('path', { class: 'sc-nt-bar sc-nt-b1', fill: 'url(#sc-nt-cyan)', d: 'M-14 0h3v24h-3z M-13 28h1v44h-1z' }),
    el('path', { class: 'sc-nt-bar sc-nt-b2', fill: 'url(#sc-nt-cyan)', d: 'M-22 0h1v9h-1z M-22 14h1v36h-1z' }),
    el('path', { class: 'sc-nt-bar sc-nt-b3', fill: 'url(#sc-nt-rose)', d: 'M-31 0h4v13h-4z M-30 17h2v32h-2z M-37 0h1v24h-1z' }),
    el('path', { class: 'sc-nt-bar sc-nt-b4', fill: 'url(#sc-nt-cyan)', d: 'M-46 0h1.5v16h-1.5z M-46 20h1v18h-1z', opacity: 0.45 }),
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
