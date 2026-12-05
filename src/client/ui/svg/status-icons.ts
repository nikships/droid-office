import type { WorkerInfo } from '../../../shared/protocol';
import { STATUS_MARK_WORD, statusMark, type StatusMark } from '../../../shared/status';
import { svgEl } from './dom';

/** The shapes of each mark on a 24-unit grid, animated by style.css `.dash-status`. */
function markShapes(mark: StatusMark): SVGElement[] {
  switch (mark) {
    case 'working':
      return [3.1, 10, 16.9].map((x) => svgEl('rect', { x, y: 2, width: 4, height: 19, rx: 2 }));
    case 'starting':
      return [svgEl('path', { d: 'M12 3.4a8.6 8.6 0 1 1-8.6 8.6' })];
    case 'ready':
      return [svgEl('path', { d: 'm3.4 6.2 6.2 5.8-6.2 5.8' }), svgEl('path', { class: 'caret', d: 'M13 18.2h7.6' })];
    case 'needs_you':
    case 'blocked':
      return [svgEl('g', {}, svgEl('path', { d: 'M12 3.8v10', 'stroke-width': 3.3 }), svgEl('circle', { cx: 12, cy: 19.7, r: 2 }))];
    case 'done':
    case 'done_new':
      return [svgEl('path', { d: 'm3.4 12.5 6 6 11.2-12', pathLength: 1 })];
    case 'asleep':
      return [svgEl('path', { d: 'M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9z', 'stroke-width': 2 })];
  }
}

/** A status as a bare animated mark in its colour, read and hovered as its word. */
export function statusIcon(mark: StatusMark, size = 14): SVGSVGElement {
  const word = STATUS_MARK_WORD[mark];
  const title = svgEl('title');
  title.textContent = word;
  return svgEl('svg', { class: 'dash-status', 'data-mark': mark, viewBox: '0 0 24 24', width: size, height: size, role: 'img', 'aria-label': word }, title, ...markShapes(mark));
}

/** A worker's status icon: an Orchestrator that can't start says so with a still `!`. */
export function workerStatusIcon(w: Pick<WorkerInfo, 'status' | 'acked'>, size?: number, blocked = false): SVGSVGElement {
  return statusIcon(statusMark(w.status, w.acked, blocked), size);
}
