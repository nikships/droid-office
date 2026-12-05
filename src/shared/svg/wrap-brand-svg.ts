// Preserve the whitespace and attributes of the bundled Factory brand kit SVG files.
export function wrapBrandSvg(viewBox: string, inner: string): string {
  return `<svg preserveAspectRatio="xMidYMid meet" width="100%" height="100%" overflow="visible" style="display: block;" viewBox="${viewBox}" fill="none" xmlns="http://www.w3.org/2000/svg">\n${inner}\n</svg>\n`;
}
