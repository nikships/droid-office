import type { View, Viewer } from '../world/concert/viewer';
import { h, openModal, toast } from './dom';
import { readStorage, writeStorage } from './kit';

export type ConcertId = 'whitepill' | 'bliss';
/** What a show hands over once it is built, compiled and ready for its first frame. */
export type Live = {
  stop(): void;
  /** Draw at full rate again, for a seek or a glance around while paused. */
  wake(): void;
  /** The song reached its end, rather than being left. */
  ended?(): void;
  viewer?: Viewer;
  acts?: readonly { title: string; at: number }[];
};
export type Backstage = {
  audio: HTMLAudioElement;
  soft: boolean;
  signal: AbortSignal;
  progress(done: number, of: number): void;
  /** Call after every drawn frame. */
  frame(): void;
  /** Whether the next frame may differ from this one. */
  moving(): boolean;
};
/** Rejects when the signal aborts, with everything it built released. */
export type StartConcert = (id: ConcertId, backstage: Backstage) => Promise<Live>;

export type Captions = { el: HTMLElement; update(time: number): void };
export type Programme = {
  id: ConcertId;
  title: string;
  recording: URL;
  /** Drawn in the middle of the screen while the stage is built. */
  art: { el: HTMLElement; fill(fraction: number): void };
  /** What the stagehands are doing at this step. */
  say(done: number, of: number): string;
  /** What a click in the show throws: "a pill". */
  throws: string;
  captions?(soft: boolean): Promise<Captions>;
  /** The show ends in the dark; let the room come back slowly. */
  afterglow?: 'dark' | 'morning';
};

/** One line for each act as it is built, then a few while every act is compiled. A show of n acts reports 2n + 1 steps. */
export const sayStep = (building: readonly string[], rehearsing: readonly string[]) => (done: number, of: number) => {
  const acts = (of - 1) / 2;
  if (done <= acts) return building[done - 1] ?? 'Raising the stage';
  return rehearsing[Math.min(rehearsing.length - 1, Math.floor(((done - acts - 1) / (acts + 1)) * rehearsing.length))];
};

const HINTED = 'droid-office.concert-crowd-hint';
const STEP = 5;
export const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

