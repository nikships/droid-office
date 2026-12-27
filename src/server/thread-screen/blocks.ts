import { CONTENT_COLUMN, inkAt, type Quoted, rowsToMarkdown } from './markdown.js';
import { rowText, type StyledCell, type StyledRow } from './rows.js';

export type ScreenBlock = { kind: 'thinking' | 'text'; text: string; open: boolean; row: number };
const MESSAGE = '⛬';
const isMessage = (row: StyledRow): boolean => row[0]?.ch === MESSAGE && row[0].x === 0;
/** What the owner typed: an accent bar in the first column, on its own background all the way across. */
export const isPrompt = (row: StyledRow): boolean => row.length > 1 && row[0].ch === ' ' && row[0].bg && row[1].bg;
const firstInk = (row: StyledRow): StyledCell | undefined => row[inkAt(row)];
const isThought = (row: StyledRow): boolean => {
  const ink = firstInk(row);
  return ink?.x === CONTENT_COLUMN && ink.italic && rowText(row).trim() === 'Thinking:';
};
/** A resized terminal wraps its rows into the margin, where Droid writes no words, until Droid draws them again. */
const isTorn = (row: StyledRow): boolean => {
  const ink = firstInk(row);
  return !!ink && ink.x < CONTENT_COLUMN && !isPrompt(row) && /[\p{L}\p{N}\p{P}]/u.test(ink.ch);
};
const LAYOUT_INK = /[│─:-]/;
type Reading = { rows: readonly StyledRow[]; cols: number; quoted?: Quoted; text: string };
/** What finished blocks read as, by their first row. A row that scrolled away stays the same object, so those are read once. */
const readings = new WeakMap<StyledRow, Reading>();
function finishedText(rows: readonly StyledRow[], cols: number, quoted: Quoted | undefined, read: () => string): string {
  const known = readings.get(rows[0]);
  if (known?.cols === cols && known.quoted === quoted && known.rows.length === rows.length && rows.every((row, i) => row === known.rows[i])) return known.text;
  const text = read();
  readings.set(rows[0], { rows, cols, quoted, text });
  return text;
}

/** The thoughts and replies among a conversation's rows, in order. `open`: it is the newest and still being written. */
export function screenBlocks(rows: readonly StyledRow[], cols: number, start: number, writing: (kind: ScreenBlock['kind']) => boolean, quoted?: Quoted): ScreenBlock[] {
  const blocks: ScreenBlock[] = [];
  let ink: number | undefined;
  for (let i = start; i < rows.length; i++) {
    const thought = isThought(rows[i]);
    if (!thought && !isMessage(rows[i])) continue;
    const from = i;
    const fg = thought ? firstInk(rows[i])!.fg : (messageInk(rows[i]) ?? ink);
    if (!thought) ink = fg;
    let end = i + 1;
    let next = end;
    for (; next < rows.length; next++) {
      const at = firstInk(rows[next]);
      if (!at) continue;
      if (thought ? !(at.italic && at.fg === fg && at.x >= CONTENT_COLUMN) || isThought(rows[next]) : !carriesOn(rows[next], at, fg)) break;
      end = next + 1;
    }
    const kind = thought ? 'thinking' : 'text';
    const open = (next >= rows.length || isTorn(rows[next])) && writing(kind);
    const block = rows.slice(from, end);
    const read = () => rowsToMarkdown(thought ? block.slice(1) : [block[0].filter((cell) => cell.x > 0), ...block.slice(1)], cols, { open, thought, ...(quoted ? { quoted } : {}) });
    const text = open ? read() : finishedText(block, cols, quoted, read);
    if (text) blocks.push({ kind, text, open, row: from });
    i = end - 1;
  }
  return blocks;
}
const messageInk = (row: StyledRow): number | undefined => {
  const cell = row.find((c) => c.x >= CONTENT_COLUMN && c.ch !== ' ');
  return cell && cell.ch !== '│' ? cell.fg : undefined;
};
function carriesOn(row: StyledRow, at: StyledCell, fg: number | undefined): boolean {
  if (isMessage(row) || isPrompt(row) || at.x < CONTENT_COLUMN || at.x === CONTENT_COLUMN + 1 || isThought(row)) return false;
  // Tools, hooks and errors start in the same column in their own colours.
  return at.x !== CONTENT_COLUMN || LAYOUT_INK.test(at.ch) || (fg === undefined ? !at.bold : at.fg === fg);
}
