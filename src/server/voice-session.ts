import { Engine } from './rust-engine.js';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { SessionSocket } from './server-runtime/desktop-stream.js';
import { WebSocket } from 'ws';
import type { MissionControlState } from '../shared/mission-control.js';
import { parseVoiceClientMessage, type VoiceAudioFormat, type VoiceClientMessage, type VoiceHistoryMessage, type VoicePlaybackProgress, type VoiceSentenceKey, type VoiceServerMessage } from '../shared/voice-wire.js';
import { caption } from './voice-rewrite.js';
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
type Sentence = { spoken: string; text: string; audio?: Omit<Audio, 'audio'> & { file: string } };
type Narration = { messageId: string; sentences: Sentence[] };
type NarrationJob = NarrationMessage & { nextSentence?: number };
type Generation = { id: string; cancel: AbortController };
const generation = (): Generation => ({ id: randomUUID(), cancel: new AbortController() });
const AUDIO_CHUNK_BYTES = 24 * 1024;
const MAX_SOCKET_BUFFER = 16 * 1024 * 1024;
const PING_MS = 15_000;
const PROMPT_RETRY_MS = 200;

export class VoiceSession {
  private watcher?: Watcher;
  private config?: CallConfig;
  private started = false;
  private starting = false;
  private ended = false;
  private readonly playback = new Engine('voice');
  private promptRetry?: NodeJS.Timeout;
  private current = generation();
  private cacheDir?: Promise<string>;
  private readonly history = new Map<string, Narration>();
  constructor(
    private readonly office: VoiceOffice,
    private readonly peer: VoicePeer,
    private readonly closed: () => void,
    private readonly caller: Caller,
  ) {
    this.playback.call('call.reset', { generationId: this.current.id });
  }

  command(raw: string) {
    if (this.ended) return;
    const message = parseVoiceClientMessage(raw);
    if (!message) return;
    if (message.t === 'end') return this.stop();
    if (message.t === 'start') return void this.start();
    if (!this.started) return;
    switch (message.t) {
      case 'history':
        return this.sendHistory();
      case 'type':
        return this.submit(message.text);
      case 'playback-progress':
        return this.progress(message);
      case 'stop-speaking':
        if (message.generationId === this.current.id) {
          this.resetPlayback(true, this.playback.call<string | null>('call.skip') ?? undefined);
          this.next();
        }
        return;
      case 'interrupt':
        return this.interrupt(message);
      case 'replay':
        return void this.replay(message.messageId);
    }
  }

  private async start() {
    if (this.started || this.starting) return;
    this.starting = true;
    const startedAt = this.now();
    const state = this.office.mission().orchestrator;
    if (!state.settings.on) return this.stop('The Orchestrator is off. Turn it on in Settings \u2192 Orchestrator.', true);
    try {
      this.watcher = this.office.watch(
        startedAt,
        (message) => this.enqueue(message),
        (active) => this.rewound(active),
      );
      const [config] = await Promise.all([this.office.config(), this.watcher.start()]);
      if (this.ended) return;
      if ('error' in config) return this.stop(config.error, true);
      this.config = config;
      this.started = true;
      this.peer.send({ t: 'started', startedAt, generationId: this.current.id });
      this.missionChanged();
      this.next();
    } catch {
      this.stop('Could not start a narration call.', true);
    }
  }

  private now() {
    return (this.office.now ?? Date.now)();
  }

  wake() {
    this.watcher?.wake();
    this.flushPrompt();
  }

