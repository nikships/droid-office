export type DroidQueued = { text: string; cut: boolean; more: number };
export type DroidPendingGroup = 'steering' | 'queued';
export type DroidPendingItem = DroidQueued & { group: DroidPendingGroup };
export type DroidPendingSnapshot = { items: DroidPendingItem[]; moreSteering: number; moreQueued: number; reviewActive: boolean };
export const CLEAR_DROID_QUEUE = '\x18';
export const REVIEW_DROID_QUEUE = '\x12';
export const DELETE_DROID_QUEUE_ITEM = '\x04';
export const DROID_QUEUE_UP = '\x1b[A';
export const DROID_QUEUE_DOWN = '\x1b[B';
const BOX_BOTTOM = /^\s*╰─+╯\s*$/;
const BOX_TOP = /^\s*╭─+╮\s*$/;
const INPUT_ROW = /^\s*│\s?[>!]/;
const STEERING_HEADING = /^\s*Steering messages:\s*$/;
const HEADING = /^\s*Queued messages:\s*$/;
const HINT = /Ctrl\+X to clear queue/;
const REVIEW_HINT = /Enter send now(?:\s*·)?\s+Ctrl\+D delete|Esc\/Ctrl\+R exit/;
const HINT_START = /^\s*(?:Ctrl\+R to modify|↑↓ scroll|Enter send now)/;
const HINT_END = /Ctrl\+X to clear queue\s*$|Esc\/Ctrl\+R exit\s*$/;
const MORE_START = /^\s*\+\d+ more(?: steering| queued)?\s*$/;
const BUSY_TURN = /Press ESC to stop|Ctrl\+Enter to queue|^\s*[\u2800-\u28ff]\s.+\(P[\w ]*…\s*$/;
const MORE = /^(.*?)\s*\((\d+) more lines?\)$/;
const MORE_STEERING = /^\+(\d+) more steering items?$/;
const MORE_QUEUED = /^\+(\d+) more queued items?$/;
const BOX_SCROLLED = /^\s*↑ \d+ more\s*$/;
const BOX_HINT = /^\s*(?:Enter to steer · Ctrl\+Enter to queue|Ctrl\+P to open in editor)\s*$/;
const REACH = 48;
/** A narrow terminal breaks Droid's own lines anywhere. Puts the queue's counts and its hint back on one row each. */
function unbroken(rows: readonly string[]): string[] {
  const out: string[] = [];
  let open = false;
  for (const row of rows) {
    const last = out.at(-1) ?? '';
    if (row.trim() && !BOX_TOP.test(row) && (open || MORE_START.test(last))) out[out.length - 1] = `${last.trimEnd()} ${row.trim()}`;
    else void (out.push(row), (open = HINT_START.test(row)));
    if (open && (!row.trim() || HINT_END.test(out[out.length - 1]))) open = false;
  }
  return out;
}
/** Droid is at work when its busy line or the hint in its box says so, also when either is broken over rows. */
const isBusy = (rows: readonly string[]): boolean =>
  rows.some((row) => BUSY_TURN.test(row)) ||
  BUSY_TURN.test(
    rows
      .map((row) => row.replace(/[│╭╮╰╯─]/g, ' ').trim())
      .join(' ')
      .replace(/\s+/g, ' '),
  );
const isHint = (row: string): boolean => HINT.test(row) || REVIEW_HINT.test(row);
function findInputBox(rows: readonly string[]): { top: number; bottom: number } | undefined {
  let bottom = -1;
  for (let i = rows.length - 1; i >= 0; i--)
    if (BOX_BOTTOM.test(rows[i])) {
      bottom = i;
      break;
    }
  if (bottom < 0) return undefined;
  let top = -1;
  for (let i = bottom - 1; i >= 0 && i >= bottom - 40; i--)
    if (BOX_TOP.test(rows[i])) {
      top = i;
      break;
    }
  return top < 0 || !rows.slice(top + 1, bottom).some((row) => INPUT_ROW.test(row)) ? undefined : { top, bottom };
}
export function readDroidQueue(screen: readonly string[]): DroidQueued[] | undefined {
  const rows = unbroken(screen);
  const box = findInputBox(rows);
  if (!box) return undefined;
  const { top, bottom } = box;
  let heading = -1;
  for (let i = top - 1; i >= 0 && i >= top - REACH; i--)
    if (HEADING.test(rows[i])) {
      heading = i;
      break;
    }
  if (heading < 0) return [];
  let hintEnd = -1;
  for (let i = top - 1; i > heading; i--)
    if (isHint(rows[i])) {
      hintEnd = i;
      break;
    }
  if (hintEnd < 0) return isBusy(rows.slice(heading + 1, bottom)) ? undefined : [];
  const busy = isBusy(rows.slice(hintEnd + 1, bottom));
  if (!busy) return [];
  let hint = hintEnd;
  while (hint > heading + 1 && isHint(rows[hint - 1])) hint--;
  const items: DroidQueued[] = [];
  for (let i = heading + 1; i < hint; i++) {
    let text = rows[i].trim();
    if (!text || MORE_QUEUED.test(text)) continue;
    let more = 0;
    const m = MORE.exec(text);
    if (m) void ((text = m[1]), (more = Number(m[2])));
    const cut = text.endsWith('…');
    if (cut) text = text.slice(0, -1).trimEnd();
    items.push({ text, cut, more });
  }
  return items;
}
/** What stands in Droid's own input box. `cut`: only its end is in view. */
export function droidBox(rows: readonly string[]): { text: string; cut: boolean } | undefined {
  const box = findInputBox(rows);
  if (!box) return undefined;
  const lines: string[] = [];
  let cut = false;
  for (const row of rows.slice(box.top + 1, box.bottom)) {
    const line = row.replace(/^\s*│\s?/, '').replace(/\s*│\s*$/, '');
    if (BOX_SCROLLED.test(line)) cut = true;
    else if (!BOX_HINT.test(line)) lines.push(INPUT_ROW.test(row) && !lines.length ? line.replace(/^[>!]\s?/, '') : line);
  }
  return { text: BOX_HINT.test(lines.join(' ').replace(/\s+/g, ' ')) ? '' : lines.join('\n'), cut };
}
/** The keys that empty the box of this text in one write: Ctrl+U takes a line's text, then its line break, and does nothing to an empty box. */
export const clearDroidBox = (text: string): string => '\x15'.repeat(text.split('\n').length * 2);
/** `atRest`: also what Droid still holds after a turn was stopped, which it does not send by itself. */
export function readDroidPending(screen: readonly string[], atRest = false): DroidPendingSnapshot | undefined {
  const rows = unbroken(screen);
  const box = findInputBox(rows);
  if (!box) return undefined;
  const { top, bottom } = box;
  let hintEnd = -1;
  let reviewActive = false;
  for (let i = top - 1; i >= 0 && i >= top - REACH; i--) {
    if (HINT.test(rows[i])) {
      hintEnd = i;
      break;
    }
    if (REVIEW_HINT.test(rows[i])) {
      void ((hintEnd = i), (reviewActive = true));
      break;
    }
  }
  if (hintEnd < 0) {
    let heading = -1;
    for (let i = top - 1; i >= 0 && i >= top - REACH; i--)
      if (STEERING_HEADING.test(rows[i]) || HEADING.test(rows[i])) {
        heading = i;
        break;
      }
    return heading >= 0 && isBusy(rows.slice(heading + 1, bottom)) ? undefined : { items: [], moreSteering: 0, moreQueued: 0, reviewActive: false };
  }
  const busy = isBusy(rows.slice(hintEnd + 1, bottom));
  if (!busy && !atRest) return { items: [], moreSteering: 0, moreQueued: 0, reviewActive: false };
  let hint = hintEnd;
  while (hint > 0 && isHint(rows[hint - 1])) hint--;
  let start = -1;
  for (let i = hint - 1; i >= 0 && i >= top - REACH; i--) if (STEERING_HEADING.test(rows[i]) || HEADING.test(rows[i])) start = i;
  if (start < 0) return { items: [], moreSteering: 0, moreQueued: 0, reviewActive: false };
  const items: DroidPendingItem[] = [];
  let group: DroidPendingGroup = STEERING_HEADING.test(rows[start]) ? 'steering' : 'queued';
  let moreSteering = 0;
  let moreQueued = 0;
  for (let i = start; i < hint; i++) {
    if (STEERING_HEADING.test(rows[i])) {
      group = 'steering';
      continue;
    }
    if (HEADING.test(rows[i])) {
      group = 'queued';
      continue;
    }
    let text = rows[i].trim();
    if (!text) continue;
    const ms = MORE_STEERING.exec(text);
    if (ms) {
      moreSteering = Number(ms[1]);
      continue;
    }
    const mq = MORE_QUEUED.exec(text);
    if (mq) {
      moreQueued = Number(mq[1]);
      continue;
    }
    let more = 0;
    const m = MORE.exec(text);
    if (m) void ((text = m[1]), (more = Number(m[2])));
    const cut = text.endsWith('…');
    if (cut) text = text.slice(0, -1).trimEnd();
    items.push({ group, text, cut, more });
  }
  return { items, moreSteering, moreQueued, reviewActive };
}
const words = (s: string) => s.replace(/\s+/g, ' ').trim();
export function showsAs(item: DroidQueued, text: string): boolean {
  const first = words(text.split('\n').find((line) => line.trim()) ?? '');
  const shown = words(item.text);
  return !shown ? !first : item.cut ? first.startsWith(shown) : first === shown;
}
