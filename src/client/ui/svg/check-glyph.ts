import { svgEl } from './dom';

/** Compact checkmark glyph used inside appearance theme gallery tiles. */
export function checkGlyph(): SVGSVGElement {
  return svgEl(
    'svg',
    { viewBox: '0 0 12 12', width: 10, height: 10, 'aria-hidden': 'true' },
    svgEl('path', { d: 'M2.3 6.2 4.9 8.8 9.7 3.4', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.9, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }),
  );
}
