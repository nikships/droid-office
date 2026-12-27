import { rowText, type StyledCell, type StyledRow } from './rows.js';

/**
 * Turns the rows Droid paints for a message back into the Markdown it was painted from.
 *
 * Droid's layout, measured from its own output: text starts three columns in, each list level sits two columns
 * deeper, a fence or a quote is a `│` rail, a table is columns split by `│` under a dashed row, and rows wrap by word.
 * `open` says the message is still being written: whatever could still turn into something else is left out until it
 * can't, so text that has been read once only ever grows.
 */
export const CONTENT_COLUMN = 3;
const RAIL = '│';
const LEVEL = 2;
type Layout = { cols: number; base: number; right: number; plainItalic: boolean; open: boolean; quoted?: Quoted };
/** Whether the conversation has shown these words as code, a value or a line of output. */
export type Quoted = (words: string) => boolean;
type ListLevel = { x: number; indent: number };
type Marker = { md: string; width: number; indent: number; checked?: boolean };

export function rowsToMarkdown(rows: readonly StyledRow[], cols: number, options: { open: boolean; thought?: boolean; quoted?: Quoted }): string {
  return readDocument(rows, { cols, base: CONTENT_COLUMN, right: cols - (options.thought ? 6 : 3), plainItalic: !!options.thought, open: options.open, ...(options.quoted ? { quoted: options.quoted } : {}) });
}

export const inkAt = (row: StyledRow): number => row.findIndex((cell) => cell.ch !== ' ');
const isBlank = (row: StyledRow): boolean => inkAt(row) < 0;
const lastInk = (cells: readonly StyledCell[]): number => {
  let i = cells.length - 1;
  while (i >= 0 && cells[i].ch === ' ') i--;
  return i;
};
const endOf = (cells: readonly StyledCell[]): number => {
  const last = cells[lastInk(cells)];
  return last ? last.x + last.width : 0;
};
const from = (row: StyledRow, x: number): StyledCell[] => row.filter((cell) => cell.x >= x);
const inked = (cells: readonly StyledCell[]) => cells.filter((cell) => cell.ch !== ' ');

function readDocument(rows: readonly StyledRow[], layout: Layout): string {
  const out: string[] = [];
  let lists: ListLevel[] = [];
  let gap = false;
  let end = rows.length;
  while (end > 0 && isBlank(rows[end - 1])) end--;
  const add = (lines: readonly string[], indent: number) => {
    if (gap && out.length) out.push('');
    gap = false;
    for (const line of lines) out.push(line ? ' '.repeat(indent) + line : line);
  };
  for (let i = 0; i < end; ) {
    const row = rows[i];
    if (isBlank(row)) {
      gap = true;
      i++;
      continue;
    }
    const x = row[inkAt(row)].x;
    const marker = markerAt(row, layout);
    lists = lists.filter((level) => level.x < x);
    const indent = lists.at(-1)?.indent ?? 0;
    let next = i + 1;
    const open = (after: number) => layout.open && after >= end;
    if (row[inkAt(row)].ch === RAIL) {
      while (next < end && row[inkAt(row)].x === rows[next][inkAt(rows[next])]?.x && rows[next][inkAt(rows[next])].ch === RAIL) next++;
      const block = readRail(rows.slice(i, next), x, layout, open(next));
      if (block) add(block, indent);
    } else if (!marker && isRule(row)) add(['---'], indent);
    else {
      const table = marker ? 0 : tableRule(rows, i, end);
      if (table) {
        while (next < end && !isBlank(rows[next])) next++;
        add(readTable(rows.slice(i, next), table - i, layout, open(next)), indent);
      } else {
        while (next < end && !isBlank(rows[next]) && !markerAt(rows[next], layout) && rows[next][inkAt(rows[next])].ch !== RAIL) next++;
        const start = marker ? x + marker.width : x;
        const text = joinRows([from(row, start), ...rows.slice(i + 1, next).map((r) => from(r, 0))], layout.right);
        const inline = readParagraph(text, layout, open(next), !marker);
        if (marker) {
          if (inline) add([marker.md + inline[0], ...inline.slice(1).map((line) => ' '.repeat(marker.indent) + line)], indent);
          lists.push({ x, indent: indent + marker.indent });
        } else if (inline) add(inline, indent);
      }
    }
    i = next;
  }
  return out.join('\n');
}

