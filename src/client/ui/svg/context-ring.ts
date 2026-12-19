import { svgEl } from './dom';
export type ContextRing = { svg: SVGSVGElement; paint(percent: number): void };
/** A 16px ring filled to the context share. */
export function contextRing(): ContextRing {
  const arc = svgEl('circle', { class: 'arc', cx: 8, cy: 8, r: 6, pathLength: 100, transform: 'rotate(-90 8 8)' });
  const svg = svgEl('svg', { class: 'dash-context-ring', viewBox: '0 0 16 16', width: 16, height: 16, 'aria-hidden': 'true' }, svgEl('circle', { class: 'track', cx: 8, cy: 8, r: 6 }), arc);
  return {
    svg,
    paint(percent) {
      arc.setAttribute('stroke-dasharray', `${percent} 100`);
    },
  };
}
