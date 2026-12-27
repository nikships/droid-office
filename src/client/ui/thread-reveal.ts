/** Text that is still being written: how much of it shows now, and how to show an unfinished end. */
export const CATCH_UP_MS = 250;
export const DRAIN_MS = 100;
const LONGEST_WORD = 32;
const WORD_CHARACTER = /[\p{L}\p{N}]/u;
/** Where `text` has said as much as `shown` does. The saved Markdown can pad a table or mark emphasis another way. */
function samePlace(shown: string, text: string): number {
  if (text.startsWith(shown)) return shown.length;
  let left = 0;
  for (const char of shown) if (WORD_CHARACTER.test(char)) left++;
  let at = 0;
  for (const char of text) {
    if (!left) break;
    at += char.length;
    if (WORD_CHARACTER.test(char)) left--;
  }
  return at;
}
export class TextReveal {
  private target = '';
  private shown = 0;
  private rate = 0;
  private complete = false;
  /** The backlog is spread over a fixed time, so words arrive evenly between two updates. */
  set(text: string, options: { complete?: boolean; within?: number } = {}): void {
    const shown = Math.floor(this.shown);
    if (!text.startsWith(this.target.slice(0, shown))) this.shown = samePlace(this.target.slice(0, shown), text);
    void ((this.target = text), (this.complete = !!options.complete));
    this.rate = (text.length - this.shown) / (options.within ?? CATCH_UP_MS);
  }
  /** No more text will come. */
  get finished(): boolean {
    return this.complete;
  }
  /** All there is of the text so far. */
  get whole(): string {
    return this.target;
  }
  skip(): void {
    this.shown = this.target.length;
  }
  advance(ms: number): void {
    this.shown = Math.min(this.target.length, this.shown + this.rate * ms);
  }
  get settled(): boolean {
    return this.shown >= this.target.length;
  }
  get text(): string {
    const { target } = this;
    const at = Math.floor(this.shown);
    if (at >= target.length && this.complete) return target;
    for (let i = at; i > Math.max(0, at - LONGEST_WORD); i--) if (/\s/.test(target[i] ?? '') || /\s/.test(target[i - 1])) return target.slice(0, i);
    return at < LONGEST_WORD ? '' : target.slice(0, at);
  }
}
const MARKER_ONLY = /^\s*(?:[-*+]|\d+[.)]?|#{1,6}|>|=+|-{2,}|`{1,2}|~{1,2})\s*$/;
const DELIMITER_ROW = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
const cells = (row: string) =>
  row
    .trim()
    .replace(/^\|/, '')
    .replace(/(?<!\\)\|$/, '')
    .split(/(?<!\\)\|/).length;
function openFence(lines: readonly string[]): boolean {
  let fence = '';
  for (const line of lines) {
    const mark = /^\s{0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (!mark) continue;
    if (!fence) fence = mark[1];
    else if (mark[1][0] === fence[0] && mark[1].length >= fence.length && !mark[2].trim()) fence = '';
  }
  return !!fence;
}
/** Closes emphasis and code left open at the end, and holds back a link that isn't whole. */
function closeInline(text: string): string {
  const open: string[] = [];
  let link = -1;
  let code = -1;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\\') {
      i++;
      continue;
    }
    if (open.at(-1) === '`') {
      if (text[i] === '`') open.pop();
      continue;
    }
    if (text[i] === '`') {
      void (open.push('`'), (code = i));
      continue;
    }
    if (text[i] === '[') link = i;
    else if (text[i] === ']' && text[i + 1] !== '(' && i + 1 < text.length) link = -1;
    else if (text[i] === ')') link = -1;
    const mark = /^(?:\*\*|~~|\*|__)/.exec(text.slice(i, i + 2))?.[0];
    if (!mark) continue;
    const closes = open.at(-1) === mark && !/\s/.test(text[i - 1] ?? ' ');
    if (closes) open.pop();
    else if (/\S/.test(text[i + mark.length] ?? '')) open.push(mark);
    else if (i + mark.length >= text.length) return closeInline(text.slice(0, i));
    i += mark.length - 1;
  }
  if (link >= 0) return closeInline(text.slice(0, link));
  if (open.at(-1) === '`' && !text.slice(code + 1).trim()) return closeInline(text.slice(0, code));
  const body = text.trimEnd();
  return open.length ? `${body}${open.reverse().join('')}` : text;
}
/** Markdown cut off anywhere, made to render as what it is becoming instead of as loose punctuation. */
export function openTail(src: string): string {
  const lines = src.split('\n');
  const last = lines.at(-1) ?? '';
  if (openFence(lines.slice(0, -1))) return /^\s*[`~]+\s*$/.test(last) ? lines.slice(0, -1).join('\n') : src;
  if (/^\s{0,3}(?:`{3,}|~{3,})/.test(last) || MARKER_ONLY.test(last)) return openTail(lines.slice(0, -1).join('\n'));
  if (/^\s*\|/.test(last) || (!last && /^\s*\|/.test(lines.at(-2) ?? ''))) {
    let start = lines.length - (last ? 1 : 2);
    while (start > 0 && /^\s*\|/.test(lines[start - 1])) start--;
    const rows = lines.slice(start).filter(Boolean);
    if (rows.length > 2 && last && !(/(?<!\\)\|\s*$/.test(last) && cells(last) === cells(rows[0]))) rows.pop();
    const table = rows.length >= 2 && DELIMITER_ROW.test(rows[1]) && cells(rows[1]) === cells(rows[0]);
    return [...lines.slice(0, start), ...(table ? rows : [])].join('\n');
  }
  let start = lines.length - 1;
  while (start > 0 && lines[start - 1].trim() && !/^\s*(?:[-*+]|\d+[.)]|#{1,6}|>)\s/.test(lines[start])) start--;
  return [...lines.slice(0, start), closeInline(lines.slice(start).join('\n'))].join('\n');
}
/** Rows after which a table that is still being written shows, with the column widths they ask for. */
const ENOUGH_ROWS = 4;
/**
 * The table at the end of `src` with the rows that `whole` already has for it, and how many of those are still to come.
 * Until enough of it is known to size its columns, it is left out.
 */
