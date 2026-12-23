import { Engine } from './rust-engine.js';
import type { SessionSocket } from './server-runtime/desktop-stream.js';
import { WebSocket } from 'ws';
import type { MissionControlState } from '../shared/mission-control.js';
import { parseVoiceClientMessage, type VoiceAudioFormat, type VoiceSentenceKey, type VoiceServerMessage } from '../shared/voice-wire.js';

import type { SynthesizedVoice } from './voice-providers.js';
import type { NarrationMessage } from './voice-transcript.js';

type Caller = { device?: string; dashboard: boolean; local?: boolean };
type Audio = SynthesizedVoice & { format: VoiceAudioFormat; sampleRate: number };
type CallConfig = {
  rewrite(message: NarrationMessage, cancel: AbortSignal): Promise<string[]>;
  synth(text: string, cancel: AbortSignal): Promise<Audio>;
};
type Watcher = { start(): Promise<void>; wake(): void; close(): void };
export type VoiceOffice = {
  config(): Promise<CallConfig | { error: string }>;
  mission(): MissionControlState;
  turn(): { id?: string; working: boolean; waiting: boolean };
  prompt(text: string, device?: string, interruption?: string): string | undefined;
  interrupt(): boolean;
  watch(startedAt: number, message: (message: NarrationMessage) => void, rewound: (active: ReadonlySet<string>) => void): Watcher;
  now?(): number;
};
export type VoicePeer = { send(message: VoiceServerMessage): void; close(): void };
type Frame = { sent: VoiceSentenceKey & { words?: string[] }; frames: VoiceServerMessage[] };
type Effect =
  | { op: 'start' | 'mission' | 'flush' | 'deliver' | 'next' }
  | { op: 'send' | 'reset' | 'close'; value: VoiceServerMessage }
  | { op: 'watch'; startedAt: number }
  | { op: 'cancel'; id: string | null; note: boolean }
  | { op: 'prompt'; value: { text: string; note?: string } }
  | { op: 'retry'; ms: number }
  | { op: 'rewrite'; token: number; job: NarrationMessage }
  | { op: 'frame'; token: number; key: VoiceSentenceKey; spoken: string | null };

export class VoiceSession {
  private watcher?: Watcher;
  private config?: CallConfig;
  private readonly session = new Engine('calls');
  private readonly media = this.session.voiceMedia();
  private promptRetry?: NodeJS.Timeout;
  private cancel = new AbortController();

  constructor(
    private readonly office: VoiceOffice,
    private readonly peer: VoicePeer,
    private readonly closed: () => void,
    private readonly caller: Caller,
  ) {}

  command(raw: string) {
    const message = parseVoiceClientMessage(raw);
    if (message) this.dispatch('command', { message, turn: message.t === 'type' || message.t === 'interrupt' ? this.office.turn() : undefined, now: this.now() });
  }
  private now() {
    return (this.office.now ?? Date.now)();
  }
  private dispatch(action: string, payload?: unknown, frames?: VoiceServerMessage[]) {
    if (this.cancel.signal.aborted) return;
    let signal = this.cancel.signal;
    for (const effect of this.session.call<Effect[]>(action, payload)) {
      // A synchronous peer callback can reset or close the call during send.
      if (signal.aborted) return;
      switch (effect.op) {
        case 'start':
          this.dispatch('begin', { now: this.now(), enabled: this.office.mission().orchestrator.settings.on });
          break;
        case 'watch':
          void this.watch(effect.startedAt);
          break;
        case 'mission':
          this.missionChanged();
          break;
        case 'send':
          this.peer.send(effect.value);
          break;
        case 'reset':
          this.cancel.abort();
          this.cancel = new AbortController();
          signal = this.cancel.signal;
          this.peer.send(effect.value);
          break;
        case 'close':
          this.cancel.abort();
          this.watcher?.close();
          clearTimeout(this.promptRetry);
          this.peer.send(effect.value);
          this.peer.close();
          this.closed();
          break;
        case 'flush':
          this.dispatch('flush', this.office.turn());
          break;
        case 'cancel':
          if (this.office.interrupt()) {
            this.dispatch('cancelled', { id: effect.id, note: effect.note, now: this.now() });
            signal = this.cancel.signal;
          }
          break;
        case 'retry':
          this.promptRetry = setTimeout(() => this.dispatch('retry', this.office.turn()), effect.ms).unref();
          break;
        case 'prompt':
          clearTimeout(this.promptRetry);
          this.dispatch('submitted', this.office.prompt(effect.value.text, this.caller.device, effect.value.note));
          break;
        case 'rewrite':
        case 'frame':
          if (this.config) void this.render(effect, this.config, signal);
          break;
        case 'deliver':
          for (const frame of frames ?? []) {
            if (signal.aborted) return;
            this.peer.send(frame);
          }
          break;
        case 'next':
          queueMicrotask(() => this.dispatch('next'));
          break;
      }
    }
  }

