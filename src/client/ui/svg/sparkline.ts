import { svgEl } from './dom';

/** Renders a `<json-render>` Sparkline series as an accessible SVG with filled area, stroke, and end dot. */
export function sparklineSvg(nums: number[], formatNumber: (n: number) => string): SVGSVGElement {
  const width = 120;
  const height = 32;
  const pad = 3;
  const min = Math.min(...nums);
  const max = Math.max(...nums);
  const span = max - min;

  const coords = nums.map((v, idx) => {
    const x = nums.length === 1 ? width / 2 : pad + (idx / (nums.length - 1)) * (width - pad * 2);
    const y = span === 0 ? height / 2 : height - pad - ((v - min) / span) * (height - pad * 2);
    return [Number(x.toFixed(2)), Number(y.toFixed(2))] as const;
  });

  const shapes: SVGElement[] = [];
  if (coords.length >= 2) {
    const polyPoints = coords.map(([x, y]) => `${x},${y}`).join(' ');
    shapes.push(
      svgEl('polygon', { class: 'jr-sparkline-area', points: `${coords[0][0]},${height - pad} ${polyPoints} ${coords[coords.length - 1][0]},${height - pad}` }),
      svgEl('polyline', { class: 'jr-sparkline-line', fill: 'none', points: polyPoints }),
    );
  } else {
    shapes.push(svgEl('line', { class: 'jr-sparkline-line', x1: pad, y1: height / 2, x2: width - pad, y2: height / 2 }));
  }

  const last = coords[coords.length - 1];
  shapes.push(svgEl('circle', { class: 'jr-sparkline-dot', cx: last[0], cy: last[1], r: 2.25 }));

  return svgEl(
    'svg',
    {
      viewBox: `0 0 ${width} ${height}`,
      class: 'jr-sparkline-svg',
      role: 'img',
      'aria-label': `Sparkline from ${formatNumber(nums[0])} to ${formatNumber(nums[nums.length - 1])} (min ${formatNumber(min)}, max ${formatNumber(max)})`,
    },
    ...shapes,
  );
}
