import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { UnderlineStyle } from '@wterm/core';
import { isKittyPlaceholderCell, stripKittyPlaceholders } from '../shared/kitty.js';
import { logicalLines, searchKey, snippet, type BufferLike } from '../shared/search.js';
import type { GhosttyScreenView, ServerCellData, ServerTerminal } from './screen.js';

/** Each worker's latest terminal output, kept in .droid-office/scrollback/<worker id>.ansi across restarts. */
export class ScrollbackStore {
  private dir: string;

  constructor(dataDir: string) {
    this.dir = path.join(dataDir, 'scrollback');
  }

  save(workerId: string, data: string) {
    const file = this.file(workerId);
    if (!file) return;
    try {
      mkdirSync(this.dir, { recursive: true, mode: 0o700 });
      if (data) writeFileSync(file, data, { mode: 0o600 });
      else rmSync(file, { force: true });
    } catch {
      // disk issues shouldn't take the office down
    }
  }

  load(workerId: string): string | undefined {
    const file = this.file(workerId);
    try {
      return file && existsSync(file) ? readFileSync(file, 'utf8') : undefined;
    } catch {
      return undefined;
    }
  }

  remove(workerId: string) {
    const file = this.file(workerId);
    try {
      if (file) rmSync(file, { force: true });
    } catch {
      // already gone
    }
  }

  /** Deletes what's kept for workers that are no longer at a desk. */
  prune(keep: Set<string>) {
    try {
      for (const f of readdirSync(this.dir)) {
        if (f.endsWith('.ansi') && !keep.has(f.slice(0, -'.ansi'.length))) rmSync(path.join(this.dir, f), { force: true });
      }
    } catch {
      // no folder yet
    }
  }

  private file(workerId: string): string | undefined {
    return /^[\w-]{1,64}$/.test(workerId) ? path.join(this.dir, `${workerId}.ansi`) : undefined;
  }
}

const WTERM_FLAG_BOLD = 0x01;
const WTERM_FLAG_DIM = 0x02;
const WTERM_FLAG_ITALIC = 0x04;
const WTERM_FLAG_UNDERLINE = 0x08;
const WTERM_FLAG_BLINK = 0x10;
const WTERM_FLAG_REVERSE = 0x20;
const WTERM_FLAG_INVISIBLE = 0x40;
const WTERM_FLAG_STRIKETHROUGH = 0x80;
const WTERM_FLAG_OVERLINE = 0x100;

const UNDERLINE_SGR: Record<Exclude<UnderlineStyle, 'none'>, string> = {
  single: '4',
  double: '4:2',
  curly: '4:3',
  dotted: '4:4',
  dashed: '4:5',
};

interface SgrStyle {
  /** -1 = default, 0..255 = palette index, >= 0x1000000 = 0x1000000 | 0xRRGGBB */
  fg: number;
  bg: number;
  flags: number;
  underline: UnderlineStyle;
}

const DEFAULT_STYLE: SgrStyle = { fg: -1, bg: -1, flags: 0, underline: 'none' };
const RGB_BIT = 0x1000000;

function cellChars(cell: ServerCellData): string {
  if (cell.chars) return cell.chars;
  return cell.char ? String.fromCodePoint(cell.char) : ' ';
}

function encodeColor(index: number, rgb?: number): number {
  if (index >= 0 && index < 256) return index;
  if (rgb !== undefined) return RGB_BIT | (rgb & 0xffffff);
  return -1;
}

function cellStyle(cell: ServerCellData): SgrStyle {
  const underline: UnderlineStyle = cell.underlineStyle && cell.underlineStyle !== 'none' ? cell.underlineStyle : cell.flags & WTERM_FLAG_UNDERLINE ? 'single' : 'none';
  let flags = cell.flags & (WTERM_FLAG_BOLD | WTERM_FLAG_DIM | WTERM_FLAG_ITALIC | WTERM_FLAG_BLINK | WTERM_FLAG_REVERSE | WTERM_FLAG_INVISIBLE | WTERM_FLAG_STRIKETHROUGH | WTERM_FLAG_OVERLINE);
  if (cell.overline) flags |= WTERM_FLAG_OVERLINE;
  return {
    fg: encodeColor(cell.fg, cell.fgRgb),
    bg: encodeColor(cell.bg, cell.bgRgb),
    flags,
    underline,
  };
}

function sameStyle(a: SgrStyle, b: SgrStyle): boolean {
  return a.fg === b.fg && a.bg === b.bg && a.flags === b.flags && a.underline === b.underline;
}

