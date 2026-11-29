import type { WTermAdapter } from './term-engine/wterm';
import { TERMINAL_CHECKPOINT_FORMAT, type TerminalCheckpoint, type TerminalSnapshot } from '../shared/terminal-snapshot';

type Sink = Pick<WTermAdapter, 'reset' | 'resize' | 'write'> & {
  holdSnapshot?: () => () => void;
  restoreCheckpoint?: (checkpoint: TerminalCheckpoint) => void;
};
type Geometry = { cols: number; rows: number };

export function applyTerminalSnapshot(term: Sink, snapshot: TerminalSnapshot, done: () => void) {
  if (snapshot.format === TERMINAL_CHECKPOINT_FORMAT) {
    if (!term.restoreCheckpoint) throw new Error('Terminal checkpoint restore is unavailable');
    term.restoreCheckpoint(snapshot);
    term.write('', done);
  } else {
    if (snapshot.format !== undefined && snapshot.format !== 'text') throw new Error('Unsupported terminal checkpoint');
    term.reset();
    term.resize(snapshot.cols, snapshot.rows);
    term.write(snapshot.data, done);
  }
}

/** Terminal writes stay ordered across snapshots, reconnects and disposal. Never retain an
 * unbounded stream while a snapshot is parsing; request a newer snapshot instead. */
export class TerminalMirror {
  ready = false;
  private generation = 0;
  private cancelHold?: () => void;
  private waiting = true;
  private pending: (string | Geometry)[] = [];
  private bytes = 0;
  private visible = true;

  constructor(
    private term: Sink,
    private onReady: (snapshot: TerminalSnapshot) => void,
    private resnapshot: () => void,
    private inputReady?: (ready: boolean) => void,
    private onSnapshotError?: () => void,
    private onGeometry: (cols: number, rows: number) => void = (cols, rows) => term.resize(cols, rows),
  ) {}

  disconnect() {
    this.generation++;
    this.cancelHold?.();
    this.cancelHold = undefined;
    this.ready = false;
    this.inputReady?.(false);
    this.waiting = true;
    this.pending = [];
    this.bytes = 0;
  }

  /** Hidden following terminals discard live parsing, then hydrate once from the authoritative PTY. */
  setVisible(visible: boolean) {
    if (visible === this.visible) return false;
    this.visible = visible;
    this.disconnect();
    if (visible) this.resnapshot();
    return true;
  }

  snapshot(snapshot: TerminalSnapshot) {
    if (!this.visible) return;
    this.disconnect();
    this.cancelHold = this.term.holdSnapshot?.();
    this.waiting = false;
    const generation = this.generation;
    // Drain old async writes *before* clearing them. Live data arriving meanwhile waits below.
    this.term.write('', () => {
      if (generation !== this.generation) return;
      const applied = () => {
        if (generation !== this.generation) return;
        let next = 0;
        const flush = () => {
          if (generation !== this.generation) return;
          let event = this.pending[next];
          while (event !== undefined && typeof event !== 'string') {
            next++;
            this.onGeometry(event.cols, event.rows);
            event = this.pending[next];
          }
          if (typeof event === 'string') {
            const first = next;
            while (typeof this.pending[next] === 'string') next++;
            this.term.write(this.pending.slice(first, next).join(''), flush);
            return;
          }
          this.pending = [];
          this.bytes = 0;
          this.ready = true;
          this.cancelHold = undefined;
          this.inputReady?.(true);
          this.onReady(snapshot);
        };
        flush();
      };
      try {
        applyTerminalSnapshot(this.term, snapshot, applied);
      } catch {
        this.disconnect();
        this.onSnapshotError?.();
      }
    });
  }

  data(data: string) {
    if (this.waiting) return;
    if (this.ready) return this.term.write(data);
    if (data.length) this.enqueue(data, data.length + 1);
  }

  geometry(cols: number, rows: number) {
    if (this.waiting) return;
    if (this.ready) return this.onGeometry(cols, rows);
    this.enqueue({ cols, rows }, 32);
  }

  private enqueue(event: string | Geometry, size: number) {
    this.pending.push(event);
    this.bytes += size;
    if (this.bytes > 1024 * 1024) {
      this.disconnect();
      this.resnapshot();
    }
  }
}

const FOCUS_IN = '\x1b[I';
const FOCUS_OUT = '\x1b[O';

/** Real focus transitions are not keystrokes and never take ownership of the PTY size. */
export function isFocusReport(data: string): boolean {
  return data === FOCUS_IN || data === FOCUS_OUT;
}

/** Replay lost any live focus transition: reassert focus only if the program requested it. */
export function snapshotFocusReport(hasFocus: boolean, reporting: boolean): string | undefined {
  return hasFocus && reporting ? FOCUS_IN : undefined;
}
