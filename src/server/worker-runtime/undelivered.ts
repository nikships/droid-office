import { droidBox, readDroidPending, showsAs, type DroidPendingGroup, type DroidPendingItem } from '../../shared/droid-queue.js';

/** One message as its sender wrote it, with the names of its pictures in the worker's drops folder. */
export type Said = { text: string; files?: string[] };
/** What is typed into Droid for some messages. The office's own notes are in `typed` but never in `said`. */
export type Message = { typed: string; said: Said[]; outboxNotes?: string[]; directions?: string[] };
/** A message given to Droid while it worked, kept until Droid submits it. */
export type GivenMessage = Message & { id: number; group: DroidPendingGroup; queuePosition?: number };
/** A message Droid never took. It waits here until a client has it in the worker's draft. `staged`: picture ids handed out for it. */
export type ReturnedItem = Said & { id: string; staged?: string[] };

export type Account = {
  /** What Droid's input box holds: nothing, exactly these messages, or something the office can't answer for. */
  box: 'empty' | 'other' | GivenMessage[];
  /** What Droid's queue holds, or undefined when any item in it is unaccounted for. */
  queue: GivenMessage[] | undefined;
};

const solid = (text: string) => text.replace(/\s+/g, '');

/** Text as Droid submits it, so a match survives paste and trim. */
function promptLines(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function inQueue(rows: readonly DroidPendingItem[], more: number, given: readonly GivenMessage[]): GivenMessage[] | undefined {
  if (!rows.length && !more) return [];
  if (more) {
    // Hidden messages can only be told by their number, so every message must be there, in order.
    return rows.length + more === given.length && rows.every((row, i) => showsAs(row, given[i].typed)) ? [...given] : undefined;
  }
  const left = [...given];
  const found: GivenMessage[] = [];
  for (const row of [...rows].reverse()) {
    let at = left.length - 1;
    while (at >= 0 && !showsAs(row, left[at].typed)) at--;
    if (at < 0) return undefined;
    const [match] = left.splice(at, 1);
    if (left.some((message) => message.typed !== match.typed && showsAs(row, message.typed) && !rows.some((other) => other !== row && showsAs(other, message.typed)))) return undefined;
    found.push(match);
  }
  return given.filter((message) => found.includes(message));
}

/** Droid joins the steers it returns with a blank line and can wrap or scroll them, so only their characters count. */
function inBox(box: { text: string; cut: boolean }, given: readonly GivenMessage[]): GivenMessage[] | undefined {
  const shown = solid(box.text);
  const holds = (messages: readonly GivenMessage[]) => {
    const all = solid(messages.map((message) => message.typed).join(''));
    return box.cut ? all.length > shown.length && all.endsWith(shown) : all === shown;
  };
  const steering = given.filter((message) => message.group === 'steering');
  for (let from = 0; from < steering.length; from++) if (holds(steering.slice(from))) return steering.slice(from);
  const one = given.find((message) => holds([message]));
  return one && [one];
}

/** Which of the given messages Droid still holds, read from its screen. */
export function accountFor(rows: readonly string[], given: readonly GivenMessage[]): Account | undefined {
  const pending = readDroidPending(rows, true);
  const box = droidBox(rows);
  if (!pending || !box) return undefined;
  const group = (name: DroidPendingGroup, more: number) =>
    inQueue(
      pending.items.filter((item) => item.group === name),
      more,
      given.filter((message) => message.group === name),
    );
  const [steering, queued] = [group('steering', pending.moreSteering), group('queued', pending.moreQueued)];
  const queue = steering && queued && !pending.reviewActive ? given.filter((message) => steering.includes(message) || queued.includes(message)) : undefined;
  return {
    queue,
    box: !solid(box.text)
      ? 'empty'
      : (inBox(
          box,
          given.filter((message) => !queue?.includes(message)),
        ) ?? 'other'),
  };
}

/** The messages one submitted prompt carried. Droid can join several, and each occurrence counts once. */
export function submittedIn(prompt: string, given: readonly GivenMessage[]): GivenMessage[] {
  const left = given.map((message) => ({ message, text: promptLines(message.typed) }));
  const taken: GivenMessage[] = [];
  let rest = promptLines(prompt);
  while (rest && left.length) {
    const fits = left.filter(({ text }) => text && (rest === text || rest.startsWith(`${text}\n`)));
    if (!fits.length) {
      const end = rest.indexOf('\n');
      rest = end < 0 ? '' : rest.slice(end).replace(/^\n+/, '');
      continue;
    }
    const best = fits.reduce((a, b) => (b.text.length > a.text.length ? b : a));
    taken.push(best.message);
    left.splice(left.indexOf(best), 1);
    rest = rest.slice(best.text.length).replace(/^\n+/, '');
  }
  return taken;
}
