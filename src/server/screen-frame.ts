import { isKittyPlaceholderCell } from '../shared/kitty.js';
import { BLANK_CELL } from '../shared/office-ghostty/index.js';
import { DECORATIONS, FLAG_BOLD, FLAG_DIM, FLAG_INVERSE, FLAG_INVISIBLE, FLAG_ITALIC, FLAG_OVERLINE, FLAG_STRIKE, FLAG_UNDERLINE, paintsBlankCell, RGB_FLAG, type Run } from '../shared/protocol.js';
import type { ServerCellData, ServerTerminal } from './screen.js';
const WTERM_FLAG_BOLD = 0x01;
const WTERM_FLAG_DIM = 0x02;
const WTERM_FLAG_ITALIC = 0x04;
const WTERM_FLAG_UNDERLINE = 0x08;
const WTERM_FLAG_REVERSE = 0x20;
const WTERM_FLAG_INVISIBLE = 0x40;
const WTERM_FLAG_STRIKETHROUGH = 0x80;
const WTERM_FLAG_OVERLINE = 0x100;
export type ScreenFrame = { cols: number; rows: number; lines: Record<number, Run[]>; full: boolean; cursor: [number, number] };
type RawCell = { x: number; width: number; ch: string; fg: number; bg: number; flags: number; phBg?: number };
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const contextualScript = /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}\p{Script=Mandaic}\p{Script=Adlam}\p{Script=Mongolian}]/u;
function cellFlags(cell: ServerCellData): number {
  const f = cell.flags;
  const hasUnderline = (f & WTERM_FLAG_UNDERLINE) !== 0 || (cell.underlineStyle !== undefined && cell.underlineStyle !== 'none');
  const hasOverline = (f & WTERM_FLAG_OVERLINE) !== 0 || cell.overline === true;
  if (f === 0 && !hasUnderline && !hasOverline) return 0;
  if (f & WTERM_FLAG_INVISIBLE) return FLAG_INVISIBLE | (f & WTERM_FLAG_REVERSE ? FLAG_INVERSE : 0);
  return (
    (f & WTERM_FLAG_BOLD ? FLAG_BOLD : 0) |
    (f & WTERM_FLAG_REVERSE ? FLAG_INVERSE : 0) |
    (f & WTERM_FLAG_DIM ? FLAG_DIM : 0) |
    (f & WTERM_FLAG_ITALIC ? FLAG_ITALIC : 0) |
    (f & WTERM_FLAG_STRIKETHROUGH ? FLAG_STRIKE : 0) |
    (hasUnderline ? FLAG_UNDERLINE : 0) |
    (hasOverline ? FLAG_OVERLINE : 0)
  );
}
const cellColor = (index: number, rgb?: number): number => (index >= 0 && index < 256 ? index : rgb !== undefined ? RGB_FLAG | (rgb & 0xffffff) : -1);
const cellChars = (cell: ServerCellData): string => (cell.chars ? cell.chars : cell.char ? String.fromCodePoint(cell.char) : ' ');
class RowRuns {
  readonly runs: Run[] = [];
  private text = '';
  private fg = -1;
  private bg = -1;
  private flags = 0;
  private widths?: number[];
  add(raw: string, width: number, fg: number, bg: number, flags: number) {
    if (flags & FLAG_INVISIBLE) raw = ' '.repeat(width);
    const complex = !(flags & FLAG_INVISIBLE) && (width !== 1 || raw.length !== 1 || raw.charCodeAt(0) > 127);
    if (this.text && (fg !== this.fg || bg !== this.bg || flags !== this.flags || complex !== !!this.widths)) this.flush();
    void ((this.fg = fg), (this.bg = bg), (this.flags = flags));
    if (complex) {
      const widths = (this.widths ??= []);
      widths[this.text.length] = width;
    }
    this.text += raw;
  }
  private flush() {
    if (!this.text) return;
    if (!this.widths) this.runs.push([this.text, this.fg, this.bg, this.flags]);
    else {
      let batch: Run | undefined;
      let word: Run | undefined;
      for (const { segment, index } of graphemes.segment(this.text)) {
        let cols = 0;
        for (let i = index; i < index + segment.length; i++) cols += this.widths[i] ?? 0;
        if (contextualScript.test(segment)) {
          if (word) void ((word[0] += segment), (word[4] = word[4]! + cols));
          else void ((word = [segment, this.fg, this.bg, this.flags, cols]), this.runs.push(word));
          batch = undefined;
          continue;
        }
        word = undefined;
        const simple = this.widths[index] === cols && cols > 0 && /^\S$/u.test(segment);
        if (simple && batch && (batch[5] ?? batch[4]) === cols) void ((batch[0] += segment), (batch[4] = batch[4]! + cols), (batch[5] = cols));
        else {
          const run: Run = [segment, this.fg, this.bg, this.flags, cols];
          void (this.runs.push(run), (batch = simple ? run : undefined));
        }
      }
      this.widths = undefined;
    }
    this.text = '';
  }
  finish() {
    return this.flush(), trimRuns(this.runs), this.runs;
  }
}
function trimRuns(runs: Run[]) {
  while (runs.length) {
    const r = runs[runs.length - 1];
    if (r[2] !== -1 || r[3] & (FLAG_INVERSE | DECORATIONS)) break;
    const trimmed = r[0].trimEnd();
    if (trimmed) {
      if (r[4] === undefined) r[0] = trimmed;
      break;
    }
    runs.pop();
  }
}
function extractKittyRow(cols: number, getCell: (col: number) => ServerCellData): Run[] {
  const row = new RowRuns();
  const cells: RawCell[] = [];
  let imgStart = Infinity;
  for (let x = 0; x < cols; x++) {
    const cell = getCell(x);
    const width = cell.width ?? 1;
    if (width === 0 || cell.spacerHead) continue;
    const raw = cellChars(cell);
    let ch = raw;
    let fg = cellColor(cell.fg, cell.fgRgb);
    let bg = cellColor(cell.bg, cell.bgRgb);
    let flags = cellFlags(cell);
    let phBg: number | undefined;
    if (isKittyPlaceholderCell(raw)) {
      if (bg !== -1 && !(flags & FLAG_INVERSE)) phBg = bg;
      void ((ch = ' '), (fg = -1), (bg = -1), (flags = 0), (imgStart = Math.min(imgStart, x)));
    }
    cells.push({ x, width, ch, fg, bg, flags, phBg });
  }
  let lastVisibleCol = 0;
  const hasInk = (c: RawCell) => !(c.flags & FLAG_INVISIBLE) && !!c.ch.trim();
  for (const c of cells) if (hasInk(c)) lastVisibleCol = c.x + c.width;
  const blankFrom = Math.max(imgStart, lastVisibleCol);
  for (let i = 0; i < cells.length; i++) {
    const phBg = cells[i].phBg;
    if (phBg === undefined) continue;
    for (let j = i - 1; j >= 0; j--) {
      const left = cells[j];
      if (hasInk(left) || paintsBlankCell(left.bg, left.flags) || left.bg !== phBg) break;
      left.bg = -1;
    }
  }
  for (const c of cells) if (c.x >= blankFrom && !paintsBlankCell(c.bg, c.flags)) c.bg = -1;
  for (const { ch, width, fg, bg, flags } of cells) row.add(ch, width, fg, bg, flags);
  return row.finish();
}
function extractRow(cols: number, getCell: (col: number) => ServerCellData): Run[] {
  // Ghostty shares this cell only for unstyled empty space. Keep painted blanks intact.
  while (cols > 0 && getCell(cols - 1) === BLANK_CELL) cols--;
  if (cols <= 0) return [];
  const row = new RowRuns();
  for (let x = 0; x < cols; x++) {
    const cell = getCell(x);
    const width = cell.width ?? 1;
    if (width === 0 || cell.spacerHead) continue;
    const raw = cellChars(cell);
    if (isKittyPlaceholderCell(raw)) return extractKittyRow(cols, getCell);
    row.add(raw, width, cellColor(cell.fg, cell.fgRgb), cellColor(cell.bg, cell.bgRgb), cellFlags(cell));
  }
  return row.finish();
}
type PreviewRow = { id: number | null | undefined; key: string };
const previewRows = new WeakMap<ServerTerminal, PreviewRow[]>();
export function snapshotScreen(term: ServerTerminal, last: string[]): ScreenFrame | null {
  const core = term.core;
  const cols = core.getCols();
  const rows = core.getRows();
  const full = last.length !== rows + 1 || last[rows] !== String(cols);
  const lines: Record<number, Run[]> = {};
  let changed = false;
  const cached = previewRows.get(term) ?? [];
  for (let y = 0; y < rows; y++) {
    // A clean row may have moved, or another reader may have taken a full snapshot.
    const id = core.getRowId?.(y);
    const prev = cached[y];
    if (!full && id != null && prev?.id === id && last[y] === prev.key && !core.isDirtyRow(y)) continue;
    const runs = extractRow(cols, (col) => core.getCell(y, col));
    const key = JSON.stringify(runs);
    if (full || last[y] !== key) void ((lines[y] = runs), (last[y] = key), (changed = true));
    cached[y] = { id, key: last[y] };
  }
  cached.length = rows;
  previewRows.set(term, cached);
  // Let Ghostty reuse decoded rows on the next write, even if this frame sends no delta.
  core.clearDirty();
  void ((last[rows] = String(cols)), (last.length = rows + 1));
  if (!changed) return null;
  const cursor = core.getCursor();
  return { cols, rows, lines, full, cursor: [cursor.col, cursor.row] };
}
