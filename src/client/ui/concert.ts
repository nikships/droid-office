import { h, openModal } from './dom';
import { toggle } from './kit';

export type ConcertId = 'whitepill' | 'bliss';
export type Captions = { el: HTMLElement; update(time: number): void };
export type Programme = {
  id: ConcertId;
  title: string;
  recording: URL;
  /** Stands on the ticket while the stage is built. */
  art: { el: HTMLElement; fill(fraction: number): void };
  /** What the stagehands are doing at this step. */
  say(done: number, of: number): string;
  /** What a click in the show throws: "a pill". */
  throws: string;
  captions?(soft: boolean): Promise<Captions>;
};
export type StartConcert = (programme: Programme, soft: boolean) => void;

/** One line for each act as it is built, then a few while every act is compiled. A show of n acts reports 2n + 1 steps. */
export const sayStep = (building: readonly string[], rehearsing: readonly string[]) => (done: number, of: number) => {
  const acts = (of - 1) / 2;
  if (done <= acts) return building[done - 1] ?? 'Raising the stage';
  return rehearsing[Math.min(rehearsing.length - 1, Math.floor(((done - acts - 1) / (acts + 1)) * rehearsing.length))];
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

/** The ticket in the corner while a show is built around an office that goes on as usual. */
export function doors({ title, art, say }: Programme, cancel: () => void) {
  const line = h('span.concert-say', { role: 'status' }, 'Doors open in a moment');
  const bar = h('div.concert-bar', { role: 'progressbar', 'aria-label': `Preparing ${title}`, 'aria-valuemin': 0, 'aria-valuemax': 100 }, h('i'));
  const el = h('div.concert-ticket', {}, h('div.concert-ticket-art', {}, art.el), h('div.concert-ticket-main', {}, h('strong', {}, title), line, bar), h('button.btn.sm.ghost', { type: 'button', onclick: cancel }, 'Cancel'));
  document.getElementById('app')!.append(el);
  const parts = { sound: 0, stage: 0 };
  const fill = () => {
    const fraction = parts.sound * 0.1 + parts.stage * 0.9;
    art.fill(fraction);
    bar.style.setProperty('--done', String(fraction));
    bar.setAttribute('aria-valuenow', String(Math.round(fraction * 100)));
  };
  fill();
  return {
    sound: (fraction: number) => void ((parts.sound = fraction), fill()),
    stage: (done: number, of: number) => void ((parts.stage = done / of), (line.textContent = say(done, of)), fill()),
    say: (text: string) => void (line.textContent = text),
    remove: () => el.remove(),
  };
}

const HINT_FOR = 9000;
/** What is on the glass during a show: the words, the name of the place, and what the hands could do. */
export function stageHud(programme: Programme, captions: Captions | undefined) {
  const place = h('div.concert-place', { 'aria-live': 'polite' });
  const prompt = h('div.concert-prompt', { role: 'status' });
  const key = (name: string) => h('span.key', {}, name);
  const keys = h(
    'div.concert-keys',
    {},
    h('span', {}, key('WASD'), 'Move'),
    h('span', {}, key('Space'), 'Jump'),
    h('span', {}, key('Click'), `Throw ${programme.throws}`),
    h('span', {}, key('G'), 'Emote'),
    h('span', {}, key('Esc'), 'Pause'),
  );
  const call = h('div.concert-call', { role: 'status' });
  const el = h('div.concert', { class: `concert-${programme.id}` }, captions?.el, call, h('div.concert-dot', { 'aria-hidden': 'true' }), prompt, place, keys);
  const app = document.getElementById('app')!;
  app.append(el);
  app.classList.add('in-concert');
  let asked = '';
  let named = '';
  let called = '';
  const began = performance.now();
  return {
    update(time: number, title: string, wanted: string | null) {
      captions?.update(time);
      const text = wanted ?? '';
      if (text !== asked) {
        asked = text;
        // The last words fade out rather than blinking away.
        if (text) prompt.textContent = text;
        prompt.classList.toggle('on', !!text);
      }
      if (title !== named) {
        named = title;
        place.replaceChildren(...(title ? [h('span', {}, title)] : []));
      }
      if (keys.isConnected && performance.now() - began > HINT_FOR) keys.remove();
    },
    /** Workers who started to need the owner since the show began. */
    wanted(names: readonly string[]) {
      const text = names.length > 1 ? `${names[0]} and ${names.length - 1} more need you` : names.length ? `${names[0]} needs you` : '';
      if (text === called) return;
      called = text;
      // The last words fade out with the line.
      if (text) call.replaceChildren(h('span', {}, text), key('N'));
      call.classList.toggle('on', !!text);
    },
    /** The office is coming back, and it has its own things on the glass. */
    leave: () => void el.classList.add('leaving'),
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
