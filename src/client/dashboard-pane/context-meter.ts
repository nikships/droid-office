import type { ContextMeter, ContextZone } from '../../shared/thread-live';
import { h } from '../ui/dom';
import { contextRing } from '../ui/svg/context-ring';
let cards = 0;
/** The pane header's context meter: ring and token text, with a hover and focus card. Hidden while nothing is known. */
export function createContextMeter() {
  const ring = contextRing();
  const full = h('span.dash-context-full');
  const brief = h('span.dash-context-brief');
  const cardId = `dash-context-card-${++cards}`;
  const detail = h('span.dash-context-detail');
  const fill = h('span.dash-context-fill');
  const tick = h('i.dash-context-tick');
  const room = h('span.dash-context-room');
  const note = h('span.dash-context-note', {}, 'Responses can get less reliable as context fills.');
  const model = h('span.dash-context-model');
  const card = h('span.dash-context-card', { id: cardId, role: 'tooltip' }, h('b', {}, 'Context'), detail, h('span.dash-context-bar', {}, fill, tick), room, note, model);
  const meter = h('span.dash-context-meter', { role: 'meter', tabindex: '0', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-describedby': cardId }, ring.svg, h('span.dash-context-text', {}, full, brief));
  const el = h('span.dash-context', { hidden: true }, meter, card);
  let key = '';
  return {
    el,
    paint(reading: ContextMeter | undefined, zone: ContextZone, modelName: string | undefined) {
      const next = JSON.stringify([reading, zone, modelName]);
      if (next === key) return;
      key = next;
      el.hidden = !reading;
      if (!reading) return;
      void ((el.dataset.tone = reading.tone), (el.dataset.unit = reading.unit), el.classList.toggle('no-zone', zone === 0), ring.paint(reading.percent, zone), (full.textContent = reading.text), (brief.textContent = reading.brief));
      void (meter.setAttribute('aria-valuenow', String(reading.percent)), meter.setAttribute('aria-valuetext', reading.detail), meter.setAttribute('aria-label', reading.label));
      void ((detail.textContent = reading.detail), (room.textContent = reading.room), (note.hidden = !reading.past), (model.textContent = modelName ?? ''), (model.hidden = !modelName));
      void (el.style.setProperty('--used', `${reading.percent}%`), el.style.setProperty('--zone', `${zone}%`));
    },
  };
}
