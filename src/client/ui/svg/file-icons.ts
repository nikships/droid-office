import type { FileIcon } from '../file-icons';
import { svgEl } from './dom';

function label(text: string, x: number, y: number, size: number, fill: string): SVGTextElement {
  const t = svgEl('text', { x, y, 'font-size': size, fill, 'text-anchor': 'middle', 'font-weight': 700, 'font-family': 'var(--font-sans)', 'letter-spacing': '-0.02em' });
  t.textContent = text;
  return t;
}

/** A 16px icon node for `icon`; `open` draws a folder open. */
export function iconSvg(icon: FileIcon, open = false): SVGSVGElement {
  const svg = svgEl('svg', { viewBox: '0 0 16 16', width: 16, height: 16, class: 'ft-icon', 'aria-hidden': 'true', focusable: 'false' });
  const { color } = icon;
  switch (icon.shape) {
    case 'badge': {
      const text = icon.label ?? '';
      svg.append(svgEl('rect', { x: 1, y: 2.5, width: 14, height: 11, rx: 2.2, fill: color }));
      const size = text.length >= 3 ? 5.6 : text.length === 2 ? 7 : 8.2;
      svg.append(label(text, 8, text.length >= 3 ? 10.2 : 10.7, size, icon.darkText ? '#141414' : '#ffffff'));
      break;
    }
    case 'page': {
      svg.append(svgEl('path', { d: 'M3.5 1.5h6l3 3v10h-9z', fill: 'none', stroke: color, 'stroke-width': 1.2, 'stroke-linejoin': 'round' }));
      svg.append(svgEl('path', { d: 'M9.5 1.5v3h3', fill: 'none', stroke: color, 'stroke-width': 1.2, 'stroke-linejoin': 'round' }));
      if (icon.label) svg.append(label(icon.label, 8, 12.2, icon.label.length >= 3 ? 4.4 : icon.label.length === 2 ? 5.2 : 6.6, color));
      else svg.append(svgEl('path', { d: 'M5.5 8h5M5.5 10.2h5M5.5 12.4h3', stroke: color, 'stroke-width': 1, 'stroke-linecap': 'round', opacity: 0.8 }));
      break;
    }
    case 'cog':
      svg.append(svgEl('circle', { cx: 8, cy: 8, r: 5, fill: 'none', stroke: color, 'stroke-width': 2.4, 'stroke-dasharray': '2.2 1.73' }));
      svg.append(svgEl('circle', { cx: 8, cy: 8, r: 3.6, fill: 'none', stroke: color, 'stroke-width': 1.3 }));
      svg.append(svgEl('circle', { cx: 8, cy: 8, r: 1.2, fill: color }));
      break;
    case 'lock':
      svg.append(svgEl('path', { d: 'M5.2 7V5.2a2.8 2.8 0 0 1 5.6 0V7', fill: 'none', stroke: color, 'stroke-width': 1.4 }));
      svg.append(svgEl('rect', { x: 3.5, y: 7, width: 9, height: 7, rx: 1.5, fill: color }));
      svg.append(svgEl('circle', { cx: 8, cy: 10.5, r: 1.1, fill: '#141414' }));
      break;
    case 'info':
      svg.append(svgEl('circle', { cx: 8, cy: 8, r: 6.3, fill: color }));
      svg.append(svgEl('circle', { cx: 8, cy: 5, r: 1.05, fill: '#141414' }));
      svg.append(svgEl('rect', { x: 7.1, y: 6.9, width: 1.8, height: 5, rx: 0.6, fill: '#141414' }));
      break;
    case 'braces':
      svg.append(
        svgEl('path', {
          d: 'M5.5 2.5c-1.6 0-2 .7-2 2v1.6c0 1-.5 1.6-1.5 1.9 1 .3 1.5.9 1.5 1.9v1.6c0 1.3.4 2 2 2M10.5 2.5c1.6 0 2 .7 2 2v1.6c0 1 .5 1.6 1.5 1.9-1 .3-1.5.9-1.5 1.9v1.6c0 1.3-.4 2-2 2',
          fill: 'none',
          stroke: color,
          'stroke-width': 1.4,
          'stroke-linecap': 'round',
        }),
      );
      svg.append(svgEl('circle', { cx: 8, cy: 8, r: 1, fill: color }));
      break;
    case 'folder':
      if (open) {
        svg.append(svgEl('path', { d: 'M1.5 12.5v-9a1 1 0 0 1 1-1h3.2l1.5 1.5h5.3a1 1 0 0 1 1 1v1.5', fill: 'none', stroke: color, 'stroke-width': 1.2, 'stroke-linejoin': 'round' }));
        svg.append(svgEl('path', { d: 'M1.5 12.5l2-6h11.5l-2 6z', fill: color, 'fill-opacity': 0.35, stroke: color, 'stroke-width': 1.2, 'stroke-linejoin': 'round' }));
      } else {
        svg.append(svgEl('path', { d: 'M1.5 3.5a1 1 0 0 1 1-1h3.2l1.5 1.5h6.3a1 1 0 0 1 1 1v7.5a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1z', fill: color, 'fill-opacity': 0.35, stroke: color, 'stroke-width': 1.2, 'stroke-linejoin': 'round' }));
      }
      break;
  }
  return svg;
}

/** Small line glyphs for the tree's toolbar and chevrons, in the current text color. */
export type ToolGlyph = 'chevron' | 'collapse' | 'expand' | 'locate' | 'refresh' | 'search' | 'files';

export const GLYPH_PATHS: Record<ToolGlyph, string> = {
  chevron: 'M6 4l4 4-4 4',
  collapse: 'M4 3l4 4 4-4M4 13l4-4 4 4',
  expand: 'M4 6l4-4 4 4M4 10l4 4 4-4',
  locate: 'M8 1.5v3M8 11.5v3M1.5 8h3M11.5 8h3M8 5a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
  refresh: 'M13 8a5 5 0 1 1-1.5-3.6M13 2.5v3h-3',
  search: 'M7 2.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9zM10.3 10.3l3.2 3.2',
  files: 'M3.5 1.5h6l3 3v10h-9zM9.5 1.5v3h3',
};

export function glyph(name: ToolGlyph, cls = 'ft-glyph'): SVGSVGElement {
  return svgEl(
    'svg',
    { viewBox: '0 0 16 16', width: 16, height: 16, class: cls, 'aria-hidden': 'true', focusable: 'false' },
    svgEl('path', { d: GLYPH_PATHS[name], fill: 'none', stroke: 'currentColor', 'stroke-width': 1.5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }),
  );
}
