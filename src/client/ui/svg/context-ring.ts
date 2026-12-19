import { svgEl } from './dom';
export type ContextRing = { svg: SVGSVGElement; paint(percent: number, zone: number): void };
/** A 16px ring filled to the context share, with a tick at the long-context zone. */
export function contextRing(): ContextRing {
  const arc = svgEl('circle', { class: 'arc', cx: 8, cy: 8, r: 6, pathLength: 100, transform: 'rotate(-90 8 8)' });
  const tick = svgEl('line', { class: 'tick', x1: 8, y1: 0.5, x2: 8, y2: 3.5 });
  const svg = svgEl('svg', { class: 'dash-context-ring', viewBox: '0 0 16 16', width: 16, height: 16, 'aria-hidden': 'true' }, svgEl('circle', { class: 'track', cx: 8, cy: 8, r: 6 }), arc, tick);
  return {
    svg,
    paint(percent, zone) {
      arc.setAttribute('stroke-dasharray', `${percent} 100`);
      tick.setAttribute('transform', `rotate(${zone * 3.6} 8 8)`);
    },
  };
}
