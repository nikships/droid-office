// Shared SVG DOM primitives for client UI artwork and icons. Safe to import in Node with no DOM access at load time.

export const SVG_NS = 'http://www.w3.org/2000/svg';

export type SvgAttrs = Record<string, string | number | undefined>;

/** Creates an SVG element in the SVG namespace, sets defined attributes, and appends any child nodes. */
export function svgEl<K extends keyof SVGElementTagNameMap>(tag: K, attrs: SvgAttrs = {}, ...children: Node[]): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== undefined) node.setAttribute(k, String(v));
  }
  if (children.length) node.append(...children);
  return node;
}

/** Creates an SVG gradient `<stop>` element. */
export function svgStop(offset: string | number, color: string, opacity?: number): SVGStopElement {
  return svgEl('stop', { offset, 'stop-color': color, 'stop-opacity': opacity });
}

export interface StrokeSvgOptions {
  size?: number;
  strokeWidth?: number;
  className?: string;
  viewBox?: string;
}

/** Creates a 24-unit stroke `<svg>` icon hidden from screen readers, populated from `paths`. */
export function strokeSvg(paths: string, { size = 16, strokeWidth = 1.75, className = 'icon', viewBox = '0 0 24 24' }: StrokeSvgOptions = {}): SVGSVGElement {
  const svg = svgEl('svg', {
    viewBox,
    width: size,
    height: size,
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': strokeWidth,
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
    class: className,
  });
  svg.innerHTML = paths;
  return svg;
}