  private async watch(startedAt: number) {
    try {
      this.watcher = this.office.watch(
        startedAt,
        (message) => this.dispatch('enqueue', message),
        (active) => this.dispatch('rewind', [...active]),
      );
      const [config] = await Promise.all([this.office.config(), this.watcher.start()]);
      if ('error' in config) this.dispatch('ready', { error: config.error });
      else {
        this.config = config;
        this.dispatch('ready', { startedAt });
      }
    } catch {
      this.stop('Could not start a narration call.', true);
    }
  }

  private async render(effect: Extract<Effect, { op: 'rewrite' | 'frame' }>, config: CallConfig, signal: AbortSignal) {
    const { token } = effect;
    if (effect.op === 'rewrite') {
      let lines: string[];
      try {
        lines = await config.rewrite(effect.job, signal);
      } catch {
        if (!signal.aborted) this.dispatch('rewritten', { token, failed: true });
        return;
      }
      if (!signal.aborted) this.dispatch('rewritten', { token, lines });
      return;
    }
    let frame: Frame;
    try {
      const audio = effect.spoken === null ? undefined : await config.synth(effect.spoken, signal);
      signal.throwIfAborted();
      const meta = audio ? { format: audio.format, sampleRate: audio.sampleRate, words: audio.words } : undefined;
      frame = JSON.parse(await this.media.frame(JSON.stringify({ ...effect.key, meta }), audio?.audio)) as Frame;
    } catch {
      if (!signal.aborted) this.dispatch('frame', { token, failed: true });
      return;
    }
    if (!signal.aborted) this.dispatch('frame', { token, sent: frame.sent }, frame.frames);
  }

  wake() {
    this.watcher?.wake();
    this.dispatch('flush', this.office.turn());
  }
  missionChanged() {
    if (!this.session.call<boolean>('live')) return;
    const mission = this.office.mission().orchestrator;
    this.dispatch('mission', {
      enabled: mission.settings.on,
      turn: this.office.turn(),
      team: mission.team.map(({ status, name, floorName, activity }) => ({ status, name, floorName, activity })),
      asked: mission.agent?.worker?.lastInputAt !== undefined,
    });
  }
  stop(text?: string, failed = false) {
    this.dispatch('stop', { text, failed });
  }
}

export class VoiceCalls {
  private calls = new Map<VoiceSession, Caller>();

  constructor(private readonly office: VoiceOffice) {}

  accept(ws: SessionSocket, caller: Caller) {
    const channel = new Engine('calls');
    const { maxBuffer, pingMs } = channel.call<{ maxBuffer: number; pingMs: number }>('socket');
    const call = this.open(
      {
        send: (message) => {
          if (ws.readyState !== WebSocket.OPEN) return;
          if (ws.bufferedAmount > maxBuffer) return ws.terminate();
          ws.send(JSON.stringify(message));
        },
        close: () => ws.close(1000, 'Call ended'),
      },
      caller,
    );
    const ping = setInterval(() => {
      if (!channel.call('ping')) return ws.terminate();
      if (ws.readyState === WebSocket.OPEN) ws.ping();
    }, pingMs).unref();
    ws.on('pong', () => {
      channel.call('pong');
    });
    ws.on('message', (data, binary) => {
      if (binary) return ws.close(1003, 'Voice calls use JSON messages');
      call.command((Array.isArray(data) ? Buffer.concat(data) : Buffer.isBuffer(data) ? data : Buffer.from(data)).toString('utf8'));
    });
    ws.on('close', () => void (clearInterval(ping), call.stop()));
    ws.on('error', () => ws.terminate());
    return call;
  }

  open(peer: VoicePeer, caller: Caller = { dashboard: false }) {
    const call = new VoiceSession(this.office, peer, () => this.calls.delete(call), caller);
    this.calls.set(call, caller);
    return call;
  }

  wake() {
    for (const call of this.calls.keys()) call.wake();
  }

  missionChanged() {
    for (const call of this.calls.keys()) call.missionChanged();
  }

  closeWhere(matches: (caller: Caller) => boolean, why: string) {
    for (const [call, caller] of this.calls) if (matches(caller)) call.stop(why, true);
  }

  closeAll(why: string) {
    this.closeWhere(() => true, why);
  }
}
