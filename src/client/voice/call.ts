import { ORCHESTRATOR_ID, type MissionControlState } from '../../shared/mission-control';
import type { ClientMsg, ServerMsg } from '../../shared/protocol';
import { VoiceRelay, type VoiceRelayEvent } from '../../shared/voice-relay';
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
  settings(pane: 'connections'): void;
};
type Phase = 'connecting' | 'listening' | 'hearing' | 'speaking' | 'working' | 'reconnecting';
type Line = { who: 'you' | 'gemini' | 'relay'; text: string; tone?: 'sent' | 'reply' | 'warn'; el: HTMLElement; open: boolean };
const MIC_WORDS: Record<MicError, string> = {
  denied: 'Microphone access is blocked. Allow it for this site in the browser’s address bar, then call again.',
  missing: 'No microphone found. Plug one in, then call again.',
  insecure: 'Calls need a secure page (HTTPS or localhost) for the microphone.',
  failed: 'The microphone couldn’t start.',
};
const PHASE_WORDS: Record<Phase, string> = { connecting: 'Connecting…', listening: 'Listening', hearing: 'Hearing you', speaking: 'Speaking', working: 'Orchestrator is working', reconnecting: 'Reconnecting…' };
const clock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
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
  let raf = 0;
  let tick: ReturnType<typeof setInterval> | undefined;
  let keepAlive: ReturnType<typeof setInterval> | undefined;
  let watching: 'no' | 'asking' | 'yes' = 'no';
  let lines: Line[] = [];
  let expanded = true;
  const listeners = new Set<() => void>();
  const orb = h('span.voice-orb', { 'aria-hidden': 'true' }, h('span.voice-orb-ring'), h('span.voice-orb-core', {}, icon('phone', 15)));
  const phaseEl = h('span.voice-phase', { role: 'status', 'aria-live': 'polite' });
  const timeEl = h('span.voice-time');
  const transcript = h('div.voice-transcript', { role: 'log', 'aria-live': 'polite', 'aria-label': 'Call transcript' });
  const empty = h('p.voice-empty', {}, 'Say what you want done. Gemini passes it to the Orchestrator and reads you its reply.');
  const muteBtn = h('button.btn.icon.voice-mute', { type: 'button', onclick: () => setMuted(!mic?.muted) }) as HTMLButtonElement;
  const foldBtn = h('button.btn.icon.ghost.sm.voice-fold', { type: 'button', onclick: () => void ((expanded = !expanded), paint()) }) as HTMLButtonElement;
  const openBtn = h('button.btn.ghost.sm.voice-open', { type: 'button', title: 'Open the Orchestrator’s thread', onclick: () => host.openOrchestrator() }, 'Thread');
  const endBtn = h('button.btn.danger.voice-end', { type: 'button', title: 'End call', 'aria-label': 'End call', onclick: () => end() }, icon('phoneOff', 16), h('span', {}, 'End'));
  const input = h('input.input.voice-input', { type: 'text', placeholder: 'Or type to Gemini…', 'aria-label': 'Type a message to Gemini', maxlength: '2000' }) as HTMLInputElement;
  const typed = h(
    'form.voice-type',
    {
      onsubmit: (e: Event) => {
        e.preventDefault();
        const text = input.value.trim();
        if (!text || !call) return;
        if (call.sendText(text)) void (addLine('you', text), (input.value = ''));
        else toast('The call isn’t connected yet.', 'warn');
      },
    },
    input,
    h('button.btn.icon.sm.ghost', { type: 'submit', 'aria-label': 'Send', title: 'Send' }, icon('send', 14)),
  );
  const dock = h(
    'section.voice-dock',
    { hidden: true, 'aria-label': 'Call with the Orchestrator' },
    h('header.voice-head', {}, orb, h('div.voice-titles', {}, h('b', {}, 'Orchestrator call'), h('div.voice-sub', {}, phaseEl, h('span.voice-dot', { 'aria-hidden': 'true' }, '·'), timeEl)), openBtn, foldBtn),
    h('div.voice-body', {}, transcript, typed),
    h('footer.voice-controls', {}, muteBtn, endBtn),
  );
  document.body.append(dock);
  // The dock moves by its header, and keeps its place for the next call.
  const head = dock.querySelector<HTMLElement>('.voice-head')!;
  const place = (x: number, y: number) => {
    const r = dock.getBoundingClientRect();
    const left = Math.min(Math.max(8, x), window.innerWidth - r.width - 8);
    const top = Math.min(Math.max(8, y), window.innerHeight - r.height - 8);
    void (dock.style.setProperty('left', `${left}px`), dock.style.setProperty('top', `${top}px`), dock.classList.add('placed'));
    return { left, top };
  };
  const restorePlace = () => {
    const saved = read(DOCK_KEY).split(',').map(Number);
    if (saved.length === 2 && saved.every(Number.isFinite)) place(saved[0], saved[1]);
  };
  head.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('button')) return;
    const r = dock.getBoundingClientRect();
    const [dx, dy] = [e.clientX - r.left, e.clientY - r.top];
    head.setPointerCapture(e.pointerId);
    dock.classList.add('dragging');
    const move = (m: PointerEvent) => place(m.clientX - dx, m.clientY - dy);
    const up = () => {
      void (head.removeEventListener('pointermove', move), head.removeEventListener('pointerup', up), head.removeEventListener('pointercancel', up), dock.classList.remove('dragging'));
      const r2 = dock.getBoundingClientRect();
      remember(DOCK_KEY, `${Math.round(r2.left)},${Math.round(r2.top)}`);
    };
    void (head.addEventListener('pointermove', move), head.addEventListener('pointerup', up), head.addEventListener('pointercancel', up));
  });
  head.addEventListener('dblclick', (e) => {
    if ((e.target as HTMLElement).closest('button')) return;
    void (remember(DOCK_KEY, ''), dock.classList.remove('placed'), dock.style.removeProperty('left'), dock.style.removeProperty('top'));
  });
  window.addEventListener('resize', () => {
    if (dock.classList.contains('placed') && !dock.hidden) place(dock.getBoundingClientRect().left, dock.getBoundingClientRect().top);
  });
  function addLine(who: Line['who'], text: string, tone?: Line['tone']) {
    const label = who === 'you' ? 'You' : who === 'gemini' ? 'Gemini' : tone === 'reply' ? 'Orchestrator' : tone === 'warn' ? 'Office' : 'Sent to Orchestrator';
    const el = h(`div.voice-line.${who}`, { 'data-tone': tone ?? '' }, h('span.voice-who', {}, label), h('span.voice-text', {}, text));
    if (tone === 'reply') {
      // Long replies fold to a few lines; a click shows the whole of what the Orchestrator wrote.
      void (el.setAttribute('role', 'button'), el.setAttribute('tabindex', '0'), el.setAttribute('aria-expanded', 'false'), (el.title = 'Show the whole reply'));
      const toggle = () => el.setAttribute('aria-expanded', String(el.getAttribute('aria-expanded') !== 'true'));
      void (el.addEventListener('click', toggle), el.addEventListener('keydown', (e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), toggle())));
    }
    const line: Line = { who, text, tone, el, open: who !== 'relay' };
    lines.push(line);
    if (lines.length > 60) lines.shift()?.el.remove();
    empty.remove();
    transcript.append(el);
    transcript.scrollTop = transcript.scrollHeight;
    return line;
  }
  /** Streams transcription into the open line of that speaker. */
  function stream(who: 'you' | 'gemini', chunk: string) {
    const last = lines[lines.length - 1];
    if (last?.who === who && last.open) {
      last.text += chunk;
      last.el.querySelector('.voice-text')!.textContent = last.text.trim();
      transcript.scrollTop = transcript.scrollHeight;
    } else if (chunk.trim()) addLine(who, chunk.trimStart());
  }
  const closeLines = () => lines.forEach((l) => (l.open = false));
  function relayEvent(e: VoiceRelayEvent) {
    if (e.kind !== 'working') closeLines();
    if (e.kind === 'sent') addLine('relay', e.text, 'sent');
    else if (e.kind === 'refused') addLine('relay', e.text, 'warn');
    else if (e.kind === 'replied') addLine('relay', e.text, 'reply');
    else if (e.kind === 'stopped') addLine('relay', 'Stopped the Orchestrator’s turn.', 'warn');
    if (e.kind === 'working') workingSince = Date.now();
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
    if (!call || watching !== 'no' || !host.mission()?.orchestrator.agent) return;
    watching = 'asking';
    void host.net.request({ t: 'worker.attach', workerId: ORCHESTRATOR_ID, stream: false }).then((r) => (watching = r.ok && call ? 'yes' : 'no'));
  }
  function unwatch() {
    if (watching === 'yes' && !host.showingOrchestrator()) host.net.send({ t: 'worker.detach', workerId: ORCHESTRATOR_ID });
    watching = 'no';
  }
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
  function paint() {
    const p = computePhase();
    dock.dataset.phase = p;
    dock.classList.toggle('folded', !expanded);
    dock.classList.toggle('muted', !!mic?.muted);
    const working = p === 'working' && workingSince ? ` · ${clock(Date.now() - workingSince)}` : '';
    phaseEl.textContent = mic?.muted && (p === 'listening' || p === 'hearing') ? 'Muted' : `${PHASE_WORDS[p]}${working}`;
    timeEl.textContent = startedAt ? clock(Date.now() - startedAt) : '';
    const muted = !!mic?.muted;
    void (muteBtn.replaceChildren(icon(muted ? 'micOff' : 'mic', 16)), muteBtn.setAttribute('aria-pressed', String(muted)), muteBtn.setAttribute('aria-label', muted ? 'Unmute' : 'Mute'), (muteBtn.title = muted ? 'Unmute (M)' : 'Mute (M)'));
    void (foldBtn.replaceChildren(icon('chevron', 13)),
    foldBtn.setAttribute('aria-expanded', String(expanded)),
    foldBtn.setAttribute('aria-label', expanded ? 'Hide transcript' : 'Show transcript'),
    (foldBtn.title = foldBtn.getAttribute('aria-label')!));
    if (!lines.length && !empty.isConnected) transcript.append(empty);
  }
  function setMuted(on: boolean) {
    if (!mic) return;
    mic.muted = on;
    paint();
  }
  async function start() {
    if (call) return void dock.querySelector<HTMLButtonElement>('.voice-end')?.focus();
    if (!host.live()) return void toast('Connect to the office first.', 'warn');
    const mission = host.mission()?.orchestrator;
    if (mission && !mission.settings.on) return void toast('The Orchestrator is off. Turn it on in Settings → Orchestrator to call it.', 'warn');
    void ((lines = []), transcript.replaceChildren(empty), (phase = 'connecting'), (startedAt = 0), (workingSince = 0), (expanded = true), (dock.hidden = false), restorePlace(), paint());
    raf = requestAnimationFrame(frame);
    tick = setInterval(paint, 1000);
    // The click is the user gesture browsers need for audio: open both before anything awaits the network.
    speaker = new Speaker();
    const live = new LiveCall({
      ready: (resumed) => {
        void ((phase = 'listening'), relay?.reconnected(), paint());
        if (!resumed) void ((startedAt = Date.now()), watch(), listeners.forEach((fn) => fn()));
      },
      audio: (pcm) => speaker?.play(pcm),
      heard: (text) => void ((heardAt = Date.now()), stream('you', text)),
      said: (text) => stream('gemini', text),
      turnEnded: () => closeLines(),
      interrupted: () => speaker?.interrupt(),
      toolCall: (calls) => relay?.toolCall(calls),
      toolCancelled: (ids) => relay?.cancelled(ids),
      reconnecting: () => void ((phase = 'reconnecting'), paint()),
      ended: (error) => stop(error ?? 'The call ended.'),
    });
    call = live;
    relay = new VoiceRelay({
      prompt: (text) => action({ t: 'orchestrator.prompt', prompt: text, voice: true }),
      interrupt: () => action({ t: 'orchestrator.interrupt' }),
      readThread,
      mission: host.mission,
      respond: (responses) => void live.respond(responses),
      update: (text) => void live.sendText(text),
      event: relayEvent,
    });
    const opened = await Mic.open((pcm) => {
      micLevel = micLevel * 0.6 + level(pcm) * 0.4;
      call?.sendAudio(pcm);
    });
    if (call !== live) return typeof opened === 'string' ? undefined : opened.close();
    if (typeof opened === 'string') {
      // Listen and type instead. Gemini closes a call that hears nothing for two minutes, so keep it alive.
      void (addLine('relay', `${MIC_WORDS[opened]} You can still listen and type below.`, 'warn'), closeLines());
      keepAlive = setInterval(() => call?.sendAudio(new Int16Array(1600)), 30_000);
      dock.classList.add('no-mic');
    } else mic = opened;
    try {
      await live.start();
    } catch (err) {
      if (call !== live) return;
      const noKey = err instanceof LiveCallError && err.noKey;
      stop(err instanceof Error ? err.message : 'The call couldn’t start.', true);
      if (noKey) host.settings('connections');
    }
  }
  function stop(why?: string, failed = false) {
    const wasLive = !!startedAt;
    unwatch();
    void (call?.close(), mic?.close(), speaker?.close(), cancelAnimationFrame(raf), clearInterval(tick), clearInterval(keepAlive), dock.classList.remove('no-mic'));
    void ((call = undefined), (mic = undefined), (speaker = undefined), (relay = undefined), (startedAt = 0), (dock.hidden = true), listeners.forEach((fn) => fn()));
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
