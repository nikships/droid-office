import type { FactoryMetricSample } from '../../../shared/factory-computers';
import { svgEl } from './dom';

/** Compact 100×4 load bar SVG used on Droid Computer overview cards. */
export function computerLoadBarSvg(pct: number): SVGSVGElement {
  return svgEl('svg', { viewBox: '0 0 100 4', preserveAspectRatio: 'none', 'aria-hidden': 'true' }, svgEl('rect', { class: 'cmp-bar-track', width: 100, height: 4 }), svgEl('rect', { class: 'cmp-bar-fill', width: pct, height: 4 }));
}

/** Filled-line telemetry SVG for one Droid Computer metric, broken across asleep gaps. */
export function computerTelemetryChartSvg(name: string, samples: FactoryMetricSample[], value: (s: FactoryMetricSample) => number, hours: number, start: number, end: number): SVGSVGElement {
  const W = 600;
  const H = 120;
  const x = (at: number) => ((at - start) / (end - start)) * W;
  const y = (v: number) => H - (Math.max(0, Math.min(100, v)) / 100) * H;
  const runs: FactoryMetricSample[][] = [];
  for (const s of samples) {
    const run = runs[runs.length - 1];
    if (run && s.at - run[run.length - 1].at <= 16 * 60_000) run.push(s);
    else runs.push([s]);
  }
  const paths: SVGElement[] = [svgEl('line', { x1: 0, y1: y(90), x2: W, y2: y(90), class: 'grid' })];
  for (const run of runs) {
    const line = run.map((s, i) => `${i ? 'L' : 'M'}${x(s.at).toFixed(1)},${y(value(s)).toFixed(1)}`).join('');
    if (run.length > 1) paths.push(svgEl('path', { d: `${line}L${x(run[run.length - 1].at).toFixed(1)},${H}L${x(run[0].at).toFixed(1)},${H}Z`, class: 'fill' }));
    paths.push(svgEl('path', { d: run.length > 1 ? line : `M${x(run[0].at) - 1},${y(value(run[0]))}h2`, class: 'line' }));
  }
  return svgEl('svg', { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none', role: 'img', 'aria-label': `${name} over the last ${hours} hours` }, ...paths);
}