function isDefaultBlank(ch: string, style: SgrStyle): boolean {
  return ch === ' ' && style.fg === -1 && style.bg === -1 && style.flags === 0 && style.underline === 'none';
}

function pushColorParams(params: string[], color: number, isBg: boolean): void {
  if (color === -1) {
    params.push(isBg ? '49' : '39');
    return;
  }
  if (color & RGB_BIT) {
    const rgb = color & 0xffffff;
    params.push(`${isBg ? 48 : 38};2;${(rgb >> 16) & 0xff};${(rgb >> 8) & 0xff};${rgb & 0xff}`);
    return;
  }
  if (color < 8) params.push(String((isBg ? 40 : 30) + color));
  else if (color < 16) params.push(String((isBg ? 100 : 90) + (color - 8)));
  else params.push(`${isBg ? 48 : 38};5;${color}`);
}

function pushFlagParams(params: string[], flags: number, underline: UnderlineStyle): void {
  if (flags & WTERM_FLAG_BOLD) params.push('1');
  if (flags & WTERM_FLAG_DIM) params.push('2');
  if (flags & WTERM_FLAG_ITALIC) params.push('3');
  if (underline !== 'none') params.push(UNDERLINE_SGR[underline]);
  if (flags & WTERM_FLAG_BLINK) params.push('5');
  if (flags & WTERM_FLAG_REVERSE) params.push('7');
  if (flags & WTERM_FLAG_INVISIBLE) params.push('8');
  if (flags & WTERM_FLAG_STRIKETHROUGH) params.push('9');
  if (flags & WTERM_FLAG_OVERLINE) params.push('53');
}

function sgrTransition(prev: SgrStyle, next: SgrStyle): string {
  if (sameStyle(prev, next)) return '';
  if (next.fg === -1 && next.bg === -1 && next.flags === 0 && next.underline === 'none') return '\x1b[0m';
  const clearedFlags = (prev.flags & ~next.flags) !== 0 || (prev.underline !== 'none' && next.underline === 'none');
  const params: string[] = [];
  if (clearedFlags) {
    params.push('0');
    pushFlagParams(params, next.flags, next.underline);
    if (next.fg !== -1) pushColorParams(params, next.fg, false);
    if (next.bg !== -1) pushColorParams(params, next.bg, true);
  } else {
    const addedFlags = next.flags & ~prev.flags;
    const nextUnderline = next.underline !== prev.underline ? next.underline : 'none';
    pushFlagParams(params, addedFlags, nextUnderline);
    if (next.fg !== prev.fg) pushColorParams(params, next.fg, false);
    if (next.bg !== prev.bg) pushColorParams(params, next.bg, true);
  }
  return params.length ? `\x1b[${params.join(';')}m` : '';
}

function rowMeta(view: GhosttyScreenView, row: number, history: number) {
  return row < history ? view.getScrollbackRowMetadata?.(history - 1 - row) : view.getRowMetadata?.(row - history);
}

function rowCells(view: GhosttyScreenView, row: number, history: number): { len: number; get(col: number): ServerCellData } {
  if (row < history) {
    const offset = history - 1 - row;
    return { len: view.getScrollbackLineLen(offset), get: (col) => view.getScrollbackCell(offset, col) };
  }
  const liveRow = row - history;
  return { len: view.getCols(), get: (col) => view.getCell(liveRow, col) };
}

function rowText(view: GhosttyScreenView, row: number, history: number, trimRight: boolean): string {
  const { len, get } = rowCells(view, row, history);
  let text = '';
  for (let col = 0; col < len; col++) {
    const c = get(col);
    if (c.width === 0 || c.spacerHead) continue;
    text += cellChars(c);
  }
  return trimRight ? text.trimEnd() : text;
}

/** Adapts one Ghostty screen (history + live viewport, oldest first) to `BufferLike` for shared search/line helpers. */
export function screenBuffer(view: GhosttyScreenView): BufferLike {
  const history = view.getScrollbackCount();
  const length = history + view.getRows();
  return {
    length,
    getLine(y: number) {
      if (y < 0 || y >= length) return undefined;
      return {
        isWrapped: !!rowMeta(view, y, history)?.continuesPrevious,
        translateToString: (trimRight = false) => rowText(view, y, history, trimRight),
      };
    },
  };
}

/**
 * A terminal's last `maxLines` lines as escape codes that redraw them, colors and all, ending with
 * the cursor just after the last one. A full-screen program's screen (the alternate buffer) is
 * added as plain text, since it is not part of the scrollback.
 */
