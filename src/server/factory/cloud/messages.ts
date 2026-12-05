import type { Menu } from '../../../shared/asks.js';
import { cloudBadge } from '../../../shared/factory-cloud.js';
import type { ClientMsg, WorkerInfo } from '../../../shared/protocol.js';
import type { FactoryApi } from '../api.js';
import type { AskReply } from '../cloud-ask.js';
import { str } from '../feature.js';
import { PROMPT_MAX, imageIds } from './session-data.js';
import type { CloudFloor, CloudMessageContext, CloudOptions } from './types.js';

/** The ws messages that act on a worker, as a cloud worker answers them. */
type WorkerMsg = Extract<ClientMsg, { workerId: string }>;

interface CloudMessageTarget {
  find(id: string): { floor: CloudFloor; info: WorkerInfo } | undefined;
  sendHome(id: string, deleteSession: boolean): Promise<{ note?: string; error?: string }>;
  send(id: string, text: string, images: readonly string[]): Promise<string | Error | undefined>;
  api(): FactoryApi | undefined;
  interrupt(api: FactoryApi, id: string): Promise<void>;
  answer(id: string, shown: Menu, reply: AskReply): Promise<string | undefined>;
  recheck(id: string): void;
}

/** Handles a message about a cloud worker; false when it isn't one. */
export function cloudMessageHandler(feature: CloudMessageTarget, opts: Pick<CloudOptions, 'toast'>) {
  return (msg: WorkerMsg, ctx: CloudMessageContext): boolean => {
    const found = feature.find(msg.workerId);
    if (!found) return false;
    const { floor, info } = found;
    const failed = (error: unknown, fallback: string) => (error instanceof Error ? error.message : fallback);
    switch (msg.t) {
      case 'worker.attach':
        floor.cloud.attach(info.id, ctx.client);
        ctx.done?.(undefined, info.id);
        break;
      case 'worker.detach':
        floor.cloud.detach(info.id, ctx.client);
        ctx.done?.(undefined, info.id);
        break;
      case 'worker.kill':
        opts.toast(floor.id, `${ctx.who} sent ${info.name} home`);
        void feature.sendHome(info.id, msg.deleteSession === true).then(
          ({ note, error }) => {
            if (note) opts.toast(floor.id, note);
            if (error) opts.toast(floor.id, error, 'warn');
            ctx.done?.(error, info.id);
          },
          (error: unknown) => ctx.done?.(failed(error, 'The office could not confirm sending the worker home.'), info.id),
        );
        break;
      case 'worker.prompt': {
        const issue = Number.isInteger(msg.issue) && (msg.issue as number) > 0 ? (msg.issue as number) : undefined;
        void feature.send(info.id, str(msg.prompt, PROMPT_MAX), imageIds(msg.images)).then(
          (why) => {
            if (why) {
              const error = why instanceof Error ? why.message : why;
              ctx.warn(error);
              return ctx.done?.(error, info.id);
            }
            ctx.done?.(undefined, info.id);
            if (issue) {
              opts.toast(floor.id, `${ctx.who} handed issue #${issue} to ${info.name}`);
              ctx.takeIssue?.(issue);
            }
          },
          (error: unknown) => ctx.done?.(failed(error, 'The office could not confirm the prompt.'), info.id),
        );
        break;
      }
      case 'worker.interrupt': {
        const api = feature.api();
        if (!api) {
          const error = "The office isn't connected to Factory: connect it in ⚙️ Settings → Connections";
          ctx.warn(error);
          ctx.done?.(error, info.id);
          break;
        }
        void feature.interrupt(api, info.id).then(
          () => ctx.done?.(undefined, info.id),
          (error: unknown) => {
            const why = `☁ Couldn't interrupt ${info.name}: ${failed(error, 'Factory did not answer')}`;
            ctx.warn(why);
            ctx.done?.(why, info.id);
          },
        );
        break;
      }
      case 'worker.answer': {
        const hasChoice = typeof msg.choice === 'number';
        const hasChoices = Array.isArray(msg.choices) && msg.choices.every((n) => typeof n === 'number');
        const hasText = typeof msg.text === 'string';
        let error: string | undefined;
        if (!msg.menu || typeof msg.menu !== 'object') error = 'The question changed or was already answered. Your answer was not sent.';
        else if (msg.choices !== undefined && !hasChoices) error = 'Send checkbox selections as numbered choices.';
        else if (hasChoice ? hasChoices || hasText : !hasChoices && !hasText) error = 'Send one choice, a checkbox selection, or a typed answer.';
        if (error) ctx.done?.(error, info.id);
        else
          void feature.answer(info.id, msg.menu, { ...(hasChoice ? { choice: msg.choice } : {}), ...(hasChoices ? { choices: msg.choices } : {}), ...(hasText ? { text: msg.text } : {}) }).then(
            (why) => ctx.done?.(why, info.id),
            () => ctx.done?.('The office could not confirm the answer.', info.id),
          );
        break;
      }
      case 'worker.resume':
        ctx.warn(`☁ Checking ${info.name}'s session on Factory again`);
        feature.recheck(info.id);
        ctx.done?.(undefined, info.id);
        break;
      case 'term.input':
      case 'term.resize':
      case 'changes.unwatch':
        ctx.done?.(`${info.name} has no local terminal.`, info.id);
        break;
      default: {
        const error = cloudRefusal(info, msg.t);
        ctx.warn(error);
        ctx.done?.(error, info.id);
      }
    }
    return true;
  };
}

/** Why something the office does with a local worker isn't done to a cloud one. */
export function cloudRefusal(w: WorkerInfo, t: ClientMsg['t']): string {
  const where = w.cloud ? cloudBadge(w.cloud) : 'a Factory computer';
  if (t === 'worker.shoot') return `${w.name} works on ${where}: there's nobody really at this desk to shoot`;
  if (t === 'worker.pr' || t.startsWith('changes.')) return `${w.name} works on ${where}, not in a checkout on this machine: ask it to commit and open the pull request itself`;
  return `${w.name} works on ${where}: that only works for a worker on this machine`;
}
