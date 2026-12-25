import type { ConcertId, Programme } from './concert';
import { h } from './dom';
import { readStorage, writeStorage } from './kit';

const KEY = 'droid-office.concert-tickets';
/** What is kept of a night out: the stub, as it was handed back. */
export type Stub = { number: number; when: string; lines: readonly string[] };
type Drawer = { bought: number; stubs: Partial<Record<ConcertId, Stub>> };
const drawer = (): Drawer => readStorage<Drawer>(KEY, { bought: 0, stubs: {} });
export const stubOf = (id: ConcertId): Stub | null => drawer().stubs[id] ?? null;

/** Seconds the stub stays out before it goes in the drawer by itself. */
const SHOWN = 16;
/** Milliseconds from the punch to the last of the ticket. */
const TORN = 1500;

const today = () => new Date().toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const party = (friends: readonly string[]) =>
  !friends.length ? 'You, and four strangers' : friends.length > 2 ? `You, ${friends[0]} and ${friends.length - 1} more` : `You${friends.length > 1 ? `, ${friends[0]}` : ''} and ${friends.at(-1)}`;

/** Bars from the ticket's own number, so no two tickets have the same. */
function bars(number: number) {
  const el = h('i.ticket-bars', { 'aria-hidden': 'true' });
  const stops: string[] = [];
  let [x, seed] = [0, number * 7919 + 13];
  while (x < 100) {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    const [ink, gap] = [0.9 + (seed % 5) * 0.55, 0.9 + ((seed >> 5) % 4) * 0.6];
    stops.push(`currentColor ${x}% ${x + ink}%`, `transparent ${x + ink}% ${x + ink + gap}%`);
    x += ink + gap;
  }
  el.style.backgroundImage = `linear-gradient(90deg, ${stops.join(', ')})`;
  return el;
}
const numbered = (number: number) => h('div.ticket-end', {}, bars(number), h('span', {}, `No. ${String(number).padStart(4, '0')}`));
const fact = (name: string, value: string) => h('div', {}, h('dt', {}, name), h('dd', { title: value }, value));

/**
 * The ticket for a show that is still being built around an office that goes on as usual. It prints as fast as the show
 * is built: all of it is out when the doors open.
 */
export function doors({ id, title, art, say }: Programme, friends: readonly string[], cancel: () => void) {
  const { bought, stubs } = drawer();
  const number = bought + 1;
  writeStorage(KEY, { bought: number, stubs });
  const line = h('span.concert-say', { role: 'status' }, 'One ticket, coming up');
  const paper = h(
    'div.ticket',
    { class: `concert-${id}` },
    h(
      'div.ticket-main',
      {},
      h('div.ticket-art', {}, art.el),
      h('strong.ticket-title', {}, title),
      h('dl.ticket-facts', {}, fact('When', `${today()}, now`), fact('Where', 'By the jukebox'), fact('Admits', party(friends)), fact('Place', 'Standing, at the front')),
    ),
    numbered(number),
  );
  const feed = h('div.concert-feed', { role: 'progressbar', 'aria-label': `Preparing ${title}`, 'aria-valuemin': 0, 'aria-valuemax': 100 }, paper);
  const el = h('div.concert-doors', {}, feed, h('div.concert-slot', {}, h('i.concert-lamp', { 'aria-hidden': 'true' }), line, h('button.btn.sm.ghost', { type: 'button', onclick: cancel }, 'Cancel')));
  document.getElementById('app')!.append(el);
  const parts = { sound: 0, stage: 0 };
  const fill = () => {
    const fraction = parts.sound * 0.1 + parts.stage * 0.9;
    art.fill(Math.min(1, fraction * 1.6));
    paper.style.setProperty('--out', String(0.1 + 0.9 * fraction));
    feed.setAttribute('aria-valuenow', String(Math.round(fraction * 100)));
  };
  fill();
  let open = false;
  return {
    number,
    get ready() {
      return parts.sound * 0.1 + parts.stage * 0.9;
    },
    sound: (fraction: number) => void ((parts.sound = fraction), fill()),
    stage: (done: number, of: number) => void ((parts.stage = done / of), (line.textContent = say(done, of)), fill()),
    say(text: string) {
      line.textContent = text;
      el.classList.add('waits');
    },
    /** Punched and torn: the door keeps one half, and the owner the other until they are back. */
    punch() {
      open = true;
      line.textContent = 'Doors are open';
      el.classList.remove('waits');
      el.classList.add('open');
      setTimeout(() => el.remove(), TORN);
    },
    /** Once it is punched it goes by itself. */
    remove: () => void (open || el.remove()),
  };
}

/** Handed back at the end, with what they did there. */
export function handBack({ id, title }: Programme, number: number, lines: readonly string[]) {
  const kept = drawer();
  const stub: Stub = { number, when: today(), lines };
  writeStorage(KEY, { ...kept, stubs: { ...kept.stubs, [id]: stub } });
  if (!lines.length) return;
  const away = () => {
    if (el.classList.contains('gone')) return;
    el.classList.add('gone');
    setTimeout(() => el.remove(), 500);
  };
  const el = h(
    'div.concert-stub',
    { role: 'status' },
    h(
      'div.ticket',
      { class: `concert-${id}` },
      h('button.ticket-close', { type: 'button', 'aria-label': 'Put the ticket away', onclick: away }, '✕'),
      h('div.ticket-main', {}, h('span.ticket-when', {}, stub.when), h('strong.ticket-title', {}, title), h('ul.ticket-lines', {}, ...lines.map((text) => h('li', {}, text)))),
      numbered(number),
    ),
  );
  document.getElementById('app')!.append(el);
  let left = SHOWN * 1000;
  let since = performance.now();
  let timer = setTimeout(away, left);
  el.addEventListener('pointerenter', () => void (clearTimeout(timer), (left -= performance.now() - since)));
  el.addEventListener('pointerleave', () => void ((since = performance.now()), (timer = setTimeout(away, Math.max(2500, left)))));
}

/** The last stub, tucked into the frame of its poster. */
export function tucked(id: ConcertId) {
  const stub = stubOf(id);
  if (!stub?.lines.length) return null;
  return h('div.ticket-tucked', { title: [`${stub.when}, No. ${String(stub.number).padStart(4, '0')}`, ...stub.lines].join('\n') }, h('span.ticket-when', {}, stub.when), h('span', {}, stub.lines[0]));
}