function markerAt(row: StyledRow, layout: Layout): Marker | undefined {
  const at = inkAt(row);
  if (at < 0) return undefined;
  const x = row[at].x;
  if (x < layout.base + LEVEL || (x - layout.base) % LEVEL) return undefined;
  const text = rowText(row.slice(at));
  if (/^•(?: |$)/.test(text)) return { md: '- ', width: 3, indent: 2 };
  const task = /^\[([ xX])\] /.exec(text);
  if (task) return { md: `- [${task[1] === ' ' ? ' ' : 'x'}] `, width: 4, indent: 2 };
  const number = /^(\d{1,9})\. /.exec(text);
  return number ? { md: `${number[1]}. `, width: number[0].length, indent: number[0].length } : undefined;
}

const isRule = (row: StyledRow): boolean => /^─{3,}$/.test(rowText(row).trim());
const TABLE_RULE = /^:?-+:?(?:│[-:]+)+$/;
/** The index of the dashed row under a table's header, or 0. */
function tableRule(rows: readonly StyledRow[], start: number, end: number): number {
  for (let i = start + 1; i < end && !isBlank(rows[i]); i++) if (TABLE_RULE.test(rowText(rows[i]).trim())) return i;
  return 0;
}

/** Joins wrapped rows. Droid breaks a row only when the next word doesn't fit, so a row with room left ended itself. */
function joinRows(rows: readonly (readonly StyledCell[])[], right: number): StyledCell[][] {
  const lines: StyledCell[][] = [];
  for (const cells of rows) {
    const row = trimmed(cells);
    const line = lines.at(-1);
    if (!line || !row.length) {
      lines.push(row);
      continue;
    }
    const end = endOf(line);
    const word = wordWidth(row, 0, 1);
    if (end + 1 + word <= right) lines.push(row);
    else {
      const broken = end + row[0].width > right && wordWidth(line, line.length - 1, -1) + word > right - CONTENT_COLUMN;
      if (!broken) line.push({ ...row[0], ch: ' ', width: 1, ...(sameStyle(line.at(-1)!, row[0]) ? {} : { bold: false, italic: false, strike: false }) });
      line.push(...row);
    }
  }
  return lines;
}
function trimmed(cells: readonly StyledCell[]): StyledCell[] {
  const first = cells.findIndex((cell) => cell.ch !== ' ');
  return first < 0 ? [] : cells.slice(first, lastInk(cells) + 1);
}
function wordWidth(cells: readonly StyledCell[], start: number, step: 1 | -1): number {
  let width = 0;
  for (let i = start; i >= 0 && i < cells.length && cells[i].ch !== ' '; i += step) width += cells[i].width;
  return width;
}
const sameStyle = (a: StyledCell, b: StyledCell) => a.bold === b.bold && a.italic === b.italic && a.strike === b.strike;

/** Markdown Droid has started to paint as typed because its other half isn't there yet, or a lone block marker. */
const HALF_WRITTEN = /(?:\*\*?|__?|~~?|`+)[^\s*_~`][^*_~`]*$|(?:\*+|_+|~+|`+)$|!?\[[^\]]*$|\]\([^)]*$|\]$/;
const HALF_MARKER = /^(?:[-*+•]|\d{1,9}[.)]?|#{1,6}|>|\||:?-+:?|\[[ xX]?\]?|`{1,3}[\w+-]*|~{1,3}\w*|=+|─+)$/;
function readParagraph(lines: readonly StyledCell[][], layout: Layout, open: boolean, heading: boolean): string[] | undefined {
  const cells = lines.flat();
  const words = inked(cells);
  if (!words.length) return open ? undefined : [''];
  const bold = heading && !layout.plainItalic && words.every((cell) => cell.bold && !cell.italic);
  if (open) {
    const text = rowText(cells);
    // A wholly bold line is a heading or the bold start of a sentence, a `|` starts a table: the next rows tell.
    if (bold || text.startsWith('|') || HALF_MARKER.test(text)) return undefined;
  }
  if (bold && isHeading(rowText(cells))) return [`## ${lines.map((line) => escapeText(rowText(line))).join(' ')}`];
  const out = lines.map((line, i) => {
    return readInline(open && i === lines.length - 1 ? settledPart(line, layout.plainItalic) : line, layout);
  });
  while (open && out.length && !out.at(-1)) out.pop();
  if (!out.length) return undefined;
  out[0] = escapeStart(out[0]);
  return out;
}
/** Without a styled run that may not have ended yet, or Markdown whose other half is missing. */
function settledPart(line: readonly StyledCell[], plainItalic: boolean): readonly StyledCell[] {
  const styled = (cell: StyledCell) => cell.bold || cell.strike || (cell.italic && !plainItalic);
  let end = line.length;
  while (end > 0 && styled(line[end - 1])) end--;
  const shown = line.slice(0, end);
  const half = HALF_WRITTEN.exec(rowText(shown));
  return half ? cutText(shown, half.index) : shown;
}
function cutText(cells: readonly StyledCell[], length: number): StyledCell[] {
  let at = 0;
  const end = cells.findIndex((cell) => (at += cell.ch.length) > length);
  return cells.slice(0, end < 0 ? cells.length : end);
}
const isHeading = (text: string): boolean => !/[:.!?,;…]$/.test(text) && !(isCode(text) && !/\s/.test(text));

