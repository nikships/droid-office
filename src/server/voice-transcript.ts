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

export class VoiceTranscript {
  private next?: NodeJS.Timeout;
  private poll?: NodeJS.Timeout;
  private watched?: FSWatcher;
  private file?: string;
  private cursor?: () => Promise<ThreadNarrationRead>;
  private readonly transcript = new Engine('calls');

  constructor(
    private readonly options: TranscriptOptions,
    private readonly startedAt: number,
  ) {}

  async start() {
    this.transcript.call('scan.arm', { session: this.options.source()?.sessionId, started: this.startedAt });
    await this.scan();
    const every = this.transcript.call<number | null>('scan.poll');
    if (every) this.poll = setInterval(() => this.wake(), every).unref();
  }

  wake() {
    const delay = this.transcript.call<number | null>('scan.wake');
    if (!delay) return;
    this.next = setTimeout(() => {
      this.next = undefined;
      void this.scan();
    }, delay).unref();
  }

  close() {
    this.transcript.call('scan.stop');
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
    try {
      const source = this.options.source();
      const read = this.transcript.call<{ changed: boolean } | null>('scan.begin', source);
      if (!read || !source) return;
      try {
        if (read.changed) {
          this.cursor = this.options.reader.narrationCursor(source);
          this.bind(undefined);
        }
        const result = await this.cursor?.();
        const batch = this.transcript.call<{ file: string; rewound?: string[]; messages: NarrationMessage[] } | null>('scan.read', { ...result, current: this.options.source() });
        if (!batch) return;
        this.bind(batch.file);
        if (batch.rewound) this.options.rewound(new Set(batch.rewound));
        for (const message of batch.messages) this.options.message(message);
      } finally {
        if (this.transcript.call('scan.done')) this.wake();
      }
    } catch {
      // The file may have been replaced while reading.
      this.transcript.call('scan.failed');
      this.cursor = undefined;
      this.bind(undefined);
    }
  }
}