export function tableAhead(src: string, whole: string, finished = false): { src: string; ahead: number } {
  const lines = src.split('\n');
  while (lines.length && !lines.at(-1)?.trim()) lines.pop();
  let start = lines.length;
  while (start > 0 && /^\s*\|/.test(lines[start - 1])) start--;
  const rows = lines.length - start;
  if (rows < 2) return { src, ahead: 0 };
  const all = openTail(whole).split('\n').slice(start);
  const end = all.findIndex((line) => !/^\s*\|/.test(line));
  const table = end < 0 ? all : all.slice(0, end);
  const ended = finished || all.slice(table.length).some((line) => line.trim());
  if (!ended && table.length - 2 < ENOUGH_ROWS) return { src: lines.slice(0, start).join('\n'), ahead: 0 };
  return table.length <= rows ? { src, ahead: 0 } : { src: [...lines.slice(0, start), ...table].join('\n'), ahead: table.length - rows };
}
/** The last sentences of a growing thought, up to its last whole word and without their Markdown. */
function sentencesOf(text: string): string[] {
  const whole = /[\s.!?:;,)]$/.test(text) ? text : text.replace(/\S+$/, '');
  return whole
    .split(/\n\s*\n|\n(?=\s*(?:[-*+>]|\d+[.)]|#{1,6})\s)/)
    .slice(-3)
    .flatMap((part) =>
      part
        .replace(/^\s*(?:[-*+>]|\d+[.)]|#{1,6})\s+/, '')
        .replace(/[*_`]+/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .split(/(?<=[.!?:])\s+/),
    )
    .filter(Boolean);
}
/** The sentence a thought has reached. One that still grows counts once there is enough of it to read. */
function newestOf(sentences: readonly string[]): string {
  const newest = sentences.at(-1) ?? '';
  return newest.length < 24 && !/[.!?:]$/.test(newest) ? (sentences.at(-2) ?? '') : newest;
}
/** How long a sentence of a thought stays before a newer one may take its place. */
export const SENTENCE_MS = 1600;
/**
 * One sentence of a thought at a time, each for long enough to read. The one that shows still grows to its end;
 * after its time the newest takes over and those between are left out. `dueMs`: when that is.
 */
export class SentenceReader {
  private thought = '';
  private shown = '';
  private since = 0;
  read(thought: string, text: string, now: number): { sentence: string; dueMs?: number } {
    const sentences = sentencesOf(text);
    const newest = newestOf(sentences);
    if (thought !== this.thought) void ((this.thought = thought), (this.shown = ''));
    const grown = this.shown && sentences.find((sentence) => sentence.startsWith(this.shown));
    if (grown) this.shown = grown;
    const left = this.since + SENTENCE_MS - now;
    if (this.shown === newest) return { sentence: newest };
    if (this.shown && left > 0) return { sentence: this.shown, dueMs: left };
    void ((this.shown = newest), (this.since = now));
    return { sentence: newest };
  }
}
