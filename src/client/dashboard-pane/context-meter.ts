import type { ContextMeter, ContextZone } from '../../shared/thread-live';
import { h } from '../ui/dom';
import { contextRing } from '../ui/svg/context-ring';
let cards = 0;
/** The pane's context meter: header text (with a ring from the long-context zone on), its hover and focus card, and the hairline along the pane's bottom edge. Hidden while nothing is known. */
export function createContextMeter() {
  const ring = contextRing();
  const full = h('span.dash-context-full');
  const brief = h('span.dash-context-brief');
  const cardId = `dash-context-card-${++cards}`;
  const detail = h('span.dash-context-detail');
  const bar = h('span.dash-context-bar', {}, h('span.dash-context-fill'), h('i.dash-context-tick'));
  const room = h('span.dash-context-room');
  const note = h('span.dash-context-note', {}, 'Responses can get less reliable as context fills.');
  const windowLine = h('span.dash-context-window');
  const model = h('span.dash-context-model');
  const card = h('span.dash-context-card', { id: cardId, role: 'tooltip' }, h('b', {}, 'Context'), detail, bar, room, note, windowLine, model);
  const meter = h('span.dash-context-meter', { tabindex: '0', 'aria-describedby': cardId }, ring.svg, h('span.dash-context-text', {}, full, brief));
  const el = h('span.dash-context', { hidden: true }, meter, card);
  const line = h('span.dash-context-line', { 'aria-hidden': 'true', hidden: true }, h('i.dash-context-line-fill'), h('i.dash-context-line-notch'));
  let key = '';
  return {
    el,
    /** The bottom-edge hairline, for the pane element itself. */
    line,
    paint(reading: ContextMeter | undefined, zone: ContextZone, modelName: string | undefined) {
      const next = JSON.stringify([reading, zone, modelName]);
      if (next === key) return;
      key = next;
      const percent = reading?.percent;
      const metered = percent !== undefined;
      void ((el.hidden = !reading), (line.hidden = !metered));
      if (!reading) return;
      for (const node of [el, line]) {
        void ((node.dataset.tone = reading.tone), node.classList.toggle('no-zone', zone === 0));
        void (node.style.setProperty('--used', `${percent ?? 0}%`), node.style.setProperty('--zone', `${zone}%`));
      }
      void ((el.dataset.unit = reading.unit), (full.textContent = reading.text), (brief.textContent = reading.brief), (bar.hidden = !metered));
      if (metered) ring.paint(percent);
      // Without a share there is no value to measure, so the reading is named rather than metered.
      meter.setAttribute('role', metered ? 'meter' : 'img');
      for (const [name, value] of Object.entries({ 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(percent), 'aria-valuetext': reading.detail })) {
        if (metered) meter.setAttribute(name, value);
        else meter.removeAttribute(name);
      }
      meter.setAttribute('aria-label', reading.label);
      void ((detail.textContent = reading.detail), (room.textContent = reading.room), (note.hidden = !reading.past), (windowLine.textContent = reading.window ?? ''), (windowLine.hidden = !reading.window));
      void ((model.textContent = modelName ?? ''), (model.hidden = !modelName));
    },
  };
}
