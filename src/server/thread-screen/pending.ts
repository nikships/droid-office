import { textSignature, type ThreadLiveWorking, type ThreadPending } from '../../shared/thread-live.js';
import type { ThreadEntry } from '../../shared/worker-thread.js';
import type { ServerTerminal } from '../screen.js';
import { isPrompt, screenBlocks, type ScreenBlock } from './blocks.js';
import { QuotedWords } from './quoted.js';
import { TerminalRows, type TerminalDocument } from './rows.js';

/**
 * `recorded`: how far the transcript went when it was first seen. `earlier`: the words an earlier turn saved, for as
 * long as they are all it has. `held`: it can't be told yet from what is saved already.
 */
type Written = ThreadPending & { recorded: number; sent?: boolean; entryId?: string; lost?: boolean; earlier?: Words; held?: boolean };
export type PendingInputs = {
  term?: ServerTerminal;
  /** How many rows of the screen belong to the conversation, or 0 while something covers it. */
  rows: number;
  entries: readonly ThreadEntry[];
  /** The newest turn in the entries. */
  turn?: { id: string; from: number; over: boolean };
  busy: boolean;
  /** What the spinner says, while there is one. */
  working?: ThreadLiveWorking;
  now: number;
};
/** `took`: how long each thought that landed was seen to take, by entry id. */
export type PendingBlocks = { pending: ThreadPending[]; landed: Record<string, string>; took: Record<string, number> };
const SAME_START = 24;
/** After a change of width the rows still break where the old width had them, until Droid draws them again. */
const REDRAW_MS = 400;
const WRITTEN_BY: Record<ThreadPending['kind'], ThreadLiveWorking> = { text: 'streaming_assistant_message', thinking: 'thinking' };

/**
 * What the turn has written that the transcript doesn't hold yet, read off the worker's terminal.
 *
 * Blocks are told apart by their order in the turn, never by their words. One leaves only by landing in the
 * transcript or when the next turn begins, so nothing that hides, folds or reflows the terminal can take it back.
 */
export class PendingReader {
  private rows = new TerminalRows();
  private generation = 0;
  private written: Written[] = [];
  private turn?: string;
  /** The row this turn's blocks start from. */
  private floor?: number;
  /** Where the next turn's blocks will start, once this one is over. */
  private ceiling?: number;
  private writing?: ThreadLiveWorking;
  private count = 0;
  private quoted = new QuotedWords();
  private cols?: number;
  private redrawnAt = 0;

