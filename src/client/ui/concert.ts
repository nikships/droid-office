import { type Prompt, promptText } from '../world/concert/prompt';
import { h, openModal } from './dom';
import { toggle } from './kit';

export type ConcertId = 'whitepill' | 'bliss';
/** Something the owner can do in a show and may not have found out yet. */
export type HintId = 'move' | 'fly' | 'jump' | 'throw' | 'run' | 'emote';
export type Captions = { el: HTMLElement; update(time: number): void };
export type Programme = {
  id: ConcertId;
  title: string;
  recording: URL;
  /** The picture on the ticket. It fills up while the stage is built. */
  art: { el: HTMLElement; fill(fraction: number): void };
  /** What the stagehands are doing at this step. */
  say(done: number, of: number): string;
  /** What a click in the show throws: "a pill". */
  throws: string;
  /** What became of the ones they threw, for the stub. */
  threw(n: number): string;
  /** The name of a place, put up as somebody comes into it, in the show's own hand. */
  card(title: string, n: number, of: number): HTMLElement;
  captions?(soft: boolean): Promise<Captions>;
};
export type StartConcert = (programme: Programme, soft: boolean) => void;

/** A line for the kit and one for each act as it is built, then a few while every act is rehearsed, twice. A show of n acts reports 3n + 1 steps. */
export const sayStep = (building: readonly string[], rehearsing: readonly string[]) => (done: number, of: number) => {
  const built = (of - 1) / 3 + 1;
  if (done < built) return building[done] ?? 'Raising the stage';
  return rehearsing[Math.min(rehearsing.length - 1, Math.floor(((done - built) / (of - built)) * rehearsing.length))];
};
export const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

// A blob keeps the set list working even when the static file server doesn't
// support HTTP range requests.
export async function download(url: URL, signal: AbortSignal, progress: (fraction: number) => void) {
  const res = await fetch(url, { signal });
  if (!res.ok || !res.body) throw new Error(`Recording: ${res.status}`);
  const size = Number(res.headers.get('content-length'));
  const parts: BlobPart[] = [];
  let read = 0;
  const reader = res.body.getReader();
  for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
    parts.push(chunk.value);
    read += chunk.value.length;
    if (size) progress(Math.min(1, read / size));
  }
  progress(1);
  return new Blob(parts, { type: 'audio/mpeg' });
}

const key = (name: string) => h('span.key', {}, name);
const HINTS: Record<HintId, (programme: Programme) => (HTMLElement | string)[]> = {
  move: () => [key('W'), key('A'), key('S'), key('D'), 'to walk'],
  fly: () => [key('Space'), 'up', key('C'), 'down'],
  jump: () => [key('Space'), 'to jump'],
  throw: ({ throws }) => [key('Click'), `to throw ${throws}`],
  run: () => [key('Shift'), 'to run'],
  emote: () => [key('G'), 'to dance'],
};

const CONTROLS = new Set(['Click', 'Space', 'Shift', 'W', 'A', 'S', 'D', 'C']);
/** A prompt taken apart, so that its keys can be drawn as keys: "Hold W to swing higher". They come first, or right after "Hold". */
export function takeApart(prompt: string): { word: string; control: boolean }[] {
  const words = prompt.split(' ');
  const first = words[0] === 'Hold' ? 1 : 0;
  let last = first;
  while (CONTROLS.has(words[last]) || (last > first && /^(and|or)$/.test(words[last]) && CONTROLS.has(words[last + 1]))) last++;
  const rest = words.slice(last).join(' ');
  return [...words.slice(0, last).map((word) => ({ word, control: CONTROLS.has(word) })), ...(rest ? [{ word: rest, control: false }] : [])];
}