  missionChanged() {
    if (!this.started || this.ended) return;
    const mission = this.office.mission().orchestrator;
    if (!mission.settings.on) return this.stop('The Orchestrator was turned off.', true);
    const msg = this.playback.call<VoiceServerMessage | null>('call.mission', {
      turn: this.office.turn(),
      team: mission.team.map(({ status, name, floorName, activity }) => ({ status, name, floorName, activity })),
      asked: mission.agent?.worker?.lastInputAt !== undefined,
    });
    if (msg) this.peer.send(msg);
    this.flushPrompt();
  }
  private submit(text: string) {
    const error = this.playback.call<string | null>('call.submit', { ...this.office.turn(), text });
    if (error) return this.error(error);
    this.flushPrompt();
  }
  private flushPrompt() {
    if (this.ended) return;
    const turn = this.office.turn();
    const action = this.playback.call<{ retry: true; cancel: boolean } | { retry?: false; text: string; note?: string } | null>('call.flush', turn);
    if (!action) return;
    if (action.retry) {
      if (action.cancel && this.cancelTurn(turn.id)) {
        this.note(false);
        this.resetPlayback();
      }
      // Escape returns before Droid accepts another paste. Retry even without a Stop hook.
      this.promptRetry ??= setTimeout(() => {
        this.promptRetry = undefined;
        this.flushPrompt();
      }, PROMPT_RETRY_MS).unref();
      return;
    }
    clearTimeout(this.promptRetry);
    this.promptRetry = undefined;
    const error = this.office.prompt(action.text, this.caller.device, action.note);
    if (error) return this.error(error);
    this.playback.call('call.submitted');
  }
  private cancelTurn(id?: string) {
    if (!this.office.interrupt()) return false;
    this.playback.call('call.cancelled', id);
    return true;
  }

  private interrupt(message: Extract<VoiceClientMessage, { t: 'interrupt' }>) {
    const turn = this.office.turn();
    if (this.current.id !== message.generationId || turn.id !== message.turnId) return;
    if (message.progress) this.progress(message.progress);
    this.note(true);
    this.resetPlayback();
    if (turn.working) this.cancelTurn(turn.id);
  }

  private note(replace: boolean) {
    const id = this.playback.call<string | null>('call.last');
    const sentences = id ? this.history.get(id)?.sentences.map((s) => s.text) : undefined;
    this.playback.call('call.note', { now: this.now(), sentences, replace });
  }
  private progress(progress: VoicePlaybackProgress) {
    this.playback.call('call.progress', progress);
  }
  private resetPlayback(keepQueue = false, skip?: string, kept?: ReadonlySet<string>) {
    this.current.cancel.abort();
    this.current = generation();
    this.playback.call('call.reset', { keepQueue, skip, kept: kept ? [...kept] : undefined, generationId: this.current.id });
    this.peer.send({ t: 'playback-reset', generationId: this.current.id });
  }
  private rewound(kept: ReadonlySet<string>) {
    if (this.playback.call<boolean>('call.rewind', [...kept])) {
      this.resetPlayback(true, undefined, kept);
      this.next();
    }
  }
  private enqueue(message: NarrationMessage) {
    this.playback.call('call.enqueue', message);
    this.next();
  }
  private next() {
    if (!this.started || this.ended || !this.config) return;
    const message = this.playback.call<NarrationJob | null>('call.next');
    if (!message) return;
    const gen = this.current;
    void this.narrate(message, gen, this.config)
      .catch(() => {
        if (!gen.cancel.signal.aborted) this.error('Could not narrate this message.');
      })
      .finally(() => this.finish(gen));
  }
  private finish(gen: Generation) {
    if (this.current !== gen || this.ended) return;
    this.playback.call('call.finished', gen.id);
    this.next();
  }
  private async narrate(message: NarrationJob, gen: Generation, config: CallConfig) {
    const signal = gen.cancel.signal;
    let item = this.history.get(message.id);
    if (!item) {
      const result = await config.rewrite(message, signal);
      signal.throwIfAborted();
      const sentences = result.map((spoken) => ({ spoken, text: caption(spoken) })).filter((s) => s.text);
      if (!sentences.length) return;
      item = { messageId: message.id, sentences };
    }
    let announced = false;
    for (let index = message.nextSentence ?? 0; index < item.sentences.length; index++) {
      const sentence = item.sentences[index];
      const cached = !!sentence.audio;
      let audio: Buffer;
      try {
        if (sentence.audio) audio = await readFile(sentence.audio.file, { signal });
        else {
          const { audio: bytes, ...info } = await config.synth(sentence.spoken, signal);
          signal.throwIfAborted();
          const dir = await (this.cacheDir ??= mkdtemp(path.join(tmpdir(), 'office-voice-history-')).catch((error: unknown) => {
            this.cacheDir = undefined;
            throw error;
          }));
          const file = path.join(dir, randomUUID());
          await writeFile(file, bytes, { mode: 0o600, signal });
          signal.throwIfAborted();
          sentence.audio = { ...info, file };
          audio = bytes;
        }
      } catch {
        if (signal.aborted) return;
        this.error('The voice provider could not synthesize a sentence.');
        continue;
      }
      signal.throwIfAborted();
      if (!announced) {
        announced = true;
        this.history.set(message.id, item);
        this.peer.send({ t: 'message', generationId: gen.id, messageId: message.id, replay: false });
      }
      this.deliver(gen, item, index, audio);
      if (!cached) this.sendHistory(item);
    }
  }