  /** Lets go of the terminal and all that was read off it but the turn's own blocks, which the next look goes on from. */
  rest(): void {
    void ((this.rows = new TerminalRows()), (this.generation = 0), (this.quoted = new QuotedWords()), (this.floor = undefined), (this.ceiling = undefined));
  }
  read(inputs: PendingInputs): PendingBlocks {
    const { entries, turn, now } = inputs;
    this.writing = !inputs.busy || turn?.over ? undefined : (inputs.working ?? this.writing);
    const width = inputs.term?.core.getCols();
    if (width !== undefined && width !== this.cols) void ((this.redrawnAt = this.cols === undefined ? now : now + REDRAW_MS), (this.cols = width));
    const document = inputs.term && inputs.rows && now >= this.redrawnAt ? this.rows.read(inputs.term, inputs.rows) : undefined;
    const turned = turn?.id !== this.turn;
    if (turned) void (this.begin(turn?.id, document), (this.quoted = new QuotedWords()));
    this.quoted.take(entries);
    let found = false;
    if (document && inputs.term) {
      const cols = inputs.term.core.getCols();
      found = this.floor === undefined;
      if (found) this.floor = inputs.busy ? afterPrompt(document) : endOf(document);
      else if (this.rows.generation !== this.generation) this.floor = this.anchor(document, cols, inputs.busy);
      if (this.floor !== undefined) {
        this.generation = this.rows.generation;
        this.take(
          screenBlocks(document.rows, cols, Math.max(0, this.floor - document.first), (kind) => this.writing === WRITTEN_BY[kind], this.quoted.has),
          entries,
          now,
        );
        if (!turn?.over) this.ceiling = undefined;
        else this.ceiling ??= endOf(document);
      }
    }
    if (!inputs.busy || turn?.over) for (const block of this.written) block.until ??= now;
    if (turned || found) this.setEarlier(entries, turn?.from ?? 0);
    this.land(entries, turn?.from ?? 0);
    const pending: ThreadPending[] = [];
    const landed: Record<string, string> = {};
    const took: Record<string, number> = {};
    for (const block of this.written) {
      if (block.lost || block.held || isEarlier(block)) continue;
      if (block.entryId) {
        if (block.sent) landed[block.id] = block.entryId;
        if (block.sent && block.kind === 'thinking' && block.until !== undefined) took[block.entryId] = block.until - block.since;
        continue;
      }
      block.sent = true;
      pending.push({ id: block.id, kind: block.kind, text: block.text, since: block.since, ...(block.until !== undefined ? { until: block.until } : {}) });
    }
    return { pending, landed, took };
  }
  private begin(turn: string | undefined, document: TerminalDocument | undefined): void {
    const first = this.turn === undefined;
    this.turn = turn;
    // The transcript can name the turn a moment after its first words are on screen.
    if (first && this.written.length) return;
    void ((this.written = []), (this.floor = this.ceiling ?? (document && !first ? Math.max(afterPrompt(document), this.floor ?? 0) : undefined)), (this.ceiling = undefined));
  }
  /** Finds the turn's first block again after the terminal reflowed. */
  private anchor(document: TerminalDocument, cols: number, busy: boolean): number | undefined {
    const [oldest] = this.written;
    if (!oldest) return busy ? afterPrompt(document) : endOf(document);
    const at = last(
      screenBlocks(document.rows, cols, 0, () => true),
      (block) => sameStart(block, oldest),
    );
    return at ? document.first + at.row : this.floor;
  }
  private take(blocks: readonly ScreenBlock[], entries: readonly ThreadEntry[], now: number): void {
    let at = 0;
    const fresh: ScreenBlock[] = [];
    for (const block of blocks) {
      let match = at;
      while (match < this.written.length && !sameStart(block, this.written[match])) match++;
      const known = this.written[match];
      if (!known) {
        fresh.push(block);
        continue;
      }
      void ((at = match + 1), (fresh.length = 0));
      if (known.entryId) continue;
      known.text = grownText(known.text, block.text, block.open);
      if (block.open) delete known.until;
      else known.until ??= now;
    }
    if (!fresh.length) return;
    const recorded = entries.at(-1)?.seq ?? -1;
    const idle = fresh.some((block) => block.kind === 'thinking') ? entries.reduce((end, entry) => Math.max(end, entry.doneAt ?? entry.at ?? 0), 0) : 0;
    for (const block of fresh) {
      // The model starts thinking when the last thing before it ends, seconds before its first words are painted.
      const since = block.kind === 'thinking' ? Math.min(Math.max(idle, this.written.at(-1)?.until ?? 0) || now, now) : now;
      this.written.push({ id: `pending:${now}:${this.count++}`, kind: block.kind, text: block.text, since, recorded, ...(block.open ? {} : { until: now }) });
    }
  }
  /** Marks what the terminal still shows from an earlier turn. It is in the transcript already, word for word. */
  private setEarlier(entries: readonly ThreadEntry[], from: number): void {
    const saved = entries.filter((entry) => entry.seq < from && isWriting(entry));
    for (const block of this.written) if (!block.sent && !block.entryId && saved.some((entry) => sameWords(block, entry))) block.earlier = { kind: block.kind, text: block.text };
  }
  private land(entries: readonly ThreadEntry[], from: number): void {
    const saved = entries.filter((entry) => entry.seq >= from && isWriting(entry));
    const places = new Map(saved.map((entry, i) => [entry.id, i]));
    let next = 0;
    const claims = this.written.map((block) => {
      block.held = false;
      if (block.lost || isEarlier(block)) return -1;
      let at = block.entryId ? (places.get(block.entryId) ?? -1) : next;
      if (!block.entryId) while (at < saved.length && !savedAs(block, saved[at])) at++;
      if (at < 0 || at >= saved.length) return -1;
      next = at + 1;
      // Words that so far repeat an earlier reply may still go on. They show once they do, or land once they are finished.
      if (block.entryId || block.until !== undefined || saved[at].seq > block.recorded) return at;
      block.held = !block.sent;
      return -1;
    });
    const later: number[] = [];
    for (let i = claims.length - 1, claim = -1; i >= 0; i--) void ((later[i] = claim), (claim = claims[i] >= 0 ? claims[i] : claim));
    let before = -1;
    this.written.forEach((block, i) => {
      if (!block.entryId && !block.lost && !isEarlier(block)) {
        if (claims[i] < 0 && later[i] >= 0) {
          // Something written after it is saved, so it was saved too, in words the terminal shows differently.
          let at = before + 1;
          while (at < later[i] && saved[at].kind !== block.kind) at++;
          if (at < later[i]) claims[i] = at;
          else block.lost = true;
        }
        if (claims[i] >= 0) block.entryId = saved[claims[i]].id;
      }
      before = Math.max(before, claims[i]);
    });
  }
}

