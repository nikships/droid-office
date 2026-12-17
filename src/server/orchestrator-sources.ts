import { OFFICE_SAYS, withoutReminders } from '../shared/prompts.js';
/** Who wrote a message the Orchestrator accepted: the voice relay's transcription of the owner, or text typed exactly. */
export type SubmissionSource = 'speech' | 'typed';
type Accepted = { text: string; source: SubmissionSource; at: number; queued: boolean; images: boolean };
/** Which of the messages Droid joined into one submission the voice relay sent (0-based places among `parts`). */
export type SpokenParts = { parts: number; spoken: number[] };
const MAX_ACCEPTED = 32;
/** A message still unmatched after this long was lost (a dropped steer, a killed session) and must not match a later one. */
export const ACCEPTED_TTL_MS = 30 * 60_000;
const IMAGE_LINE = /^Image \d+: .+$/;
/** Text as Droid submits it: line endings, runs of spaces and blank-line runs evened out, so a match survives paste and trim. */
export function promptLines(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
/**
 * The messages the Orchestrator accepted and Droid hasn't submitted yet, so a `UserPromptSubmit` can tell which of its parts
 * came from speech. Droid joins messages sent during a turn into one submission at line breaks; the office appends its
 * notices after them. Only the source is kept, never a way to send the text again.
 */
export class SubmissionLog {
  private accepted: Accepted[] = [];
  constructor(private readonly now: () => number = Date.now) {}
  get size(): number {
    return this.accepted.length;
  }
  accept(text: string, source: SubmissionSource, opts: { queued?: boolean; images?: boolean } = {}) {
    const clean = promptLines(text);
    if (!clean) return;
    this.accepted.push({ text: clean, source, at: this.now(), queued: opts.queued === true, images: opts.images === true });
    if (this.accepted.length > MAX_ACCEPTED) this.accepted.splice(0, this.accepted.length - MAX_ACCEPTED);
  }
  /** Lets go of messages that will never be submitted: all of them, or (`keepQueued`) the steers a cancelled turn dropped. */
  forget(keepQueued = false) {
    this.accepted = keepQueued ? this.accepted.filter((a) => a.queued) : [];
  }
  /**
   * Takes the accepted messages a submission carries, in order. Undefined unless at least one is speech and no part could
   * have come from either source.
   */
  match(prompt: string): SpokenParts | undefined {
    const now = this.now();
    this.accepted = this.accepted.filter((a) => now - a.at < ACCEPTED_TTL_MS);
    let rest = promptLines(withoutReminders(prompt) || prompt);
    const parts: (SubmissionSource | undefined)[] = [];
    let unsure = false;
    while (rest && !rest.startsWith(OFFICE_SAYS)) {
      const fits = this.accepted.filter((a) => rest === a.text || rest.startsWith(`${a.text}\n`));
      if (!fits.length) {
        // Text the office never accepted (typed in the terminal) ends the known parts.
        parts.push(undefined);
        break;
      }
      if (fits.some((a) => a.source !== fits[0].source)) unsure = true;
      // The longest fit, and the oldest of equal ones, so a repeated message is counted once per occurrence.
      const took = fits.reduce((best, a) => (a.text.length > best.text.length ? a : best));
      void (this.accepted.splice(this.accepted.indexOf(took), 1), parts.push(took.source));
      rest = rest.slice(took.text.length).replace(/^\n+/, '');
      if (took.images) for (let line = rest.split('\n', 1)[0]; IMAGE_LINE.test(line); line = rest.split('\n', 1)[0]) rest = rest.slice(line.length).replace(/^\n+/, '');
    }
    const spoken = parts.flatMap((source, i) => (source === 'speech' ? [i] : []));
    return unsure || !spoken.length ? undefined : { parts: parts.length, spoken };
  }
}
