import type { WorkerInfo, WorkerStatus } from '../../shared/protocol';
import { statusIcon, workerStatusIcon } from '../ui/svg/status-icons';
import { h } from '../ui/dom';
/** A worker's colour, ringed and pulsing by status; `plain` beside a status icon, which says that itself. */
export function workerDot(w: WorkerInfo, plain = false) {
  return statusDot(w.status, w.color, plain);
}

/** A status dot in a colour: for a building agent's subagent, which may sit on another floor, its lead's. */
export function statusDot(status: WorkerStatus, color: string, plain = false) {
  const el = h(plain ? 'span.dash-dot.plain' : 'span.dash-dot', { 'data-status': status, 'aria-hidden': 'true' });
  el.style.setProperty('--who', color);
  return el;
}

export { statusIcon, workerStatusIcon };
