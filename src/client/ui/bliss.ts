import { type Programme, sayStep } from './concert';
import { h } from './dom';

// The kit first, then the places in running order.
const BUILDING = [
  'Starting up',
  'Dusting your desktop',
  'Teaching the icons to dance',
  'Straightening one piece of wire',
  'Opening every window, so there is something to close',
  'Growing the pipes',
  'Reading every line before saying yes',
  'Tucking in the night shift',
  'Looking up “happy”',
  'Switching on a city',
  'Booking Yellowstone',
  'Planting the grass, one blade at a time',
  'Checking that the hill is real',
  'Making it safe to turn off',
];
const REHEARSING = ['About 1 minute remaining', 'About 47 years remaining', 'About 4 seconds remaining', 'About 9 minutes remaining', 'Please let go of the mouse'];

const HILL = '/bliss/hill.webp';
/** Cells across the picture at each pass of the download. */
const PASSES = [5, 10, 20, 40, 80, 160, 320, 1200];

/** The hill arrives the way pictures did in 2001: a blur of squares, then a finer pass from the top, and again. */
function download() {
  const canvas = h('canvas', { width: 1200, height: 750 });
  const small = h('canvas');
  let whole: ImageBitmap | null = null;
  let fraction = 0;
  const paint = () => {
    const screen = canvas.getContext('2d')!;
    const cell = small.getContext('2d')!;
    if (!whole) return;
    screen.imageSmoothingEnabled = false;
    const at = Math.min(PASSES.length - 1e-6, fraction * PASSES.length);
    const pass = Math.floor(at);
    const draw = (across: number, down: number) => {
      small.width = across;
      small.height = Math.round((across * canvas.height) / canvas.width);
      cell.imageSmoothingQuality = 'high';
      cell.drawImage(whole!, 0, 0, small.width, small.height);
      const rows = Math.ceil(small.height * down);
      screen.drawImage(small, 0, 0, across, rows, 0, 0, canvas.width, (rows / small.height) * canvas.height);
    };
    if (pass) draw(PASSES[pass - 1], 1);
    draw(PASSES[pass], at - pass);
  };
  void fetch(HILL)
    .then(async (response) => createImageBitmap(await response.blob(), { resizeWidth: canvas.width, resizeHeight: canvas.height, resizeQuality: 'high' }))
    .then(
      (picture) => {
        whole = picture;
        paint();
      },
      () => undefined,
    );
  const el = h('div.bl-boot', {}, h('div.bl-boot-title'), h('div.bl-boot-picture', {}, canvas));
  return {
    el,
    fill(now: number) {
      fraction = now;
      paint();
    },
  };
}

export function bliss(): Programme {
  return {
    id: 'bliss',
    title: 'BLISS (WINDOWS XP)',
    recording: new URL('../audio/bliss.mp3', import.meta.url),
    art: download(),
    say: sayStep(BUILDING, REHEARSING),
    throws: 'a window',
    threw: (n) => (n === 1 ? 'You threw one window. It closed.' : `You threw ${n} windows. All of them closed.`),
    card: (title) => h('div.bl-card', {}, h('i.bl-card-icon'), h('span', {}, title), h('i.bl-card-min'), h('i.bl-card-max'), h('i.bl-card-close')),
    captions: async (soft) => (await import('./bliss-lyrics')).blissLyrics(soft),
  };
}

/** The other headliner: a picture of a hill and an offer of help. */
export function blissFeature({ start }: { start(): void }) {
  const button = (label: string) => h('button', { type: 'button', 'aria-label': `${label}: start BLISS`, 'aria-describedby': 'concert-notice', onclick: start }, label);
  return h(
    'section.bl-feature',
    { 'aria-label': 'BLISS (WINDOWS XP), a concert' },
    h(
      'div.bl-poster',
      {},
      h('img', { src: HILL, alt: '', draggable: 'false' }),
      h('div.bl-title', {}, h('strong', {}, 'Bliss'), h('span', {}, 'Windows XP')),
      h('div.bl-balloon.bl-offer', {}, h('p', {}, 'It looks like you’re trying to go outside.', h('br'), 'Would you like help?'), h('div', {}, button('Yes'), button('Also yes'))),
    ),
  );
}
