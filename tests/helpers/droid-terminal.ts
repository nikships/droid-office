import type { TestContext } from 'node:test';
import type { Pty } from '../../src/server/ptys.js';
import { ServerTerminal } from '../../src/server/screen.js';
import { newWorker, type Worker } from '../../src/server/worker-runtime/state.js';
import type { WorkerInfo } from '../../src/shared/protocol.js';

type Waiting = { text: string; group: 'steering' | 'queued' };
const WIDTH = 76;
const ROWS_SHOWN = 3;
const BOX_ROWS = 26;

/**
 * Droid's message queue and input box as recorded from real sessions: a queue shows three rows and counts the rest, Escape
 * joins the waiting steers in the input box with a blank line and keeps the queued messages, Ctrl+U takes a line's text and
 * then its line break, and Ctrl+X empties the queue but not the box.
 */
export class DroidTerminal {
  readonly writes: string[] = [];
  readonly submitted: string[] = [];
  waiting: Waiting[] = [];
  box = '';
  busy = true;
  /** Droid ignores a key now and then, such as Ctrl+X while it repaints. */
  deaf = new Set<string>();
  private readonly term = new ServerTerminal({ cols: WIDTH + 4, rows: 60 });

  constructor(
    t: TestContext,
    readonly worker: Worker,
  ) {
    t.after(() => this.term.dispose());
    worker.term = this.term;
    worker.pty = { id: 'pty', pid: 1, write: (data) => this.write(data), resize() {}, kill() {}, onData() {}, onExit() {} } as Pty;
    this.draw();
  }

  /** What someone types in the terminal itself. */
  type(text: string) {
    this.box += text;
    this.draw();
  }

  /** The next step takes the steers: Droid submits each and runs its prompt hook. */
  takeSteers(): string[] {
    const taken = this.waiting.filter((item) => item.group === 'steering').map((item) => item.text);
    this.waiting = this.waiting.filter((item) => item.group !== 'steering');
    this.submitted.push(...taken);
    this.draw();
    return taken;
  }

  private write(data: string) {
    this.writes.push(data);
    if (this.deaf.has(data)) return;
    const paste = /^\x1b\[200~([\s\S]*)\x1b\[201~$/.exec(data);
    if (paste) this.box += paste[1];
    else if (data === '\x1b') this.escape();
    else if (data === '\r' || data === '\x1b[13;5u') this.enter(data === '\r' ? 'steering' : 'queued');
    else if (data === '\x18') this.waiting = [];
    else for (const key of data) if (key === '\x15') this.box = this.box.endsWith('\n') ? this.box.slice(0, -1) : this.box.slice(0, this.box.lastIndexOf('\n') + 1);
    this.draw();
  }

  private enter(group: Waiting['group']) {
    if (!this.box) return;
    if (this.busy) this.waiting.push({ text: this.box, group });
    else void (this.submitted.push(this.box), (this.busy = true));
    this.box = '';
  }

  private escape() {
    if (!this.busy) return;
    this.busy = false;
    const steers = this.waiting.filter((item) => item.group === 'steering').map((item) => item.text);
    this.waiting = this.waiting.filter((item) => item.group === 'queued');
    if (steers.length) this.box = steers.join('\n\n');
  }

  private draw() {
    const shown = (text: string) => {
      const first = text.split('\n')[0];
      return first === text && first.length <= 60 ? text : `${first.slice(0, 60)}…`;
    };
    const list = (title: string, group: Waiting['group'], noun: string) => {
      const items = this.waiting.filter((item) => item.group === group);
      const more = items.length - ROWS_SHOWN;
      return items.length ? [`   ${title}`, ...items.slice(0, ROWS_SHOWN).map((item) => `   ${shown(item.text)}`), ...(more > 0 ? [`   +${more} more ${noun} item${more > 1 ? 's' : ''}`] : [])] : [];
    };
    const wrapped = this.box.split('\n').flatMap((line) => line.match(new RegExp(`.{1,${WIDTH - 6}}`, 'gu')) ?? ['']);
    const hidden = wrapped.length - BOX_ROWS;
    const lines = hidden > 0 ? wrapped.slice(hidden) : wrapped;
    const boxRows = [
      ...(hidden > 0 ? [`  ↑ ${hidden} more`] : []),
      ...lines.map((line, i) => `${i ? ' ' : '>'} ${!this.box && this.busy ? 'Enter to steer · Ctrl+Enter to queue' : line}`),
      ...(this.box && this.busy ? ['  Enter to steer · Ctrl+Enter to queue'] : []),
      ...(hidden > 0 ? ['  Ctrl+P to open in editor'] : []),
    ];
    const rows = [
      '   Read a file',
      '',
      ...(this.busy ? [] : ['●  Request cancelled by user', '']),
      ...list('Steering messages:', 'steering', 'steering'),
      ...list('Queued messages:', 'queued', 'queued'),
      ...(this.waiting.length ? ['   Ctrl+R to modify queue   Ctrl+G to pull top   Ctrl+X to clear queue', ''] : []),
      ...(this.busy ? [' ⠋ Thinking...  (Press ESC to stop)'] : []),
      ' Auto (High) · allow all commands',
      `╭${'─'.repeat(WIDTH)}╮`,
      ...boxRows.map((row) => `│ ${row.padEnd(WIDTH - 2)} │`),
      `╰${'─'.repeat(WIDTH)}╯`,
      '[⏱ 4m 20s, context: 3%] ? for help',
      '/repo | main',
    ];
    this.term.write(`\x1b[H\x1b[2J${rows.join('\r\n')}`);
    this.worker.termSeq++;
  }
}

export const workingWorker = (over: Partial<WorkerInfo> = {}): Worker =>
  newWorker(
    { id: 'worker', kind: 'agent', name: 'Pixel', deskId: 'desk-1', color: '#ff8a5b', status: 'working', sessionId: 'session', acked: true, createdBy: 'test', createdAt: 1, cols: 80, rows: 60, open: false, ...over },
    'test-hook-token',
  );

/** Runs the mocked clock in small steps: one long tick would date every timer in it at its end. */
export function advance(t: TestContext, ms: number) {
  for (let left = ms; left > 0; left -= 20) t.mock.timers.tick(Math.min(20, left));
}

/** Runs the mocked clock until `work` settles, letting real promises run between ticks. */
export async function settled<T>(t: TestContext, work: Promise<T>): Promise<T> {
  let done = false;
  void work.finally(() => (done = true)).catch(() => {});
  for (let i = 0; i < 1000 && !done; i++) {
    await new Promise((resolve) => setImmediate(resolve));
    if (!done) t.mock.timers.tick(20);
  }
  return work;
}
