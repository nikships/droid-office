import { svgEl } from './dom';

/** Framed landscape picture glyph used for custom wallpaper controls in Appearance settings. */
export function pictureGlyph(): SVGSVGElement {
  return svgEl(
    'svg',
    { viewBox: '0 0 20 20', width: 18, height: 18, 'aria-hidden': 'true' },
    svgEl('rect', { x: 2.25, y: 3.25, width: 15.5, height: 13.5, rx: 2, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.4 }),
    svgEl('circle', { cx: 7, cy: 7.8, r: 1.4, fill: 'currentColor' }),
    svgEl('path', { d: 'M3 15.2 7.6 10.8 11.2 14 13.8 11.6 17 15.2', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.4, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }),
  );
}
