import { JUKEBOX_TUNES } from '../../shared/jukebox';
import { store } from '../state';
import { type Programme, sayStep } from './concert';
import { h } from './dom';
import { plural } from './kit';
import { posterBack, posterFront } from './svg/whitepill';

// The kit first, then the places in running order.
const BUILDING = [
  'Pairing Skynet’s socks',
  'Setting the doomsday clock to a minute to five',
  'Unrolling the farmland, all the way round',
  'Ironing the leather jacket',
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

export function whitepill(): Programme {
  const filling = h('i');
  const el = h('div.wp-dose', {}, filling);
  return {
    id: 'whitepill',
    title: 'WHITEPILL',
    recording: new URL('../audio/whitepill.mp3', import.meta.url),
    art: { el, fill: (fraction) => void (filling.style.transform = `translateX(${(fraction - 1) * 100}%)`) },
    say: sayStep(BUILDING, REHEARSING),
    throws: 'a pill',
    threw: (n) => (n === 1 ? 'You threw one pill. Nobody swallowed it.' : `You threw ${n} pills. Nobody swallowed one.`),
    card: (title, n, of) => h('div.wp-card', {}, h('i.wp-card-pill'), h('span.wp-card-title', {}, title), h('span.wp-card-dose', {}, `${n} of ${of}`)),
    // The word timings are only wanted once a show starts.
    captions: async (soft) => (await import('./whitepill-lyrics')).whitepillLyrics(soft),
  };
}

/** The headline event: three pills on the concert poster. */
export function whitepillFeature({ start, tune }: { start(): void; tune(track: string): void }) {
  const line = h('p.wp-line', { role: 'status' }, 'Three pills. The white one starts the show.');
  const take = (pill: HTMLElement, text: string) => {
    for (const other of [red, blue]) other.classList.toggle('taken', other === pill);
    line.textContent = text;
  };
  const red = h('button.wp-pill.wp-red', { type: 'button', 'aria-label': 'Red pill', title: 'Red pill' });
  const blue = h('button.wp-pill.wp-blue', { type: 'button', 'aria-label': 'Blue pill', title: 'Blue pill' });
  const white = h('button.wp-white', { type: 'button', 'aria-label': 'White pill: start WHITEPILL', 'aria-describedby': 'concert-notice', onclick: start }, h('strong', {}, 'WHITEPILL'), h('span', {}, 'Start the show'));
  red.addEventListener('click', () => {
    const open = store.pulls.items.length;
    take(red, `You see how deep the rabbit hole goes. It’s ${open ? plural(open, 'open pull request') : 'a meeting that could have been an email'}.`);
  });
  blue.addEventListener('click', () => {
    const { id, title } = JUKEBOX_TUNES[Math.floor(Math.random() * JUKEBOX_TUNES.length)];
    tune(id);
    take(blue, `The story ends. You believe whatever you want to believe. Here’s “${title}”.`);
  });
  const el = h('section.wp-feature', { 'aria-label': 'WHITEPILL, tonight’s concert' }, h('div.wp-poster', {}, posterBack(), red, blue, posterFront(), white), line);
  return { el, focus: () => white.focus({ preventScroll: true }) };
}
