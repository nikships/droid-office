import type { Programme } from './concert';
import { h } from './dom';

export function bliss(): Programme {
  const blocks = h('div.bliss-boot', {}, h('strong', {}, 'BLISS'), h('div.bliss-boot-bar', {}, h('i'), h('i'), h('i')));
  return {
    id: 'bliss',
    title: 'BLISS (WINDOWS XP)',
    recording: new URL('../audio/bliss.mp3', import.meta.url),
    // The stage reports no steps, so the bar only says that it is busy, as it did in 2001.
    art: { el: blocks, fill: () => undefined },
    say: () => 'Preparing the stage…',
  };
}

export function blissCard(play: () => void) {
  return h(
    'section.bliss-card',
    { 'aria-label': 'BLISS (WINDOWS XP)' },
    h('span.bliss-sleeve', { 'aria-hidden': 'true' }),
    h('div.bliss-text', {}, h('strong', {}, 'BLISS (WINDOWS XP)'), h('span', {}, 'anabology · 3:01 · Moving camera and flashing lights')),
    h('button.btn', { type: 'button', 'aria-label': 'Play BLISS', onclick: play }, 'Play show'),
  );
}