export function terminalTail(term: ServerTerminal, maxLines: number): string {
  const normal = term.screenView('normal');
  const history = normal.getScrollbackCount();
  const total = history + normal.getRows();
  let last = total - 1;
  while (last >= 0 && !rowText(normal, last, history, true)) last--;
  let out = '';
  if (last >= 0) {
    let start = Math.max(0, last - maxLines + 1);
    // Don't start halfway through a line the terminal wrapped.
    while (start > 0 && rowMeta(normal, start, history)?.continuesPrevious) start--;
    let cur: SgrStyle = DEFAULT_STYLE;
    const chunks: string[] = [];
    for (let y = start; y <= last; y++) {
      const wrapsNext = y < last && rowMeta(normal, y + 1, history)?.continuesPrevious === true;
      const { len, get } = rowCells(normal, y, history);
      const entries: { ch: string; style: SgrStyle }[] = [];
      for (let col = 0; col < len; col++) {
        const c = get(col);
        if (c.width === 0 || c.spacerHead) continue;
        const raw = cellChars(c);
        if (isKittyPlaceholderCell(raw)) {
          entries.push({ ch: ' ', style: DEFAULT_STYLE });
        } else {
          entries.push({ ch: raw, style: cellStyle(c) });
        }
      }
      if (!wrapsNext) {
        while (entries.length && isDefaultBlank(entries[entries.length - 1].ch, entries[entries.length - 1].style)) {
          entries.pop();
        }
      }
      for (const entry of entries) {
        const sgr = sgrTransition(cur, entry.style);
        if (sgr) {
          chunks.push(sgr);
          cur = entry.style;
        }
        chunks.push(entry.ch);
      }
      if (y < last && !wrapsNext) {
        if (!sameStyle(cur, DEFAULT_STYLE)) {
          chunks.push('\x1b[0m');
          cur = DEFAULT_STYLE;
        }
        chunks.push('\r\n');
      }
    }
    out = `${chunks.join('')}\x1b[0m`;
  }
  if (term.usingAltScreen) {
    const screen = logicalLines(screenBuffer(term.screenView('alternate'))).map((l) => l.text.trimEnd());
    while (screen.length && !screen[screen.length - 1]) screen.pop();
    if (screen.length) out += `${out ? '\r\n' : ''}${screen.join('\r\n')}`;
  }
  return out;
}

const TAIL_LINE_MAX = 4000;

/**
 * A terminal's last `lines` lines as printed (wrapped rows joined) in plain text, its scrollback
 * included. Read from the end; a line longer than TAIL_LINE_MAX keeps only its end.
 */
export function plainTail(term: ServerTerminal, lines: number): string {
  const buf = screenBuffer(term.screenView('active'));
  const want = Math.max(1, lines);
  const out: string[] = [];
  let run: string[] = [];
  const flush = () => {
    const text = run.reverse().join('').trimEnd();
    run = [];
    // The rows under the cursor are blank until something is written there: they aren't the end.
    if (out.length || text) out.push(text.length > TAIL_LINE_MAX ? `…${text.slice(-TAIL_LINE_MAX)}` : text);
  };
  for (let y = buf.length - 1; y >= 0 && out.length < want; y--) {
    const line = buf.getLine(y);
    if (!line) continue;
    // A row that wraps onto the next keeps its trailing spaces; they are part of the line.
    run.push(stripKittyPlaceholders(line.translateToString(buf.getLine(y + 1)?.isWrapped !== true)));
    if (!line.isWrapped) flush();
  }
  // The oldest line can begin above the scrollback that is kept: what remains of it still counts.
  if (run.length && out.length < want) flush();
  return out.reverse().join('\n');
}

/**
 * The lines of a worker's terminal holding `needle` (a searchKey), newest first, one per distinct
 * line: a full-screen program's screen first, then the scrollback.
 */
export function searchTerminal(term: ServerTerminal, needle: string, limit: number): { hits: { text: string; row: number; rows: number }[]; more: boolean } {
  const buffers = term.usingAltScreen ? [screenBuffer(term.screenView('alternate')), screenBuffer(term.screenView('normal'))] : [screenBuffer(term.screenView('normal'))];
  const seen = new Set<string>();
  const hits: { text: string; row: number; rows: number }[] = [];
  for (const buf of buffers) {
    const lines = logicalLines(buf);
    for (let i = lines.length - 1; i >= 0; i--) {
      const key = searchKey(lines[i].text);
      // A TUI redraws the same line over and over (a status bar, a prompt box): show it once.
      if (!key.includes(needle) || seen.has(key)) continue;
      if (hits.length === limit) return { hits, more: true };
      seen.add(key);
      hits.push({ text: snippet(lines[i].text, needle), row: lines[i].row, rows: buf.length });
    }
  }
  return { hits, more: false };
}
