import type { AgentEffort } from '../../../shared/protocol';
import { DIAL_VIEWBOX, dialGeometry } from '../../../shared/effort-dial';
import { EFFORT_LABEL } from '../effort-label';
import { svgEl } from './dom';

/** The effort dial (src/shared/effort-dial.ts) as an SVG, named "High effort" for screen readers and on hover. */
export function effortDial(effort: AgentEffort): SVGSVGElement {
  const g = dialGeometry(effort);
  const label = `${EFFORT_LABEL[effort]} effort`;
  const title = svgEl('title');
  title.textContent = label;
  const line = (l: { x1: number; y1: number; x2: number; y2: number }, cls: string) => svgEl('line', { class: cls, ...l });
  return svgEl(
    'svg',
    { class: 'effort-dial', viewBox: DIAL_VIEWBOX.join(' '), width: DIAL_VIEWBOX[2], height: DIAL_VIEWBOX[3], role: 'img', 'aria-label': label, 'data-effort': effort },
    title,
    ...g.ticks.map((t) => line(t, 'effort-dial-tick')),
    svgEl('path', { class: 'effort-dial-track', d: g.track }),
    svgEl('path', { class: 'effort-dial-arc', d: g.arc, stroke: g.color }),
    svgEl('line', { class: 'effort-dial-needle', ...g.needle, stroke: g.color }),
    svgEl('circle', { class: 'effort-dial-hub', ...g.hub }),
  );
}