type Style = 'code' | 'bold' | 'italic' | 'both' | 'plain';
function readInline(cells: readonly StyledCell[], { plainItalic, quoted }: Layout, plainBold = false): string {
  let out = '';
  for (let i = 0; i < cells.length; ) {
    const cell = cells[i];
    let end = i + 1;
    while (end < cells.length && sameStyle(cells[end], cell)) end++;
    const raw = rowText(cells.slice(i, end));
    const text = raw.trim();
    const bold = cell.bold && !plainBold;
    const italic = cell.italic && !plainItalic;
    const style: Style = bold && italic ? 'both' : bold ? (isCode(text, out + raw.slice(0, raw.length - raw.trimStart().length), quoted) ? 'code' : 'bold') : italic ? 'italic' : 'plain';
    const lead = raw.slice(0, raw.length - raw.trimStart().length);
    const trail = text ? raw.slice(raw.trimEnd().length) : '';
    let shown = !text ? '' : style === 'code' ? codeSpan(text) : style === 'bold' ? boldText(text) : escapeText(text);
    if (text && style !== 'plain' && style !== 'code') {
      const mark = style === 'both' ? '***' : style === 'bold' ? '**' : '*';
      shown = mark + shown + mark;
    }
    if (text && cell.strike) shown = `~~${shown}~~`;
    out += lead + shown + trail;
    i = end;
  }
  return out.trim();
}
/** Bold keeps its look around code, as in `**Priority (`a.ts`, `readPhase`):**`; only what can be nothing else counts. */
const NAMED_CODE = /^(?:[\w@.-]+\/[\w@./-]*\.[a-z]\w*|[a-z][\w-]*\.[a-z]\w*|[a-z]+[A-Z]\w*(?:\(\))?|\w+(?:_\w+)+)$/;
export function boldText(text: string): string {
  let out = '';
  let at = 0;
  for (const found of text.matchAll(/\(([^()\s][^()]*(?:\(\))?)\)/g)) {
    const parts = found[1].split(', ');
    if (!parts.every((part) => NAMED_CODE.test(part))) continue;
    out += `${escapeText(text.slice(at, found.index))}(${parts.map(codeSpan).join(', ')})`;
    at = found.index + found[0].length;
  }
  return out + escapeText(text.slice(at));
}
function codeSpan(text: string): string {
  if (!text.includes('`')) return `\`${text}\``;
  return `\`\` ${text} \`\``;
}

const COMMANDS =
  /^(?:npm|npx|yarn|pnpm|bun|node|deno|git|gh|glab|cd|ls|cat|cp|mv|rm|mkdir|curl|docker|kubectl|python3?|pip|uv|cargo|go|make|brew|apt|sudo|ssh|nvm|sed|awk|grep|rg|echo|sleep|export|systemctl|sysctl|droid|aws|cdk|terraform|jq|patch|diff|kill|ruff|ty|uvx|mvn|ng|mise|tsc|vite|adb|ffmpeg) \S|^(?:GET|POST|PUT|PATCH|DELETE|HEAD) \//;
/**
 * Droid paints inline code and bold the same way, so the words decide: code has symbols, flags, file names, identifiers
 * or a lone word inside a sentence; bold reads like prose, starts a line, or names the term being explained. Words the
 * conversation has quoted are code too, and so is what follows code in a list.
 */
