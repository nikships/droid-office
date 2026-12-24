import { JUKEBOX_TUNES } from '../../shared/jukebox';
import { store } from '../state';
import type { Programme } from './concert';
import { h } from './dom';
import { plural, toggle } from './kit';
import { posterBack, posterFront } from './svg/whitepill';

// One line per step of the build, in running order. The second pass compiles each act.
const BUILDING = [
  'Pairing Skynet’s socks',
  'Unrolling the farmland, all the way round',
  'Ironing the leather jacket',
  'Setting the doomsday clock to a minute to five',
  'Waking the headliner',
  'Fitting a sky inside a pill',
  'Delivering castle bricks',
  'Branching off the darkest timeline',
  'Mowing the wheat, carefully',
  'Folding one sheet of paper',
  'Counting 14,000,605 stars',
  'Inviting everybody back',
  'Setting one clock to 2:14',
  'Putting the pill inside the pill',
];
const REHEARSING = ['Testing the lights', 'Tuning the crowd', 'Rehearsing the robots', 'Cancelling the apocalypse', 'Clearing your calendar'];

export function sayStep(done: number, of: number): string {
  const acts = (of - 1) / 2;
  if (done <= acts) return BUILDING[done - 1] ?? 'Raising the stage';
  return REHEARSING[Math.min(REHEARSING.length - 1, Math.floor(((done - acts - 1) / (acts + 1)) * REHEARSING.length))];
}

export function whitepill(): Programme {
  const filling = h('i');
  const el = h('div.wp-dose', {}, filling, h('span', {}, 'WHITEPILL'));
  return {
    id: 'whitepill',
    title: 'WHITEPILL',
    recording: new URL('../audio/whitepill.mp3', import.meta.url),
    art: { el, fill: (fraction) => void (filling.style.transform = `translateX(${(fraction - 1) * 100}%)`) },
    say: sayStep,
    afterglow: true,
    // The word timings are only wanted once a show starts.
    captions: async (soft) => (await import('./whitepill-lyrics')).lyricScreen(soft),
  };
}

/** The headline event: three pills on the concert poster. */
export function whitepillFeature({ start, tune }: { start(): void; tune(track: string): void }) {
  const soft = toggle({ id: 'concert-soft', label: 'Reduced motion', checked: matchMedia('(prefers-reduced-motion: reduce)').matches });
  const line = h('p.wp-line', { role: 'status' }, 'Three pills. The white one starts the show.');
  const take = (pill: HTMLElement, text: string) => {
    for (const other of [red, blue]) other.classList.toggle('taken', other === pill);
    line.textContent = text;
  };
  const red = h('button.wp-pill.wp-red', { type: 'button', 'aria-label': 'Red pill', title: 'Red pill' });
  const blue = h('button.wp-pill.wp-blue', { type: 'button', 'aria-label': 'Blue pill', title: 'Blue pill' });
  const white = h('button.wp-white', { type: 'button', 'aria-label': 'White pill: start WHITEPILL', 'aria-describedby': 'wp-notice', onclick: start }, h('strong', {}, 'WHITEPILL'), h('span', {}, 'Start the show'));
  red.addEventListener('click', () => {
    const open = store.pulls.items.length;
    take(red, `You see how deep the rabbit hole goes. It’s ${open ? plural(open, 'open pull request') : 'a meeting that could have been an email'}.`);
  });
  blue.addEventListener('click', () => {
    const { id, title } = JUKEBOX_TUNES[Math.floor(Math.random() * JUKEBOX_TUNES.length)];
    tune(id);
    take(blue, `The story ends. You believe whatever you want to believe. Here’s “${title}”.`);
  });
  const el = h(
    'section.wp-feature',
    { 'aria-label': 'WHITEPILL, tonight’s concert' },
    h('div.wp-poster', {}, posterBack(), red, blue, posterFront(), white),
    line,
    h('div.wp-notice', {}, h('span', { id: 'wp-notice' }, 'anabology · 3:54 · Moving camera and flashing lights'), soft),
  );
  return { el, soft: () => soft.input.checked, focus: () => white.focus({ preventScroll: true }) };
}