/** What is on the glass during a show: the words, the name of the place, and what the hands could do. */
export function stageHud(programme: Programme, captions: Captions | undefined) {
  const place = h('div.concert-place', { 'aria-live': 'polite' });
  const prompt = h('div.concert-prompt', { role: 'status' });
  const hint = h('div.concert-hint', { role: 'status' });
  const call = h('div.concert-call', { role: 'status' });
  const el = h('div.concert', { class: `concert-${programme.id}` }, captions?.el, call, h('div.concert-dot', { 'aria-hidden': 'true' }), prompt, place, hint);
  const app = document.getElementById('app')!;
  app.append(el);
  app.classList.add('in-concert');
  let asked = '';
  let named = '';
  let called = '';
  let hinted: HintId | null = null;
  return {
    update(time: number, where: { title: string; n: number; of: number }, prompting: Prompt | null, hinting: HintId | null) {
      captions?.update(time);
      const text = promptText(prompting) ?? '';
      if (text !== asked) {
        asked = text;
        // The last words fade out rather than blinking away.
        if (text) {
          prompt.classList.toggle('above', !!prompting && typeof prompting !== 'string' && !!prompting.above);
          prompt.replaceChildren(...takeApart(text).map(({ word, control }) => (control ? key(word) : h('span', {}, word))));
        }
        prompt.classList.toggle('on', !!text);
      }
      // A place without a title goes on being the last one that had one.
      if (where.title && where.title !== named) {
        named = where.title;
        place.replaceChildren(programme.card(named, where.n, where.of));
      }
      if (hinting !== hinted) {
        hinted = hinting;
        if (hinting) hint.replaceChildren(...HINTS[hinting](programme));
        hint.classList.toggle('on', !!hinting);
      }
    },
    wanted(names: readonly string[], done: boolean) {
      const text = names.length > 1 ? `${names[0]} and ${names.length - 1} more ${done ? 'are done' : 'need you'}` : names.length ? `${names[0]} ${done ? 'is done' : 'needs you'}` : '';
      if (text === called) return;
      called = text;
      // The last words fade out with the line.
      if (text) call.replaceChildren(h('span', {}, text), key('N'));
      call.classList.toggle('on', !!text);
    },
    /** The office is coming back, and it has its own things on the glass. */
    leave: () => void el.classList.add('leaving'),
    encore: (on: boolean) => void el.classList.toggle('encore', on),
    toggleWords(on = !!captions?.el.classList.contains('off')) {
      captions?.el.classList.toggle('off', !on);
    },
    get words() {
      return captions ? !captions.el.classList.contains('off') : null;
    },
    remove() {
      el.remove();
      app.classList.remove('in-concert');
    },
  };
}
export type StageHud = ReturnType<typeof stageHud>;

/** The whole show holds its breath behind this. Closing it is how the song goes on. */
export function pauseMenu(show: { title: string; blocked: boolean; at: number; setList: readonly { title: string; at: number }[]; hud: StageHud; jump(index: number): void; leave(): void; closed(): void }) {
  const { title, blocked, at, setList, hud } = show;
  const on = setList.findLastIndex((place) => at >= place.at - 0.01);
  const resume = h('button.btn.primary', { type: 'button', onclick: () => modal.close() }, blocked ? 'Start the song' : 'Resume');
  const words = hud.words === null ? null : toggle({ id: 'concert-words', label: 'Lyrics', checked: hud.words });
  words?.input.addEventListener('change', () => hud.toggleWords(words.input.checked));
  const rows = setList.map((place, i) =>
    h(
      'button.list-row',
      { type: 'button', class: i === on ? 'on' : '', 'aria-current': i === on ? 'true' : undefined, onclick: () => void (show.jump(i), modal.close()) },
      h('span.list-icon.concert-number', {}, String(i + 1)),
      h('span.list-main', {}, h('span.list-title', {}, place.title)),
      h('span.list-end', {}, clock(place.at)),
    ),
  );
  const el = h(
    'div.modal.sm.concert-menu',
    { role: 'dialog', 'aria-label': `${title}, paused` },
    h('header', {}, h('div.titles', {}, h('h2', {}, title), h('p.sub', {}, blocked ? 'Your browser waits for a click before it plays sound.' : 'Paused. Pick a place to go straight there.'))),
    h('div.body.flush', {}, h('div.list.concert-set', {}, ...rows)),
    h('footer', {}, h('span.grow', {}, words), h('button.btn.ghost', { type: 'button', onclick: () => void (show.leave(), modal.close()) }, 'Leave the show'), resume),
  );
  const modal = openModal(el, { doing: `At ${title}`, onClose: show.closed });
  resume.focus({ preventScroll: true });
  rows[on]?.scrollIntoView({ block: 'center' });
  return modal;
}