export function isCode(text: string, before = '', quoted?: Quoted): boolean {
  return readsAsCode(text, before) || /[^`]`(?:,|\/|,? (?:and|or))? ?$/.test(before) || !!quoted?.(text);
}
/** What comes before a term that is being explained. */
const DEFINES = /^an? $|\b(?:called|named|known as|means|is) (?:an? )?$/i;
function readsAsCode(text: string, before: string): boolean {
  if (/^[OΘΩ]\(/.test(text)) return false;
  if (/^\W+$/.test(text) || /^(['"]).*\1$/.test(text) || /^(?=[a-f]*\d)[\da-f]{7,64}…?$|^sha256:|^:\d|^\[[^\]]*\]$|^[a-z][\w+.-]*:\/\//.test(text)) return true;
  if (/[\w`(],? ?$/.test(before) && /^(?:[A-Z][A-Za-z\d]*(?:-[A-Z]\w*)*|[a-z]\w*:)$/.test(text)) return !DEFINES.test(before);
  if (/^\w+\([^()]*\)$|^\w+ [%+*/&^-] \w+$|^[a-z]\w*: (?:'.*'|true|false|null|\d+)$/.test(text)) return true;
  if (COMMANDS.test(text) && !/[:!?]$/.test(text)) return true;
  if (/[:!?,;…]$/.test(text) || /[a-z]{2}\.$/.test(text)) return false;
  if (/^[A-Z][\w'’-]*(?: [\w'’()&/,-]+)+$/.test(text) && !/_|--/.test(text)) return false;
  if (/[_\\{}<>=$@#`|~*]|--|::|\(\)|^[-./]|\w[./:]\w|[a-z\d][A-Z]|\w\/$/.test(text)) return true;
  return /^[a-z][a-z\d+-]*$/.test(text) && !DEFINES.test(before);
}

const escapeText = (text: string): string =>
  text
    .replace(/[\\`]/g, '\\$&')
    .replace(/\*+/g, (stars, at: number) => (/\s/.test(text[at - 1] ?? 'x') && /\s/.test(text[at + stars.length] ?? 'x') ? stars : stars.replace(/\*/g, '\\*')))
    .replace(/_+/g, (bars, at: number) => (/[\p{L}\p{N}]/u.test(text[at - 1] ?? '') && /[\p{L}\p{N}]/u.test(text[at + bars.length] ?? '') ? bars : bars.replace(/_/g, '\\_')))
    .replace(/~~/g, '\\~\\~');
const escapeStart = (text: string): string => text.replace(/^(\d{1,9})([.)])(?= |$)/, '$1\\$2').replace(/^(?=(?:#{1,6}|[-+*>])(?: |$))/, '\\');

function readRail(rows: readonly StyledRow[], x: number, layout: Layout, open: boolean): string[] | undefined {
  const bar = rows[0][inkAt(rows[0])];
  const inside = rows.map((row) => from(row, x + 2));
  const first = inside.find((cells) => inked(cells).length);
  if (!first) return open ? undefined : ['```', ...inside.map(() => ''), '```'];
  const head = inked(inside[0]);
  const language = head.length > 0 && head.every((cell) => cell.italic && cell.fg === bar.fg) && /^[\w+#.-]+$/.test(rowText(inside[0]).trim()) ? rowText(inside[0]).trim() : undefined;
  if (language === undefined && inked(first).every((cell) => cell.fg === bar.fg)) {
    const text = readDocument(inside, { ...layout, base: x + 2, open });
    return text ? text.split('\n').map((line) => (line ? `> ${line}` : '>')) : undefined;
  }
  // The language row alone may still be growing.
  if (open && rows.length < 2) return undefined;
  const code = readCode(language === undefined ? inside : inside.slice(1), layout.right);
  const fence = '`'.repeat(Math.max(3, ...code.flatMap((line) => [...line.matchAll(/`{3,}/g)].map((run) => run[0].length + 1))));
  return [fence + (language ?? ''), ...code, ...(open ? [] : [fence])];
}
/** Droid wraps long code too. A row that filled its width and goes on unindented, in one colour, is the same line. */
function readCode(rows: readonly StyledCell[][], right: number): string[] {
  const lines: string[] = [];
  rows.forEach((cells, i) => {
    const text = rowText(cells).trimEnd();
    const above = i ? rows[i - 1] : undefined;
    const last = above?.[lastInk(above)];
    const first = cells[0];
    const wrapped = above && last && first && first.ch !== ' ' && endOf(above) + 1 + wordWidth(cells, 0, 1) > right && (above[0]?.ch === ' ' || (first.fg === last.fg && first.fg !== -1)) && !/^(?:[#*]|\/[/*]|--)/.test(text);
    if (!wrapped) lines.push(text);
    else lines[lines.length - 1] += (last.x + last.width >= right ? '' : ' ') + text;
  });
  return lines;
}

function readTable(rows: readonly StyledRow[], rule: number, layout: Layout, open: boolean): string[] {
  const splits = rows[rule].filter((cell) => cell.ch === RAIL).map((cell) => cell.x);
  const start = rows[rule][inkAt(rows[rule])].x;
  const edges = [start - 1, ...splits];
  const columns = (row: StyledRow): StyledCell[][] => {
    const out: StyledCell[][] = edges.map(() => []);
    let at = -1;
    for (const cell of row) {
      while (at + 1 < edges.length && cell.x >= edges[at + 1]) at++;
      if (at >= 0 && cell.x > edges[at] && cell.ch !== RAIL) out[at].push(cell);
    }
    return out;
  };
  const isRuleRow = (row: StyledRow) => TABLE_RULE.test(rowText(row).trim());
  const groups: StyledRow[][] = [[]];
  // Droid rules off every row once one of them wraps, so rows without rules between them stand for themselves,
  // except a lone row that wrapped in a table as wide as the screen allows.
  const body = rows.slice(rule + 1);
  const ruled = body.some(isRuleRow);
  const full = endOf(rows[rule]) >= layout.right - edges.length;
  for (const row of body) {
    if (isRuleRow(row)) groups.push([]);
    else if (ruled || (full && wraps(groups.at(-1)!, row, columns))) groups.at(-1)!.push(row);
    else if (groups.at(-1)!.length) groups.push([row]);
    else groups.at(-1)!.push(row);
  }
  const cells = (group: readonly StyledRow[], header: boolean, writing = false) => {
    const split = group.map(columns);
    const lines = edges.map((edge, i) => {
      const width = (edges[i + 1] ?? layout.right) - edge - 2;
      const parts = split.map((row) => trimmed(row[i])).filter((part) => part.length);
      const line: StyledCell[] = [];
      for (const part of parts) {
        const above = line.at(-1);
        const broken = above && endOf(line) >= edge + 2 + width && wordWidth(line, line.length - 1, -1) + wordWidth(part, 0, 1) > width;
        if (above && !broken) line.push({ ...part[0], ch: ' ', width: 1, ...(sameStyle(above, part[0]) ? {} : { bold: false, italic: false, strike: false }) });
        line.push(...part);
      }
      return line;
    });
    const last = lines.length - 1 - [...lines].reverse().findIndex((line) => line.length);
    return lines.map((line, i) => readInline(writing && i === last ? settledPart(line, layout.plainItalic) : line, layout, header).replaceAll('|', '\\|'));
  };
  const align = rowText(rows[rule].slice(inkAt(rows[rule])))
    .split(RAIL)
    .map((part, i, all) => part.slice(i ? 1 : 0, i < all.length - 1 ? -1 : undefined))
    .map((part) => `${part.startsWith(':') ? ':' : ''}---${part.endsWith(':') ? ':' : ''}`);
  const line = (parts: readonly string[]) => `| ${parts.join(' | ')} |`;
  const out = [line(cells(rows.slice(0, rule), true)), `|${align.join('|')}|`];
  const filled = groups.filter((group) => group.length);
  filled.forEach((group, i) => {
    const writing = open && i === filled.length - 1;
    const parts = cells(group, false, writing);
    if (!writing) return out.push(line(parts));
    // The row being written keeps its end open, so the cells still to come only add to it.
    while (parts.length && !parts.at(-1)) parts.pop();
    return parts.length ? out.push(`| ${parts.join(' | ')}`) : undefined;
  });
  return out;
}
/** Whether a row carries on the lone row above it: cells only ever run on under cells that have text. */
function wraps(group: readonly StyledRow[], row: StyledRow, columns: (row: StyledRow) => StyledCell[][]): boolean {
  if (!group.length) return true;
  const above = columns(group.at(-1)!).map((cells) => inked(cells).length > 0);
  return columns(row).every((cells, i) => !inked(cells).length || above[i]);
}
