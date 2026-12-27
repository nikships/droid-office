import type { ThreadEntry } from '../../shared/worker-thread.js';

/** The words of the conversation so far that stand in quotes or backticks, or on a line of their own. */
export class QuotedWords {
  private read = new Map<string, number>();
  private texts: string[] = [];
  private answers = new Map<string, { upTo: number; found: boolean }>();
  take(entries: readonly ThreadEntry[]): void {
    for (const entry of entries) {
      const parts = entry.kind === 'tool' ? [entry.input, entry.output] : entry.role === 'user' ? [entry.text] : [];
      const size = parts.reduce((sum, part) => sum + (part?.length ?? 0), 0);
      if (!size || this.read.get(entry.id) === size) continue;
      this.read.set(entry.id, size);
      this.texts.push(`\n${parts.join('\n').replace(/[ \t]*\n[ \t]*/g, '\n')}\n`);
    }
  }
  has = (words: string): boolean => {
    const answer = this.answers.get(words) ?? { upTo: 0, found: false };
    const forms = [`\`${words}\``, `'${words}'`, `"${words}"`, `\n${words}\n`];
    while (!answer.found && answer.upTo < this.texts.length) {
      const text = this.texts[answer.upTo++];
      answer.found = forms.some((form) => text.includes(form));
    }
    this.answers.set(words, answer);
    return answer.found;
  };
}
