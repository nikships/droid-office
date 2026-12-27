import type { ServerTerminal } from '../screen.js';

/** One written cell. `x` is its column: wide characters take two. */
export type StyledCell = { ch: string; x: number; width: number; fg: number; bg: boolean; bold: boolean; italic: boolean; strike: boolean };
/** A terminal row without its unstyled trailing space. */
export type StyledRow = readonly StyledCell[];
/** `first`: how many rows the terminal has forgotten above these, so `first + index` names a row for good. */
export type TerminalDocument = { rows: readonly StyledRow[]; first: number };

const BOLD = 0x01;
const ITALIC = 0x04;
const STRIKE = 0x80;
const TAIL_ROWS = 8;
const MAX_FORGOTTEN = 1000;
const HIDDEN = /^---- (\d+) more lines? hidden ----$/;

/**
 * Droid prints its whole conversation into the terminal and only rewrites the rows still on screen, so the rows that
 * scrolled away and the screen together are one growing document. Scrolled rows never change and are read once.
 *
 * While a long message streams, Droid folds the middle of it into one "N more lines hidden" row. Those rows were on
 * screen a moment before, so they are put back from memory.
 */
export class TerminalRows {
  private term?: ServerTerminal;
  private cols = 0;
  private above: StyledRow[] = [];
  private first = 0;
  private last?: TerminalDocument;
  /** Bumped when rows read earlier no longer stand where they did: a resize, a cleared screen. */
  generation = 0;

  /** Every row down to the last of the first `screenRows` on screen, or nothing when some can't be known right now. */
  read(term: ServerTerminal, screenRows: number): TerminalDocument | undefined {
    const { core } = term;
    const cols = core.getCols();
    const count = core.getScrollbackCount();
    const scrolled = (index: number) => readRow(core.getScrollbackLineLen(count - 1 - index), (x) => core.getScrollbackCell(count - 1 - index, x));
    const forgotten = this.term === term && this.cols === cols && count >= this.above.length ? this.forgotten(scrolled) : undefined;
    if (forgotten === undefined) {
      if (this.term) this.generation++;
      void ((this.term = term), (this.cols = cols), (this.above = []), (this.first = 0), (this.last = undefined));
    } else if (forgotten) void (this.above.splice(0, forgotten), (this.first += forgotten));
    for (let i = this.above.length; i < count; i++) this.above.push(scrolled(i));
    const screen = Array.from({ length: Math.min(screenRows, core.getRows()) }, (_, y) => readRow(cols, (x) => core.getCell(y, x)));
    const document = this.unfold([...this.above, ...screen]);
    if (document) this.last = document;
    return document;
  }
  /** How many of the oldest rows a full scrollback has dropped, or nothing when the rest changed too. */
  private forgotten(scrolled: (index: number) => StyledRow): number | undefined {
    const tail = this.above.slice(-TAIL_ROWS).map(rowText);
    const at = this.above.length - tail.length;
    for (let gone = 0; gone <= Math.min(at, MAX_FORGOTTEN); gone++) if (tail.every((text, i) => rowText(scrolled(at + i - gone)) === text)) return gone;
    return undefined;
  }
  private unfold(rows: StyledRow[]): TerminalDocument | undefined {
    const { first, last } = this;
    let at = -1;
    let hidden = 0;
    for (let i = rows.length - 1; i >= this.above.length && at < 0; i--) {
      const fold = rows[i][0]?.ch === '-' ? HIDDEN.exec(rowText(rows[i])) : null;
      if (fold) void ((at = i), (hidden = Number(fold[1])));
    }
    if (at < 0) return { rows, first };
    if (!last) return undefined;
    const known = last.rows.slice(first - last.first);
    // The newest rows may have been read half-written.
    const settled = known.length - 2;
    if (at + hidden > settled) return undefined;
    for (let i = at + hidden, j = at + 1; i < settled && j < rows.length; i++, j++) if (rowText(known[i]) !== rowText(rows[j])) return undefined;
    return { rows: [...rows.slice(0, at), ...known.slice(at, at + hidden), ...rows.slice(at + 1)], first };
  }
}

function readRow(length: number, cell: (x: number) => ReturnType<ServerTerminal['core']['getCell']>): StyledRow {
  const row: StyledCell[] = [];
  let used = 0;
  for (let x = 0; x < length; x++) {
    const at = cell(x);
    if (at.width === 0 || at.spacerHead) continue;
    const ch = at.chars || (at.char ? String.fromCodePoint(at.char) : ' ');
    const fg = at.fgRgb ?? (at.fg < 256 ? -2 - at.fg : -1);
    const bg = at.bgRgb !== undefined || at.bg < 256;
    row.push({ ch, x, width: at.width ?? 1, fg, bg, bold: (at.flags & BOLD) !== 0, italic: (at.flags & ITALIC) !== 0, strike: (at.flags & STRIKE) !== 0 });
    if (ch !== ' ' || bg || fg !== -1) used = row.length;
  }
  row.length = used;
  return row;
}
export const rowText = (row: StyledRow): string => row.map((cell) => cell.ch).join('');
