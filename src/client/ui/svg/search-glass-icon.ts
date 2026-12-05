import { svgEl } from './dom';

/** The magnifying glass SVG at the start of the command palette search row. */
export function searchGlassIcon(): SVGSVGElement {
  return svgEl('svg', { viewBox: '0 0 24 24', width: 18, height: 18 }, svgEl('circle', { cx: 11, cy: 11, r: 6.5 }), svgEl('path', { d: 'm16 16 4.5 4.5' }));
}
