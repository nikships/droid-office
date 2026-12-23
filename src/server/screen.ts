import type { CellData, CursorState, TerminalPosition, TerminalRowMetadata, TrackedTerminalPosition } from '@wterm/core';
import { KITTY_CELL_PX_H, KITTY_CELL_PX_W, KittyGraphicsStore, type KittyGraphicsCheckpoint } from '../shared/kitty.js';
import { BLANK_CELL } from '../shared/office-ghostty/abi.js';
import type { TerminalCheckpoint } from '../shared/terminal-snapshot.js';
import { Engine } from './rust-engine.js';
import type { ScreenFrame } from './screen-frame.js';
export const SERVER_CELL_PX_W = KITTY_CELL_PX_W;
export const SERVER_CELL_PX_H = KITTY_CELL_PX_H;
export type ServerCellData = CellData & { overline?: boolean; underlineColorIndex?: number };
export type GhosttyScreenView = {
  getCols(): number;
  getRows(): number;
  getCell(row: number, col: number): ServerCellData;
  getRowMetadata?(row: number): TerminalRowMetadata | null;
  getScrollbackCount(): number;
  getScrollbackLineLen(offset: number): number;
  getScrollbackCell(offset: number, col: number): ServerCellData;
  getScrollbackRowMetadata?(offset: number): TerminalRowMetadata | null;
};
export type GhosttyScreenKind = 'normal' | 'alternate';
export type ServerTerminalOptions = { cols: number; rows: number; scrollback?: number; onTitleChange?: (title: string) => void; onWriteParsed?: () => void; onResize?: (cols: number, rows: number) => void };

type Row = { cells: ServerCellData[]; meta: TerminalRowMetadata };
type Parsed = { reply: string; alt: boolean; title: string };
type View = 'active' | GhosttyScreenKind;
export class ServerTerminal {
  readonly core;
  private readonly engine: Engine;
  private reply?: (data: string) => void;
  private generation = 0;
  private epoch = 0;
  private disposed = false;
  cols: number;
  rows: number;
  title = '';
  usingAltScreen = false;
  constructor(private readonly opts: ServerTerminalOptions) {
    this.cols = opts.cols;
    this.rows = opts.rows;
    this.engine = new Engine('screen', { cols: opts.cols, rows: opts.rows, scrollback: opts.scrollback });
    this.core = {
      ...this.screenView('active'),
      getMode: (mode: number, ansi = false) => this.engine.call<boolean>('mode', (mode & 0x7fff) | (ansi ? 0x8000 : 0)),
      getCursor: () => this.engine.call<CursorState>('cursor'),
      trackPosition: (pos: TerminalPosition) => this.track(pos),
    };
  }
  private track({ row, col }: TerminalPosition): TrackedTerminalPosition | null {
    if (col !== 0 || row < 0 || !Number.isInteger(row)) return null;
    const handle = this.engine.call<number | null>('track', row);
    if (!handle) return null;
    const epoch = this.epoch;
    const alt = this.usingAltScreen;
    let released = false;
    const dispose = () => {
      if (!released && epoch === this.epoch) this.engine.call('release', handle);
      released = true;
    };
    return {
      dispose,
      resolve: () => {
        if (released || epoch !== this.epoch) return null;
        const at = alt === this.usingAltScreen ? this.engine.call<number | null>('resolve', handle) : null;
        if (at === null) {
          dispose();
          return null;
        }
        return { row: at, col };
      },
    };
  }
  // Consumers walk one row at a time. Retain just the current row per view
  // instead of crossing the native boundary per cell or storing the full history.
  screenView(which: View): GhosttyScreenView {
    let generation = -1,
      index = -1,
      history = false,
      cached: Row | null = null,
      count: number | undefined;
    const refresh = () => {
      if (generation === this.generation) return;
      generation = this.generation;
      cached = null;
      index = -1;
      count = undefined;
    };
    const row = (i: number, prior = false) => {
      refresh();
      if (i !== index || history !== prior) {
        cached = this.engine.call<Row | null>('row', { which, row: i, history: prior });
        index = i;
        history = prior;
      }
      return cached;
    };
    return {
      getCols: () => this.cols,
      getRows: () => this.rows,
      getCell: (i, col) => row(i)?.cells[col] ?? BLANK_CELL,
      getRowMetadata: (i) => row(i)?.meta ?? null,
      getScrollbackCount: () => {
        refresh();
        return (count ??= this.engine.call<number>('history', { which }));
      },
      getScrollbackLineLen: (i) => row(i, true)?.cells.length ?? 0,
      getScrollbackCell: (i, col) => row(i, true)?.cells[col] ?? BLANK_CELL,
      getScrollbackRowMetadata: (i) => row(i, true)?.meta ?? null,
    };
  }
  frame(last: string[]): ScreenFrame | null {
    return this.engine.call('frame', last);
  }
  setResponder(reply: ((data: string) => void) | undefined) {
    this.reply = reply;
  }
  private parsed({ title, alt, reply }: Parsed) {
    this.generation++;
    this.usingAltScreen = alt;
    // The detached host writes one combined response to the PTY. Preserve
    // individual callback boundaries here, including ESC-backslash terminators.
    if (this.reply && reply) for (const response of reply.split(/(?=\x1b(?!\\))/u)) this.reply?.(response);
    if (title !== this.title) {
      this.title = title;
      this.opts.onTitleChange?.(title);
    }
  }
  write(data: string) {
    if (this.disposed || !data) return;
    this.parsed(this.engine.call('write', data));
    this.opts.onWriteParsed?.();
  }
  resize(cols: number, rows: number) {
    if (this.disposed || (cols === this.cols && rows === this.rows)) return;
    const result = this.engine.call<Parsed>('resize', { cols, rows });
    this.cols = cols;
    this.rows = rows;
    this.parsed(result);
    this.opts.onResize?.(cols, rows);
  }
  checkpoint(): TerminalCheckpoint {
    return this.engine.call('checkpoint');
  }
  restore(snapshot: TerminalCheckpoint) {
    if (this.disposed) return;
    const result = this.engine.call<Parsed>('restore', snapshot);
    this.epoch++;
    this.cols = snapshot.cols;
    this.rows = snapshot.rows;
    this.parsed(result);
    this.opts.onWriteParsed?.();
  }
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.epoch++;
    this.reply = undefined;
    this.engine.call('dispose');
  }
  graphics(): KittyGraphicsCheckpoint {
    const raw = this.engine.call<string | null>('graphics');
    return raw ? JSON.parse(raw) : { placements: [] };
  }
}
// Read-only inspection for protocol tests. All live state is held by Rust.
export function getTerminalKitty(term: ServerTerminal) {
  const snapshot = term.graphics();
  const graphics = new KittyGraphicsStore();
  graphics.restore(snapshot.store);
  return { graphics, directPlacements: snapshot.placements.map(({ row, ...placement }) => ({ ...placement, marker: { line: term.usingAltScreen ? -1 : row } })) };
}
export const setTerminalResponder = (term: ServerTerminal, reply: ((data: string) => void) | undefined): void => term.setResponder(reply);
