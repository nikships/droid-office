import { splitImages } from '../shared/drops.js';
import { OFFICE_SAYS, withoutReminders } from '../shared/prompts.js';
import { Engine } from './rust-engine.js';
export type DroppedMessage = { text: string; preview: boolean; moreLines: number };
const submissions = () => new Engine('workers', { kind: 'submissions', notice: OFFICE_SAYS });
const formatting = submissions();
export const ACCEPTED_TTL_MS = formatting.call<number>('ttl');
export function promptLines(text: string): string {
  return formatting.call<string>('lines', text);
}
export class SubmissionLog {
  private readonly engine = submissions();
  constructor(private readonly now: () => number = Date.now) {}
  accept(text: string, opts: { queued?: boolean; images?: boolean; interruption?: string } = {}) {
    this.engine.call('accept', { text, ...opts, now: this.now() });
  }
  forget(keepQueued = false) {
    this.engine.call('forget', keepQueued);
  }
  expire(at: number) {
    this.engine.call('expire', at);
  }
  drop(message: DroppedMessage) {
    this.engine.call('drop', { ...message, bare: splitImages(message.text)?.text });
  }
  match(prompt: string): string[] {
    return this.engine.call<string[]>('match', { prompt: withoutReminders(prompt) || prompt, now: this.now() });
  }
}