const isWriting = (entry: ThreadEntry) => entry.role === 'assistant' && (entry.kind === 'text' || entry.kind === 'thinking');
const isEarlier = (block: Written) => !!block.earlier && sameWords(block.earlier, block);
type Words = { kind: string; text?: string };
/** Reading the words out of a text costs more than comparing them, and each is compared many times. */
const signatures = new WeakMap<Words, { text: string; start: string; whole?: string }>();
function signed(of: Words) {
  const text = of.text ?? '';
  const known = signatures.get(of);
  if (known?.text === text) return known;
  const read: { text: string; start: string; whole?: string } = { text, start: textSignature(text.slice(0, SAME_START * 8)).slice(0, SAME_START) };
  signatures.set(of, read);
  return read;
}
/** Whether one may be the other a moment later: both start alike, as far as both go. */
function sameStart(a: Words, b: Words): boolean {
  if (a.kind !== b.kind) return false;
  const [x, y] = [signed(a), signed(b)];
  const length = Math.min(x.start.length, y.start.length);
  return length ? x.start.slice(0, length) === y.start.slice(0, length) : a.text === b.text;
}
function sameWords(a: Words, b: Words): boolean {
  const [x, y] = [signed(a), signed(b)];
  return sameStart(a, b) && (x.whole ??= textSignature(x.text)) === (y.whole ??= textSignature(y.text));
}
/** An entry that was there before the block can only be it word for word. One that came since is known by its start. */
const savedAs = (block: Written, entry: ThreadEntry) => (entry.seq > block.recorded ? sameStart(block, entry) : sameWords(block, entry));
/** The newer reading, except that finished lines stay as they were read first: only the last line is still open. */
export function grownText(known: string, read: string, open: boolean): string {
  if (open && known.startsWith(read)) return known;
  const settled = known.slice(0, known.lastIndexOf('\n') + 1);
  if (read.startsWith(settled)) return read;
  const words = textSignature(settled);
  let taken = '';
  const lines = read.split('\n');
  for (let i = 0; i < lines.length; i++) {
    taken += textSignature(lines[i]);
    if (taken.length < words.length) continue;
    return taken === words ? settled + lines.slice(i + 1).join('\n') : known;
  }
  return known;
}
function last<T>(items: readonly T[], matches: (item: T) => boolean): T | undefined {
  for (let i = items.length - 1; i >= 0; i--) if (matches(items[i])) return items[i];
  return undefined;
}
const endOf = (document: TerminalDocument): number => document.first + document.rows.length;
function afterPrompt(document: TerminalDocument): number {
  let i = document.rows.length;
  while (i > 0 && !isPrompt(document.rows[i - 1])) i--;
  return document.first + i;
}
