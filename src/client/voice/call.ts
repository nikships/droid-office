import { ORCHESTRATOR_ID, type MissionControlState } from '../../shared/mission-control';
import type { ClientMsg, ServerMsg } from '../../shared/protocol';
import { orchestratorWaiting, VoiceRelay, type VoiceRelayEvent } from '../../shared/voice-relay';
import type { ThreadEntry } from '../../shared/worker-thread';
import type { Net } from '../net';
import { h, toast } from '../ui/dom';
import { icon } from '../ui/icons';
import { read, remember } from '../dashboard/storage';
import { level, Mic, Speaker, type MicError } from './audio';
import { LiveCall, LiveCallError } from './live';
const DOCK_KEY = 'droid-office:voice-dock';
export type CallHost = {
  net: Net;
  mission(): MissionControlState | undefined;
  live(): boolean;
  openOrchestrator(): void;
  /** A pane shows the Orchestrator, so it keeps watching after the call. */
  showingOrchestrator(): boolean;
  /** Opens Settings at the card that fixes a missing Gemini key. */
  geminiSettings(): void;
};
type Phase = 'connecting' | 'listening' | 'hearing' | 'speaking' | 'working' | 'reconnecting';
type Who = 'you' | 'gemini' | 'note' | 'reply';
type Line = { who: Who; text: string; el: HTMLElement };
const MIC_WORDS: Record<MicError, string> = {
  denied: 'Microphone access is blocked. Allow it for this site in the browser’s address bar, then call again.',
  missing: 'No microphone found. Plug one in, then call again.',
  insecure: 'Calls need a secure page (HTTPS or localhost) for the microphone.',
  failed: 'The microphone couldn’t start.',
};
const PHASE_WORDS: Record<Phase, string> = { connecting: 'Connecting…', listening: 'Listening', hearing: 'Hearing you', speaking: 'Gemini is speaking', working: 'Orchestrator is working', reconnecting: 'Reconnecting…' };
const clock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
/** Elapsed work in coarse words, so the dock has one ticking clock. */
const lasted = (ms: number) => (ms < 60_000 ? `${Math.max(1, Math.round(ms / 1000))}s` : `${Math.floor(ms / 60_000)}m`);
const phone = () => window.matchMedia('(max-width: 560px)').matches;
/** The voice call with the Orchestrator: Gemini Live hears the owner and relays to it. One per companion. */
export function createVoiceCall(host: CallHost) {
  let call: LiveCall | undefined;
  let mic: Mic | undefined;
  let speaker: Speaker | undefined;
  let relay: VoiceRelay | undefined;
  let phase: Phase = 'connecting';
  let startedAt = 0;
  let workingSince = 0;
  let micLevel = 0;
  let heardAt = 0;
  let ownerAt = 0;
  let asked = '';
  let raf = 0;
  let tick: ReturnType<typeof setInterval> | undefined;
  let keepAlive: ReturnType<typeof setInterval> | undefined;
  /** Watching the Orchestrator marks replies read. Keyed by its worker's creation, so a restart watches again. */
  let watching: { state: 'asking' | 'yes'; of: number } | undefined;
  let lines: Line[] = [];
  /** The streaming line of each speaker until their turn ends. */
  const open: Partial<Record<'you' | 'gemini', Line>> = {};
  let expanded = true;
  let returnFocus: HTMLElement | null = null;
  const listeners = new Set<() => void>();
  const orb = h('span.voice-orb', { 'aria-hidden': 'true' }, h('span.voice-orb-ring'), h('span.voice-orb-core', {}, icon('phone', 14)));
  const phaseEl = h('span.voice-phase');
  const timeEl = h('span.voice-time', { 'aria-hidden': 'true' });
  const say = h('div.wt-sr-only', { role: 'status', 'aria-live': 'polite' });
  const announce = (text: string) => void ((say.textContent = ''), requestAnimationFrame(() => (say.textContent = text)));
  const iconBtn = (cls: string, run: () => void) => h(`button.btn.icon.${cls}`, { type: 'button', onclick: run }) as HTMLButtonElement;
  const muteBtn = iconBtn('voice-mute', () => setMuted(!mic?.muted));
  const miniMute = iconBtn('sm.ghost.voice-mini-mute', () => setMuted(!mic?.muted));
  const miniEnd = h('button.btn.icon.sm.danger.voice-mini-end', { type: 'button', title: 'End call', 'aria-label': 'End call', onclick: () => end() }, icon('phoneOff', 13));
  const foldBtn = iconBtn('sm.ghost.voice-fold', () => fold(!expanded));
  const endBtn = h('button.btn.danger.voice-end', { type: 'button', title: 'End call', 'aria-label': 'End call', onclick: () => end() }, icon('phoneOff', 16), h('span', {}, 'End call'));
  // The latest reply is the dock's main card; older ones move into the transcript.
  const heroLabel = h('span.voice-hero-label');
  const heroText = h('div.voice-hero-text');
  const moreBtn = h('button.btn.ghost.sm.voice-more', { type: 'button', hidden: true, onclick: () => showMore(hero.getAttribute('data-open') !== 'true') }) as HTMLButtonElement;
  const threadBtn = h('button.btn.ghost.sm.voice-thread', { type: 'button', title: 'Open the Orchestrator’s Thread', onclick: () => host.openOrchestrator() }, 'Open Thread');
  const hero = h('div.voice-hero', { hidden: true }, h('div.voice-hero-head', {}, heroLabel, threadBtn), heroText, moreBtn);
  const hint = h('p.voice-empty', {}, 'Say what you want done. Gemini passes it to the Orchestrator and reads you the reply.');
  // What the Orchestrator and its team are doing right now.
  const workLabel = h('span.voice-work-label');
  const workTime = h('span.voice-work-time');
  const teamList = h('ul.voice-team', { 'aria-label': 'Team at work' });
  const needsBtn = h('button.btn.sm.voice-needs-open', { type: 'button', onclick: () => host.openOrchestrator() }, 'Answer it');
  const needs = h('div.voice-needs', { hidden: true }, h('span.voice-needs-text'), needsBtn);
  const work = h('div.voice-work', { hidden: true }, h('div.voice-work-head', {}, h('span.voice-spinner', { 'aria-hidden': 'true' }), workLabel, workTime), teamList);
  const transcript = h('div.voice-transcript', { role: 'log', 'aria-label': 'Call transcript' });
  const input = h('input.input.voice-input', { type: 'text', placeholder: 'Type to the Orchestrator…', 'aria-label': 'Type a message to the Orchestrator', maxlength: '4000', enterkeyhint: 'send' }) as HTMLInputElement;
  const typeForm = h(
    'form.voice-type',
    {
      onsubmit: (e: Event) => {
        e.preventDefault();
        const text = input.value.trim();
        if (!text || !relay) return;
        void ((ownerAt = Date.now()), (input.value = ''), closeTurn());
        void relay.typed(text);
      },
    },
    input,
    h('button.btn.icon.sm.ghost.voice-send', { type: 'submit', 'aria-label': 'Send to the Orchestrator', title: 'Send to the Orchestrator (Enter)' }, icon('send', 14)),
  );
  const dock = h(
    'section.voice-dock',
    { hidden: true, tabindex: '-1', 'aria-label': 'Call with the Orchestrator' },
    h('header.voice-head', {}, orb, h('div.voice-titles', {}, h('b', {}, 'Orchestrator'), h('div.voice-sub', {}, phaseEl, h('span.voice-dot', { 'aria-hidden': 'true' }, '·'), timeEl)), h('div.voice-mini', {}, miniMute, miniEnd), foldBtn),
    h('div.voice-body', {}, needs, work, hero, hint, transcript, typeForm),
    h('footer.voice-controls', {}, muteBtn, endBtn),
    say,
  );
  document.body.append(dock);
  // The dock moves by its header and keeps its place for the next call. Phones get a bottom sheet instead.
  const head = dock.querySelector<HTMLElement>('.voice-head')!;
  const place = (x: number, y: number) => {
    const r = dock.getBoundingClientRect();
    const left = Math.min(Math.max(8, x), window.innerWidth - r.width - 8);
    const top = Math.min(Math.max(8, y), window.innerHeight - r.height - 8);
    void (dock.style.setProperty('left', `${left}px`), dock.style.setProperty('top', `${top}px`), dock.classList.add('placed'));
  };
  const unplace = () => void (dock.classList.remove('placed'), ['left', 'top', 'bottom'].forEach((k) => dock.style.removeProperty(k)));
  const restorePlace = () => {
    const saved = read(DOCK_KEY).split(',').map(Number);
    if (!phone() && saved.length === 2 && saved.every(Number.isFinite)) place(saved[0], saved[1]);
    else unplace();
  };
  head.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || phone() || (e.target as HTMLElement).closest('button')) return;
    const r = dock.getBoundingClientRect();
    const [dx, dy] = [e.clientX - r.left, e.clientY - r.top];
    head.setPointerCapture(e.pointerId);
    dock.classList.add('dragging');
    const move = (m: PointerEvent) => place(m.clientX - dx, m.clientY - dy);
    const up = () => {
      void (head.removeEventListener('pointermove', move), head.removeEventListener('pointerup', up), head.removeEventListener('pointercancel', up), dock.classList.remove('dragging'));
      const r2 = dock.getBoundingClientRect();
      if (dock.classList.contains('placed')) remember(DOCK_KEY, `${Math.round(r2.left)},${Math.round(r2.top)}`);
    };
    void (head.addEventListener('pointermove', move), head.addEventListener('pointerup', up), head.addEventListener('pointercancel', up));
  });
  head.addEventListener('dblclick', (e) => {
    if ((e.target as HTMLElement).closest('button')) return;
    void (remember(DOCK_KEY, ''), unplace());
  });
  window.addEventListener('resize', () => {
    if (dock.hidden) return;
    if (phone()) unplace();
    else if (dock.classList.contains('placed')) place(dock.getBoundingClientRect().left, dock.getBoundingClientRect().top);
  });
  dock.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    if (expanded) void (e.preventDefault(), e.stopPropagation(), fold(false));
  });
  function fold(show: boolean) {
    // The header stays where it was, so the fold button stays under the pointer.
    const top = head.getBoundingClientRect().top;
    void ((expanded = show), paint());
    if (!phone()) {
      const height = dock.getBoundingClientRect().height;
      void (dock.style.setProperty('top', `${Math.max(8, Math.min(top, window.innerHeight - height - 8))}px`), dock.style.setProperty('bottom', 'auto'));
    }
    (expanded ? dock : foldBtn).focus({ preventScroll: true });
  }
  const follow = () => (transcript.scrollTop = transcript.scrollHeight);
  function addLine(who: Who, text: string, label?: string) {
    const names: Record<Who, string> = { you: 'You', gemini: 'Gemini', note: 'Call', reply: 'Orchestrator' };
    const el = h(`div.voice-line.${who}`, {}, h('span.voice-who', {}, label ?? names[who]), h('span.voice-text', {}, text));
    const line: Line = { who, text, el };
    lines.push(line);
    if (lines.length > 80) lines.shift()?.el.remove();
    void (transcript.append(el), follow(), paintEmpty());
    return line;
  }
  /** Streams transcription into that speaker's open line, even when a note landed after it. */
  function stream(who: 'you' | 'gemini', chunk: string) {
    const line = open[who];
    if (line?.el.isConnected) {
      line.text += chunk;
      line.el.querySelector('.voice-text')!.textContent = line.text.trim();
      return void follow();
    }
    if (chunk.trim()) open[who] = addLine(who, chunk.trimStart());
  }
  const closeTurn = () => void (delete open.you, delete open.gemini);
  function setHero(text: string, update: boolean) {
    if (!hero.hidden && heroText.textContent) {
      // The previous reply moves into the transcript, folded to two lines; a click opens it.
      const el = addLine('reply', heroText.textContent, heroLabel.textContent ?? undefined).el;
      void (el.classList.add('folded'), el.setAttribute('role', 'button'), el.setAttribute('tabindex', '0'), el.setAttribute('aria-expanded', 'false'));
      const toggle = () => el.setAttribute('aria-expanded', String(!el.classList.toggle('folded')));
      void (el.addEventListener('click', toggle), el.addEventListener('keydown', (e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), toggle())));
    }
    void ((heroLabel.textContent = update ? 'Update from the Orchestrator' : 'Orchestrator replied'), (heroText.textContent = text), (hero.hidden = false), showMore(false));
    announce(`${heroLabel.textContent}: ${text.slice(0, 280)}`);
    paintEmpty();
  }
  function showMore(on: boolean) {
    hero.setAttribute('data-open', String(on));
    requestAnimationFrame(() => {
      const clipped = heroText.scrollHeight > heroText.clientHeight + 1;
      void ((moreBtn.hidden = !on && !clipped), (moreBtn.textContent = on ? 'Show less' : 'Show more'), moreBtn.setAttribute('aria-expanded', String(on)));
    });
  }
  const paintEmpty = () => void (hint.hidden = lines.length > 0 || !hero.hidden);
  function note(text: string, tone: 'sent' | 'warn' | 'info' = 'info') {
    const line = addLine('note', text, tone === 'sent' ? 'Sent to the Orchestrator' : 'Call');
    line.el.dataset.tone = tone;
    if (tone === 'warn') announce(text);
  }
  function relayEvent(e: VoiceRelayEvent) {
    if (e.kind === 'sent') {
      asked = e.text;
      if (e.typed) addLine('you', e.text, 'You · typed').el.dataset.tone = 'sent';
      else note(e.text, 'sent');
    } else if (e.kind === 'refused') note(e.text, 'warn');
    else if (e.kind === 'replied') void (setHero(e.text, e.update), relay?.waiting || (asked = ''));
    else if (e.kind === 'stopped') note('Stopped the Orchestrator’s turn.', 'warn');
    else if (e.kind === 'working') workingSince = Date.now();
    paint();
  }
  function readThread(): Promise<readonly ThreadEntry[]> {
    const request = `voice-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => void (off(), reject(new Error('The office didn’t send the thread.'))), 10_000);
      const off = host.net.onMessage((m: ServerMsg) => {
        if (m.t !== 'thread.snapshot' || m.workerId !== ORCHESTRATOR_ID || m.request !== request) return;
        void (clearTimeout(timer), off());
        if (m.error) reject(new Error(m.error));
        else resolve(m.entries);
      });
      if (!host.net.send({ t: 'thread.read', workerId: ORCHESTRATOR_ID, request } as ClientMsg)) void (clearTimeout(timer), off(), reject(new Error('Disconnected from the office.')));
    });
  }
  const action = async (msg: ClientMsg) => {
    const r = await host.net.request(msg);
    return r.ok ? undefined : (r.error ?? 'The office refused it.');
  };
  /** While a call runs, the companion watches the Orchestrator, so a reply spoken on the call counts as read. */
  function watch() {
    const w = host.mission()?.orchestrator.agent?.worker;
    // Before its first prompt the Orchestrator is a placeholder with no session to attach to.
    if (!call || !host.live() || !w?.sessionId || watching?.of === w.createdAt) return;
    const of = w.createdAt;
    watching = { state: 'asking', of };
    void host.net.request({ t: 'worker.attach', workerId: ORCHESTRATOR_ID, stream: false }).then((r) => {
      if (watching?.of === of) watching = r.ok && call ? { state: 'yes', of } : undefined;
    });
  }
  function unwatch() {
    if (watching?.state === 'yes' && host.live() && !host.showingOrchestrator()) host.net.send({ t: 'worker.detach', workerId: ORCHESTRATOR_ID });
    watching = undefined;
  }
  // A dropped connection loses the attachment: watch again once it is back.
  host.net.onStatus((up) => void ((watching = undefined), up && watch()));
  function computePhase(): Phase {
    if (phase === 'connecting' || phase === 'reconnecting') return phase;
    if (speaker?.speaking) return 'speaking';
    if (Date.now() - heardAt < 600) return 'hearing';
    if (relay?.working || (relay?.waiting ?? 0) > 0) return 'working';
    return 'listening';
  }
  function frame() {
    raf = requestAnimationFrame(frame);
    const p = computePhase();
    const lvl = p === 'speaking' ? (speaker?.level() ?? 0) : mic?.muted ? 0 : micLevel;
    dock.style.setProperty('--voice-level', lvl.toFixed(3));
    if (dock.dataset.phase !== p) paint();
  }
  function paintWork() {
    const o = host.mission()?.orchestrator;
    const w = o?.agent?.worker;
    const waitingOn = orchestratorWaiting(w);
    void ((needs.hidden = !waitingOn), (needs.querySelector('.voice-needs-text')!.textContent = waitingOn ? waitingOn.replace(/ (Only the owner can approve that|The owner answers it) in the office or the companion\.$/, '') : ''));
    const team = (o?.team ?? []).filter((m) => m.status === 'working' || m.status === 'starting');
    const busy = !!relay?.working || (relay?.waiting ?? 0) > 0;
    work.hidden = !busy && !team.length;
    if (work.hidden) return;
    // The request being worked on is the headline; the header already says the Orchestrator is working.
    workLabel.textContent = busy ? (asked && relay?.waiting ? `“${asked}”` : 'Working') : `${team.length === 1 ? 'Its worker is' : `${team.length} of its workers are`} still at it`;
    workTime.textContent = busy && workingSince ? lasted(Date.now() - workingSince) : '';
    const key = team.map((m) => `${m.id}${m.activity}${m.title}`).join('|');
    if (teamList.dataset.key === key) return;
    teamList.dataset.key = key;
    teamList.replaceChildren(
      ...team
        .slice(0, 4)
        .map((m) => h('li', {}, h('b', {}, m.name), h('span', {}, ` · ${m.floorName}`), m.activity || m.title ? h('span.voice-team-doing', {}, ` — ${(m.activity ?? m.title ?? '').replace(/^[\w-]+__/, '').replace(/[_-]+/g, ' ')}`) : null)),
      ...(team.length > 4 ? [h('li.voice-team-more', {}, `and ${team.length - 4} more`)] : []),
    );
  }
  function paint() {
    const p = computePhase();
    dock.dataset.phase = p;
    dock.classList.toggle('folded', !expanded);
    const muted = !!mic?.muted;
    dock.classList.toggle('muted', muted);
    phaseEl.textContent = muted && (p === 'listening' || p === 'hearing') ? 'Muted' : PHASE_WORDS[p];
    timeEl.textContent = startedAt ? clock(Date.now() - startedAt) : '';
    for (const b of [muteBtn, miniMute]) {
      void (b.replaceChildren(icon(muted ? 'micOff' : 'mic', b === muteBtn ? 16 : 13)), b.setAttribute('aria-pressed', String(muted)), b.setAttribute('aria-label', muted ? 'Unmute' : 'Mute'), (b.title = muted ? 'Unmute (M)' : 'Mute (M)'));
    }
    void (foldBtn.replaceChildren(icon('chevron', 13)),
    foldBtn.setAttribute('aria-expanded', String(expanded)),
    foldBtn.setAttribute('aria-label', expanded ? 'Minimize the call' : 'Expand the call'),
    (foldBtn.title = `${foldBtn.getAttribute('aria-label')} (Esc)`));
    paintWork();
  }
  function setMuted(on: boolean) {
    if (!mic) return;
    void ((mic.muted = on), announce(on ? 'Muted' : 'Unmuted'), paint());
  }
  async function start() {
    if (call) return void (fold(true), dock.focus({ preventScroll: true }));
    if (!host.live()) return void toast('Connect to the office first.', 'warn');
    const mission = host.mission()?.orchestrator;
    if (mission && !mission.settings.on) return void toast('The Orchestrator is off. Turn it on in Settings → Orchestrator to call it.', 'warn');
    returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    void ((lines = []), closeTurn(), transcript.replaceChildren(), (hero.hidden = true), (heroText.textContent = ''), (asked = ''), (phase = 'connecting'), (startedAt = 0), (workingSince = 0), (ownerAt = 0), (expanded = true));
    void ((dock.hidden = false), restorePlace(), paintEmpty(), paint(), dock.focus({ preventScroll: true }));
    raf = requestAnimationFrame(frame);
    tick = setInterval(paint, 1000);
    // The click is the user gesture browsers need for audio: open both before anything awaits the network.
    speaker = new Speaker();
    const live = new LiveCall({
      ready: (resumed) => {
        void ((phase = 'listening'), relay?.reconnected(), paint());
        if (resumed) return void note('Reconnected. The conversation carries on.');
        void ((startedAt = Date.now()), speaker?.chime(), announce('Call connected. Say what you want done.'), watch(), listeners.forEach((fn) => fn()));
      },
      audio: (pcm) => speaker?.play(pcm),
      heard: (text) => void ((heardAt = ownerAt = Date.now()), stream('you', text)),
      said: (text) => stream('gemini', text),
      turnEnded: () => closeTurn(),
      interrupted: () => speaker?.interrupt(),
      toolCall: (calls) => relay?.toolCall(calls),
      toolCancelled: (ids) => relay?.cancelled(ids),
      reconnecting: () => void ((phase = 'reconnecting'), announce('Reconnecting the call…'), paint()),
      ended: (error) => stop(error ?? 'The call ended.', true),
    });
    call = live;
    relay = new VoiceRelay({
      prompt: (text) => action({ t: 'orchestrator.prompt', prompt: text, voice: true }),
      interrupt: () => action({ t: 'orchestrator.interrupt' }),
      readThread,
      mission: host.mission,
      respond: (responses) => live.respond(responses),
      update: (text) => live.sendText(text),
      ownerInputAt: () => ownerAt,
      event: relayEvent,
    });
    const opened = await Mic.open((pcm) => {
      micLevel = micLevel * 0.6 + level(pcm) * 0.4;
      call?.sendAudio(pcm);
    });
    if (call !== live) return typeof opened === 'string' ? undefined : opened.close();
    if (typeof opened === 'string') {
      // Listen and type instead. Gemini closes a call that hears nothing for a while, so keep it alive.
      note(`${MIC_WORDS[opened]} You can still listen and type below.`, 'warn');
      keepAlive = setInterval(() => call?.sendAudio(new Int16Array(1600)), 30_000);
      dock.classList.add('no-mic');
    } else mic = opened;
    paint();
    try {
      await live.start();
    } catch (err) {
      if (call !== live) return;
      const noKey = err instanceof LiveCallError && err.noKey;
      stop(noKey ? 'Calls need a Gemini API key. Add one under Settings → Connections → Gemini API.' : err instanceof Error ? err.message : 'The call couldn’t start.', true);
      if (noKey) host.geminiSettings();
    }
  }
  function stop(why?: string, failed = false) {
    const wasLive = !!startedAt;
    unwatch();
    void (relay?.close(), call?.close(), mic?.close(), speaker?.close(), cancelAnimationFrame(raf), clearInterval(tick), clearInterval(keepAlive), dock.classList.remove('no-mic'));
    void ((call = undefined), (mic = undefined), (speaker = undefined), (relay = undefined), (startedAt = 0), (dock.hidden = true), listeners.forEach((fn) => fn()));
    if (dock.contains(document.activeElement) || document.activeElement === document.body) returnFocus?.focus({ preventScroll: true });
    returnFocus = null;
    if (why) toast(why, failed ? 'warn' : 'info');
    else if (wasLive) toast('Call ended. The Orchestrator keeps working on anything you asked.', 'info');
  }
  function end() {
    stop();
  }
  window.addEventListener('keydown', (e) => {
    if (!call || e.metaKey || e.ctrlKey || e.altKey) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    if (e.key === 'm' || e.key === 'M') void (e.preventDefault(), setMuted(!mic?.muted));
  });
  window.addEventListener('pagehide', () => stop());
  return {
    start,
    end,
    toggle: () => (call ? end() : void start()),
    get active() {
      return !!call;
    },
    /** Feed every Mission Control change. */
    missionChanged() {
      relay?.missionChanged();
      watch();
      if (call) paint();
    },
    onChange(fn: () => void) {
      return listeners.add(fn), () => listeners.delete(fn);
    },
  };
}
export type VoiceCall = ReturnType<typeof createVoiceCall>;
