import { Engine } from './rust-engine.js';
import { watch, type FSWatcher } from 'node:fs';
import type { ThreadNarrationRead, ThreadSession, WorkerThreadReader } from './worker-thread.js';

export type NarrationMessage = { id: string; text: string; request?: string };
type TranscriptOptions = {
  source(): ThreadSession | undefined;
  reader: Pick<WorkerThreadReader, 'narrationCursor'>;
  message(message: NarrationMessage): void;
  rewound(active: ReadonlySet<string>): void;
};

const sourceKey = (source: ThreadSession) => JSON.stringify([source.sessionId, source.cwd, source.since ?? 0, source.transcript ?? '']);
const WATCH_FALLBACK_MS = 500;

export class VoiceTranscript {
  private stopped = false;
  private next?: NodeJS.Timeout;
  private poll?: NodeJS.Timeout;
  private watched?: FSWatcher;
  private file?: string;
  private reading = false;
  private again = false;
  private key?: string;
  private cursor?: () => Promise<ThreadNarrationRead>;
  private readonly transcript = new Engine('voice');

  constructor(
    private readonly options: TranscriptOptions,
    private readonly startedAt: number,
  ) {}

  async start() {
    this.transcript.call('arm', { session: this.options.source()?.sessionId, started: this.startedAt });
    await this.scan();
    if (!this.stopped) this.poll = setInterval(() => this.wake(), WATCH_FALLBACK_MS).unref();
  }

  wake() {
    if (this.stopped || this.next) return;
    this.next = setTimeout(() => {
      this.next = undefined;
      void this.scan();
    }, 20).unref();
  }

  close() {
    this.stopped = true;
    clearInterval(this.poll);
    clearTimeout(this.next);
    this.watched?.close();
  }

  private bind(file?: string) {
    if (this.watched && this.file === file) return;
    this.watched?.close();
    this.watched = undefined;
    this.file = file;
    if (!file) return;
    try {
      const watcher = watch(file, (event) => {
        if (event === 'rename') this.bind(undefined);
        this.wake();
      });
      watcher.on('error', () => {
        if (watcher === this.watched) this.bind(undefined);
      });
      this.watched = watcher.unref();
    } catch {
      // The fallback scan picks up a transcript created or moved between stat and watch.
    }
  }

  private async scan() {
    if (this.stopped) return;
    if (this.reading) {
      this.again = true;
      return;
    }
    this.reading = true;
    try {
      const source = this.options.source();
      if (!source) return;
      const key = sourceKey(source);
      if (this.key !== key) {
        this.key = key;
        this.cursor = this.options.reader.narrationCursor(source);
        this.transcript.call('reset');
        this.bind(undefined);
      }
      const result = await this.cursor?.();
      const current = this.options.source();
      if (this.stopped || !result?.file) return;
      if (!current || sourceKey(current) !== key) {
        this.again = true;
        return;
      }
      this.bind(result.file);
      const { rewound, messages } = this.transcript.call<{ rewound?: string[]; messages: NarrationMessage[] }>('records', { session: source.sessionId, records: result.records, rebuilt: result.rebuilt });
      if (rewound) this.options.rewound(new Set(rewound));
      for (const message of messages) this.options.message(message);
    } catch {
      // A rewind can replace the file while it is being read. Retry from a fresh cursor in the fallback scan.
      this.cursor = undefined;
      this.key = undefined;
      this.bind(undefined);
    } finally {
      this.reading = false;
      if (this.again) {
        this.again = false;
        this.wake();
      }
    }
  }
}