// A blob keeps scrubbing available even when the static file server doesn't
// support HTTP range requests.
async function download(url: URL, signal: AbortSignal, progress: (fraction: number) => void) {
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

function seekBar(audio: HTMLAudioElement, onSeek: () => void) {
  const input = h('input.concert-range', { type: 'range', min: 0, max: 1, step: 0.01, value: 0, 'aria-label': 'Seek', 'aria-keyshortcuts': 'ArrowLeft ArrowRight', disabled: true });
  const track = h('div.concert-track', { 'aria-hidden': 'true' });
  const tip = h('div.concert-tip', { 'aria-hidden': 'true' });
  const el = h('div.concert-seek', {}, track, input, tip);
  let acts: readonly { title: string; at: number }[] = [];
  let shown = -1;
  const actAt = (time: number) => acts.findLast((act) => time >= act.at);
  const sync = () => {
    const time = audio.currentTime;
    if (!Number.isFinite(audio.duration) || Math.abs(time - shown) < 0.05) return;
    shown = time;
    input.value = String(time);
    el.style.setProperty('--at', String(time / audio.duration));
    input.setAttribute('aria-valuetext', [`${clock(time)} of ${clock(audio.duration)}`, actAt(time)?.title].filter(Boolean).join(', '));
  };
  input.addEventListener('input', () => {
    audio.currentTime = input.valueAsNumber;
    onSeek();
  });
  el.addEventListener('pointermove', (event) => {
    const box = input.getBoundingClientRect();
    const fraction = Math.max(0, Math.min(1, (event.clientX - box.left) / box.width));
    if (!Number.isFinite(audio.duration)) return;
    const time = fraction * audio.duration;
    tip.replaceChildren(actAt(time)?.title ?? '', h('span', {}, clock(time)));
    const half = tip.offsetWidth / 2;
    tip.style.left = `${Math.max(half, Math.min(box.width - half, fraction * box.width))}px`;
  });
  return {
    el,
    sync,
    actAt,
    open(markers: readonly { title: string; at: number }[] = []) {
      acts = markers;
      input.max = String(audio.duration);
      input.disabled = false;
      const from = acts.length ? acts.map((act) => act.at) : [0];
      track.replaceChildren(
        ...from.map((at, i) => {
          const part = h('i');
          const end = from[i + 1] ?? audio.duration;
          part.style.setProperty('--from', String(at / audio.duration));
          part.style.setProperty('--to', String(end / audio.duration));
          part.style.flexGrow = String(end - at);
          return part;
        }),
      );
      shown = -1;
      sync();
    },
  };
}

export function openConcert(programme: Programme, soft: boolean, start: StartConcert) {
  const controller = new AbortController();
  const { signal } = controller;
  const { title, art } = programme;
  const audio = h('audio', { preload: 'auto' });

  const log = h('ol.concert-log', { 'aria-hidden': 'true' });
  const meter = h('div.concert-meter', { role: 'progressbar', 'aria-label': `Loading ${title}`, 'aria-valuemin': 0, 'aria-valuemax': 100 }, art.el);
  const problem = h('p.concert-problem', { role: 'alert' });
  const retry = h('button.btn.primary.hidden', { type: 'button' }, 'Try again');
  const cancel = h('button.btn.ghost', { type: 'button', 'aria-keyshortcuts': 'Escape' }, 'Cancel', h('span.key', { 'aria-hidden': 'true' }, 'Esc'));
  const curtain = h('div.concert-curtain', {}, meter, log, problem, h('div.concert-curtain-actions', {}, retry, cancel));

  const pause = h('button.btn.icon.ghost.concert-toggle', { type: 'button', 'aria-label': 'Play', 'aria-keyshortcuts': 'Space' });
  const seek = seekBar(audio, () => stir());
  const time = h('span.concert-time');
  const now = h('span.concert-act');
  const views = { director: h('button.btn.sm', { type: 'button' }, 'Director'), crowd: h('button.btn.sm', { type: 'button' }, 'Crowd') };
  const view = h('div.concert-view.hidden', { title: 'Switch view (V)' }, h('div.seg', { role: 'group', 'aria-label': 'View' }, views.director, views.crowd), h('span.key', { 'aria-hidden': 'true' }, 'V'));
  const words = h('button.btn.sm.ghost.concert-words.hidden', { type: 'button', 'aria-pressed': 'true', 'aria-keyshortcuts': 'L' }, 'Lyrics', h('span.key', { 'aria-hidden': 'true' }, 'L'));
  const exit = h('button.btn.sm.ghost.concert-exit', { type: 'button', 'aria-label': 'Exit', 'aria-keyshortcuts': 'Escape' }, 'Exit', h('span.key', { 'aria-hidden': 'true' }, 'Esc'));
  const controls = h('div.concert-controls', { inert: true }, seek.el, h('div.concert-buttons', {}, pause, time, now, h('span.grow'), view, words, exit));
  const hint = h('div.concert-hint', { role: 'status' });
  const el = h('div.concert', { class: `concert-${programme.id}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': title, 'aria-busy': 'true', tabindex: -1 }, audio, hint, controls, curtain);

  let live: Live | undefined;
  let captions: Captions | undefined;
  let detach: (() => void) | undefined;
  let url = '';
  let playing = false;
  let idleTimer = 0;
  let stirredAt = 0;
  let movedAt = 0;
  let hintUntil = 0;
  let viewShown = '';

  const modal = openModal(el, {
    doing: `Watching ${title}`,
    backdropCloses: false,
    closeButton: false,
    onClose() {
      controller.abort();
      clearTimeout(idleTimer);
      detach?.();
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      URL.revokeObjectURL(url);
      live?.stop();
    },
  });
  modal.backdrop.classList.add('concert-backdrop');
  el.focus({ preventScroll: true });

  function stir() {
    stirredAt = performance.now();
    live?.wake();
  }
  function reveal() {
    clearTimeout(idleTimer);
    el.classList.remove('idle');
    if (!audio.paused) idleTimer = window.setTimeout(() => el.classList.add('idle'), 2200);
  }
  // In the show the pointer leans the shot and looks around, so movement only
  // brings the controls back after a rest or near the bottom of the screen.
  function glance(event: PointerEvent) {
    const now = performance.now();
    const rested = now - movedAt > 700;
    movedAt = now;
    if (audio.paused) stir();
    if (event.clientY > innerHeight * 0.8 || (live?.viewer?.view !== 'crowd' && rested)) reveal();
  }
  function syncPlay() {
    const action = audio.paused ? 'Play' : 'Pause';
    pause.title = `${action} (Space)`;
    pause.setAttribute('aria-label', action);
    pause.classList.toggle('playing', !audio.paused);
    reveal();
  }
  function fail() {
    if (signal.aborted) return;
    modal.close();
    toast(`Couldn’t play ${title}. Try again from the jukebox.`, 'warn');
  }
  function togglePlay() {
    if (!playing) return;
    if (!audio.paused) return audio.pause();
    void audio.play().catch((error) => {
      if (signal.aborted || error.name === 'AbortError') return;
      // Some browsers need a second gesture after preparing the 3D scene.
      if (error.name === 'NotAllowedError') return syncPlay();
      fail();
    });
  }
  function skip(seconds: number) {
    if (!playing || !Number.isFinite(audio.duration)) return;
    audio.currentTime = Math.max(0, Math.min(audio.duration, audio.currentTime + seconds));
    stir();
  }
  function say(text: string, seconds: number) {
    hint.textContent = text;
    hint.classList.add('on');
    hintUntil = performance.now() + seconds * 1000;
  }
  function look(next: View) {
    const viewer = live?.viewer;
    if (!playing || !viewer) return;
    viewer.view = next;
    writeStorage(HINTED, true);
    if (next === 'crowd') say(viewer.canJoin ? `WASD to walk · Click to throw ${programme.throws} · V to leave` : 'You’ll join the crowd when there’s room to stand', 5);
    else if (hintUntil) hintUntil = 1;
    stir();
  }
  function toggleWords() {
    if (!captions) return;
    const on = captions.el.classList.toggle('off');
    words.setAttribute('aria-pressed', String(!on));
  }
  function frame() {
    if (!live || !playing || signal.aborted) return;
    captions?.update(audio.currentTime);
    seek.sync();
    if (Number.isFinite(audio.duration)) {
      const label = `${clock(audio.currentTime)} / ${clock(audio.duration)}`;
      if (time.textContent !== label) time.textContent = label;
    }
    const act = seek.actAt(audio.currentTime)?.title ?? title;
    if (now.textContent !== act) now.textContent = act;
    const { viewer } = live;
    if (viewer && viewShown !== `${viewer.view}${viewer.canJoin}`) {
      viewShown = `${viewer.view}${viewer.canJoin}`;
      for (const key of ['director', 'crowd'] as const) {
        views[key].classList.toggle('on', viewer.view === key);
        views[key].setAttribute('aria-pressed', String(viewer.view === key));
      }
      el.classList.toggle('in-crowd', viewer.view === 'crowd' && viewer.canJoin);
      if (viewer.canJoin && viewer.view === 'director' && !audio.paused && !readStorage(HINTED, false)) {
        writeStorage(HINTED, true);
        say('Press V to step into the crowd', 6);
      }
    }
    if (hintUntil && performance.now() > hintUntil) {
      hintUntil = 0;
      hint.classList.remove('on');
    }
  }

  retry.addEventListener('click', () => void load());
  cancel.addEventListener('click', modal.close);
  exit.addEventListener('click', modal.close);
  pause.addEventListener('click', togglePlay);
  words.addEventListener('click', toggleWords);
  views.director.addEventListener('click', () => look('director'));
  views.crowd.addEventListener('click', () => look('crowd'));
  for (const event of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'wheel']) {
    el.addEventListener(event, reveal, { capture: true, passive: true });
    // The viewer listens on the show itself. A press on Pause isn't aimed at the stage.
    controls.addEventListener(event, (e) => e.stopPropagation(), { passive: true });
  }
  el.addEventListener('pointermove', glance, { capture: true });
  el.addEventListener('focusin', (event) => {
    if (event.target !== el) reveal();
  });
  // A pointer press leaves the keyboard with the show, so Space keeps meaning pause.
  controls.addEventListener('click', (event) => {
    if (event.detail > 0) el.focus({ preventScroll: true });
  });
  const keys: Record<string, (event: KeyboardEvent) => void> = {
    Space: (event) => event.repeat || togglePlay(),
    ArrowLeft: () => skip(-STEP),
    ArrowRight: () => skip(STEP),
    KeyV: (event) => event.repeat || look(live?.viewer?.view === 'crowd' ? 'director' : 'crowd'),
    KeyL: (event) => event.repeat || toggleWords(),
  };
  window.addEventListener(
    'keydown',
    (event) => {
      if (modal.backdrop.nextElementSibling || !playing || event.altKey || event.ctrlKey || event.metaKey) return;
      const act = Object.hasOwn(keys, event.code) ? keys[event.code] : undefined;
      if (act || event.code === 'Tab') reveal();
      if (!act || (event.code === 'Space' && event.target instanceof HTMLButtonElement)) return;
      event.preventDefault();
      event.stopPropagation();
      act(event);
    },
    { signal, capture: true },
  );
  audio.addEventListener(
    'ended',
    () => {
      const { ended } = live ?? {};
      modal.close();
      ended?.();
      if (!programme.afterglow) return;
      const dark = h(`div.concert-afterglow.${programme.afterglow}`, { 'aria-hidden': 'true' });
      dark.addEventListener('animationend', () => dark.remove());
      document.getElementById('app')!.append(dark);
    },
    { signal },
  );
  audio.addEventListener('error', () => playing && fail(), { signal });
  for (const event of ['play', 'pause']) audio.addEventListener(event, syncPlay, { signal });
  for (const event of ['seeked', 'timeupdate']) audio.addEventListener(event, frame, { signal });

  const parts = { sound: 0, stage: 0 };
  function report(line?: string) {
    const fraction = parts.sound * 0.1 + parts.stage * 0.9;
    art.fill(fraction);
    meter.setAttribute('aria-valuenow', String(Math.round(fraction * 100)));
    if (!line || log.lastElementChild?.textContent === line) return;
    log.append(h('li', {}, line));
    while (log.childElementCount > 4) log.firstElementChild!.remove();
  }
  // Built once, even if the recording needs a second try.
  const stage = start(programme.id, {
    audio,
    soft,
    signal,
    frame,
    moving: () => !audio.paused || performance.now() - stirredAt < 1500,
    progress(done, of) {
      parts.stage = done / of;
      report(programme.say(done, of));
    },
  });
  // Kept as soon as it exists: leaving while the recording still loads must release it.
  stage.then((built) => {
    live = built;
    if (signal.aborted) built.stop();
  }, fail);
  async function load() {
    retry.classList.add('hidden');
    problem.textContent = '';
    report();
    let source: Blob;
    try {
      source = await download(programme.recording, signal, (fraction) => {
        parts.sound = fraction;
        report();
      });
    } catch {
      if (signal.aborted) return;
      problem.textContent = 'Couldn’t load the recording.';
      retry.classList.remove('hidden');
      return retry.focus();
    }
    const [built, lines] = await Promise.all([stage, programme.captions?.(soft)]);
    if (signal.aborted) return;
    if (lines) {
      captions = lines;
      el.prepend(lines.el);
      words.classList.remove('hidden');
    }
    url = URL.createObjectURL(source);
    await new Promise((resolve, reject) => {
      audio.addEventListener('loadedmetadata', resolve, { once: true });
      audio.addEventListener('error', () => reject(audio.error), { once: true });
      audio.src = url;
    });
    if (signal.aborted) return;
    if (built.viewer) {
      detach = built.viewer.attach(el);
      view.classList.remove('hidden');
    }
    seek.open(built.acts);
    playing = true;
    controls.inert = false;
    el.removeAttribute('aria-busy');
    curtain.inert = true;
    curtain.classList.add('up');
    curtain.addEventListener('animationend', (event) => event.target === curtain && curtain.remove());
    if (curtain.contains(document.activeElement)) el.focus({ preventScroll: true });
    frame();
    togglePlay();
  }
  load().catch(fail);
}
