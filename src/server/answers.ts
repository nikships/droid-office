import { setTimeout as delay } from 'node:timers/promises';
import { canAnswer, menuOnTextRow, menuTextRowEmpty, readMenu, type AskWorker, type Menu } from '../shared/asks.js';
import { Engine } from './rust-engine.js';

export type AnswerHost = { worker(): AskWorker | undefined; lines(): string[] | undefined; menu?(): Menu | undefined; write(data: string): void; live(): boolean };
type Step = { error?: string; write?: string; wait?: number; done?: boolean };

export class Answers {
  private readonly terminal = new Engine('terminal');
  changed(id: string, status?: string) {
    this.terminal.call('answer.changed', { id, status });
  }
  async answer(id: string, shown: Menu, reply: { choice?: number; choices?: number[]; text?: string }, host: AnswerHost): Promise<string | undefined> {
    const observe = () => {
      const worker = host.worker();
      const lines = host.lines();
      const menu = host.live() && worker && canAnswer(worker, lines) ? (host.menu ? host.menu() : readMenu(lines!)) : undefined;
      return { id, menu, now: Date.now(), textRow: menuOnTextRow(lines ?? []), empty: menuTextRowEmpty(lines ?? []) };
    };
    let step = this.terminal.call<Step>('answer.begin', { ...observe(), shown, reply });
    // A refused attempt doesn't own the lock of an earlier submission.
    if (step.error) return step.error;
    let sent = false;
    try {
      for (;;) {
        if (step.write !== undefined) host.write(step.write);
        if (step.error) return step.error;
        if (step.done) {
          sent = true;
          return undefined;
        }
        if (step.wait) await delay(step.wait);
        step = this.terminal.call<Step>('answer.observe', observe());
      }
    } finally {
      this.terminal.call('answer.close', { id, sent });
    }
  }
}