  private deliver(gen: Generation, item: Narration, sentenceIndex: number, bytes: Buffer) {
    const sentence = item.sentences[sentenceIndex];
    const audio = sentence.audio;
    if (!audio) return;
    const key: VoiceSentenceKey = { generationId: gen.id, messageId: item.messageId, sentenceIndex };
    this.peer.send({ t: 'sentence', ...key, text: sentence.text, words: audio.words });
    for (let start = 0; start < bytes.length; start += AUDIO_CHUNK_BYTES) {
      const end = Math.min(start + AUDIO_CHUNK_BYTES, bytes.length);
      this.peer.send({ t: 'audio', ...key, format: audio.format, sampleRate: audio.sampleRate, chunkIndex: start / AUDIO_CHUNK_BYTES, final: end === bytes.length, data: bytes.subarray(start, end).toString('base64') });
    }
    this.playback.call('call.sent', { ...key, words: audio.words?.map((w) => w.text) });
  }
  private async replay(id?: string) {
    const replayable = (item: Narration) => item.sentences.some((sentence) => sentence.audio);
    const item = id ? this.history.get(id) : Array.from(this.history.values()).reverse().find(replayable);
    if (!item || !replayable(item)) return this.error('No narration is available to replay.');
    this.resetPlayback(true, item.messageId);
    const gen = this.current;
    this.playback.call('call.replay', item.messageId);
    const signal = gen.cancel.signal;
    this.peer.send({ t: 'message', generationId: gen.id, messageId: item.messageId, replay: true });
    try {
      for (const [i, sentence] of item.sentences.entries()) {
        if (!sentence.audio) continue;
        const bytes = await readFile(sentence.audio.file, { signal });
        signal.throwIfAborted();
        this.deliver(gen, item, i, bytes);
      }
    } catch {
      if (!signal.aborted) this.error('Could not replay this message.');
    } finally {
      this.finish(gen);
    }
  }

  private sendHistory(item?: Narration) {
    const messages: VoiceHistoryMessage[] = (item ? [item] : [...this.history.values()]).flatMap(({ messageId, sentences }) => {
      const cached = sentences.flatMap((sentence, sentenceIndex) => (sentence.audio ? [{ sentenceIndex, text: sentence.text }] : []));
      return cached.length ? [{ messageId, sentences: cached }] : [];
    });
    this.peer.send({ t: 'history', messages, ...(item ? { append: true } : {}) });
  }

  private error(text: string) {
    this.peer.send({ t: 'error', text });
  }

  stop(why = 'Call ended.', failed = false) {
    if (this.ended) return;
    this.ended = true;
    this.current.cancel.abort();
    this.watcher?.close();
    this.playback.call('call.stop');
    this.history.clear();
    void this.cacheDir?.then((dir) => rm(dir, { recursive: true, force: true })).catch(() => undefined);

    clearTimeout(this.promptRetry);
    this.peer.send({ t: 'ended', text: why, failed });
    this.peer.close();
    this.closed();
  }
}

export class VoiceCalls {
  private calls = new Map<VoiceSession, Caller>();

  constructor(private readonly office: VoiceOffice) {}

  accept(ws: SessionSocket, caller: Caller) {
    const call = this.open(
      {
        send: (message) => {
          if (ws.readyState !== WebSocket.OPEN) return;
          if (ws.bufferedAmount > MAX_SOCKET_BUFFER) return ws.terminate();
          ws.send(JSON.stringify(message));
        },
        close: () => ws.close(1000, 'Call ended'),
      },
      caller,
    );
    let alive = true;
    const ping = setInterval(() => {
      if (!alive) return ws.terminate();
      alive = false;
      if (ws.readyState === WebSocket.OPEN) ws.ping();
    }, PING_MS).unref();
    ws.on('pong', () => {
      alive = true;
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
