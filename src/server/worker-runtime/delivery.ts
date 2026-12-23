import { policy } from './policy.js';
import type { WorkerInfo } from '../../shared/protocol.js';
import { withImages } from '../../shared/drops.js';
import { Engine } from '../rust-engine.js';
import { readDroidPending, showsAs } from '../../shared/droid-queue.js';
import { withoutReminders } from '../../shared/prompts.js';
import { clearDroidPendingAll, driveDroidQueueItem, resolveWorkerQueue, type QueuedMessageItem, type ResolvedQueueItem, type WorkerQueueState } from '../worker-queue.js';
import type { DropStore } from '../drops.js';
import { readDroidScreen, type DroidScreen } from '../droid-screen.js';
import { readSideChat } from '../../shared/thread-live.js';
import { sideQuestion } from '../../shared/slash-commands.js';
import { screenRows, type Worker } from './state.js';
import { HOOK_VERSION } from './hook-transport.js';
import { truncate } from './activity.js';
type DeliveryContext = {
  get(id: string): Worker | undefined;
  closing(): boolean;
  changing(id: string): boolean;
  persist(): void;
  update(worker: Worker): void;
  notePrompt(worker: Worker, text: string): void;
  onManualPrompt?(info: WorkerInfo): void;
  resume(id: string, text: string): string | undefined;
  drops: Pick<DropStore, 'adopt'>;
};
const terminal = new Engine('terminal');
type Submit = { keys: string; hold?: boolean; queued?: number; sent?: Worker['sentQueue'][number]; trim?: number };
type Interrupt = { active: boolean; interrupt: boolean; deadline: number };
export class WorkerDelivery {
  private queueIO(w: Worker) {
    const { term, pty } = w;
    return {
      current: () => !!pty && !!term && w.pty === pty && w.term === term && this.context.get(w.info.id) === w && !this.context.closing(),
      write: (d: string) => pty?.write(d),
      rows: () => (term ? screenRows(term) : undefined),
    };
  }
  private queueGuard(w: Worker) {
    return terminal.call<string | null>('effect.queueGuard', { kind: w.info.kind, name: w.info.name, remote: !!w.info.cloud || !!w.info.remote });
  }
  constructor(private context: DeliveryContext) {}
  private edit(w: Worker, op: 'cancel' | 'submit' | 'discard' | 'notice' | 'promote' | 'recover' | 'clear' | 'restore' | 'take', params: Record<string, unknown> = {}) {
    const effect = terminal.call<Pick<Worker, 'queued' | 'sentQueue' | 'sentQueueSeq'> & { outbox?: string[]; clear?: boolean; keys?: string; disarm?: boolean; delivered?: boolean }>('effect.edit', {
      op,
      queued: w.queued,
      seq: w.sentQueueSeq,
      sent: w.sentQueue,
      attached: !!w.pty && !!w.term,
      outbox: op === 'restore' || op === 'take' ? w.outbox : undefined,
      ...params,
    });
    w.queued = effect.queued;
    w.sentQueue = effect.sentQueue;
    w.sentQueueSeq = effect.sentQueueSeq;
    if (effect.outbox) {
      w.outbox = effect.outbox;
      if (effect.disarm) void (clearTimeout(w.outboxTimer), (w.outboxTimer = undefined));
      this.context.persist();
    }
    if (effect.keys) w.pty?.write(effect.keys);
    return effect;
  }
  private compose(text: string) {
    return terminal.call<{ text: string }>('effect.compose', { text }).text;
  }
  cancelTurn(id: string): boolean {
    const w = this.context.get(id);
    if (!w?.pty || !terminal.call<boolean>('effect.cancel', { attached: true, kind: w.info.kind, status: w.info.status, screen: this.turnScreen(id) })) return false;
    w.pty.write('\x1b');
    w.cancelAt = Date.now();
    return true;
  }
  turnScreen(id: string): DroidScreen | undefined {
    const w = this.context.get(id);
    return w?.term && w.info.kind === 'agent' ? readDroidScreen(screenRows(w.term)) : undefined;
  }
  private isAsking(w: Worker): boolean {
    return w.info.status === 'needs_input' || (!!w.term && w.info.kind === 'agent' && readDroidScreen(screenRows(w.term)) === 'asking');
  }
  private promptError(w: Worker, urgent: boolean, avoidMenu = false) {
    return policy.call<string | null>('prompt', {
      name: w.info.name,
      attached: !!w.pty,
      status: w.info.status,
      activity: w.info.activity,
      urgent,
      rewind: !!w.rewind,
      changing: this.context.changing(w.info.id),
      avoidMenu,
      asking: avoidMenu && this.isAsking(w),
    });
  }
  prompt(id: string, text: string, images?: readonly string[], queue = false, options?: { avoidMenu?: boolean; internal?: boolean }): string | undefined {
    const { avoidMenu = false, internal = false } = options ?? {};
    const w = this.context.get(id);
    if (!w) return 'No such worker';
    const error = this.promptError(w, false, avoidMenu);
    if (error) return error;
    if (!w.pty) return 'Worker is not running';
    const typed = this.compose(text);
    const clean = images?.length ? withImages(typed, this.context.drops.adopt(id, images)) : typed;
    if (!clean) return 'Empty prompt';
    if (!internal) {
      w.inputEpoch = (w.inputEpoch ?? 0) + 1;
      this.context.onManualPrompt?.(w.info);
    }
    const side = w.term && w.info.kind === 'agent' ? readSideChat(screenRows(w.term)) : undefined;
    const question = side ? sideQuestion(clean) : undefined;
    const plan = terminal.call<{ body: string; escape?: string; delay?: number; queued?: number; submit: string; queuedTurn: boolean; pendingGroup?: 'queued' | 'steering' }>('effect.prepare', {
      kind: w.info.kind,
      status: w.info.status,
      queue,
      queued: w.queued,
      background: w.backgroundAt !== undefined,
      side: !!side,
      question,
      body: clean,
    });
    if (plan.queued !== undefined) w.queued = plan.queued;
    const proc = w.pty;
    const paste = () => {
      if (w.pty === proc && this.context.get(id) === w) this.typeIn(w, plan.body, plan.submit, plan.queuedTurn, plan.pendingGroup, avoidMenu);
    };
    if (plan.escape) {
      proc.write(plan.escape);
      setTimeout(paste, plan.delay);
    } else paste();
    const shown = withoutReminders(typed) || 'See the attached images';
    return (w.info.activity = truncate(shown, 80)), this.context.notePrompt(w, shown), (w.info.lastInputAt = Date.now()), this.context.update(w), undefined;
  }
  private typeIn(w: Worker, text: string, submit = '\r', queued = false, pendingGroup?: 'steering' | 'queued', avoidMenu = false) {
    const proc = w.pty;
    if (!proc) return;
    const paste = terminal.call<{ keys: string; delay: number }>('effect.paste', { text });
    proc.write(paste.keys);
    const entry = {
      text,
      submit,
      queued,
      timer: setTimeout(() => {
        w.inFlight.delete(entry);
        const effect = terminal.call<Submit | null>('effect.submit', {
          current: this.context.get(w.info.id) === w && w.pty === proc && !this.context.closing(),
          asking: avoidMenu && this.isAsking(w),
          pending: entry.queued,
          queued: w.queued,
          group: pendingGroup,
          status: w.info.status,
          text: entry.text,
          submit: entry.submit,
          seq: w.sentQueueSeq,
          length: w.sentQueue.length,
          now: Date.now(),
        });
        if (!effect) return;
        if (effect.hold) {
          w.queued = effect.queued!;
          proc.write(effect.keys);
          w.outbox.push(entry.text);
          this.context.persist();
          return;
        }
        if (effect.sent) {
          w.sentQueueSeq = effect.sent.id;
          w.sentQueue.push(effect.sent);
          if (effect.trim) w.sentQueue.splice(0, effect.trim);
        }
        proc.write(effect.keys);
      }, paste.delay),
    };
    w.inFlight.add(entry);
  }
  private cancelInFlightQueued(w: Worker): boolean {
    const queued = [...w.inFlight].filter((entry) => entry.queued);
    for (const entry of queued) void (clearTimeout(entry.timer), w.inFlight.delete(entry));
    if (queued.length) this.edit(w, 'cancel', { count: queued.length });
    return queued.length > 0;
  }
  private resolvedQueue(w: Worker, now = Date.now()) {
    const res = resolveWorkerQueue({ outbox: w.outbox, sent: w.sentQueue, inFlight: [...w.inFlight].filter((f) => f.queued).map((f) => ({ text: f.text, queued: true })), rows: w.term ? screenRows(w.term) : undefined, now });
    return (w.sentQueue = res.keptSent), res;
  }
  queueState(id: string, now = Date.now()): WorkerQueueState | undefined {
    const w = this.context.get(id);
    if (w?.info.kind !== 'agent' || w.info.cloud || w.info.remote) return undefined;
    const { count, items, moreSteering, moreQueued } = this.resolvedQueue(w, now);
    return { count, items, moreSteering, moreQueued };
  }
  async urgentPrompt(id: string, text: string, images?: readonly string[]): Promise<{ error?: string; interrupted?: boolean }> {
    const w = this.context.get(id);
    if (!w) return { error: 'No such worker' };
    const refusal = this.promptError(w, true);
    if (refusal) return { error: refusal };
    if (!w.pty) {
      const typed = this.compose(text);
      const clean = images?.length ? withImages(typed, this.context.drops.adopt(id, images)) : typed;
      return !clean ? { error: 'Empty prompt' } : { error: this.context.resume(id, clean) };
    }
    const proc = w.pty;
    const plan = terminal.call<Interrupt>('effect.interrupt', { kind: w.info.kind, status: w.info.status, screen: this.turnScreen(id), activeTool: !!w.activeTool.size, now: Date.now() });
    const interrupted = plan.interrupt;
    if (plan.active) {
      this.cancelInFlightQueued(w);
      if (interrupted) {
        proc.write('\x1b');
        w.cancelAt = Date.now();
      }
      for (;;) {
        const effect = terminal.call<{ wait?: number; error?: string }>('effect.interrupted', {
          name: w.info.name,
          current: this.context.get(id) === w && w.pty === proc,
          status: w.info.status,
          screen: this.turnScreen(id),
          now: Date.now(),
          deadline: interrupted ? plan.deadline : undefined,
        });
        if (effect.error) return { error: effect.error };
        if (!effect.wait) break;
        await new Promise<void>((resolve) => setTimeout(resolve, effect.wait));
      }
    }
    const error = this.prompt(id, text, images, false);
    return { ...(error ? { error } : {}), ...(interrupted ? { interrupted: true } : {}) };
  }
  async clearQueue(id: string, index?: number): Promise<{ error?: string; cleared: QueuedMessageItem[]; remaining: WorkerQueueState }> {
    const empty: WorkerQueueState = { count: 0, items: [], moreSteering: 0, moreQueued: 0 };
    const w = this.context.get(id);
    if (!w) return { error: 'No such worker', cleared: [], remaining: empty };
    const guard = this.queueGuard(w);
    if (guard) return { error: guard, cleared: [], remaining: empty };
    const current = this.resolvedQueue(w);
    const plan = terminal.call<{ index: number } | { all: true } | { error: string }>('effect.clear', { name: w.info.name, index, count: current.resolved.length });
    if ('error' in plan) return { error: plan.error, cleared: [], remaining: this.queueState(id) ?? empty };
    if ('index' in plan) {
      const target = current.resolved[plan.index];
      const delErr = await this.deleteSingleQueueItem(w, target, current.droid?.items.length ?? 0);
      if (delErr) return { error: delErr, cleared: [], remaining: this.queueState(id) ?? empty };
      const { index: i, text, preview, moreLines, source, delivery } = target;
      return { cleared: [{ index: i, text, preview, moreLines, source, delivery }], remaining: this.queueState(id) ?? empty };
    }
    const cleared = [...current.items];
    this.cancelInFlightQueued(w);
    if (this.takeOutbox(w).length) this.context.persist();
    if (w.pty && w.term) await clearDroidPendingAll(this.queueIO(w));
    return this.edit(w, 'clear'), { cleared, remaining: this.queueState(id) ?? empty };
  }
  private async deleteSingleQueueItem(w: Worker, item: ResolvedQueueItem, droidTotal: number): Promise<string | undefined> {
    const plan = terminal.call<{ action: 'outbox'; index: number | null } | { action: 'flight'; index: number } | { action: 'drive'; index: number; group: 'queued' | 'steering' } | { action: 'discard' }>('effect.delete', {
      item,
      attached: !!w.pty && !!w.term,
      outbox: item.outboxIndex !== undefined ? w.outbox : undefined,
    });
    if (plan.action === 'outbox') {
      if (plan.index !== null) this.edit(w, 'take', { index: plan.index });
      return undefined;
    }
    if (plan.action === 'flight') {
      const entry = [...w.inFlight].filter((f) => f.queued)[plan.index];
      if (entry) {
        clearTimeout(entry.timer);
        w.inFlight.delete(entry);
        this.edit(w, 'cancel', { count: 1 });
      }
      return undefined;
    }
    if (plan.action === 'drive') {
      const ok = await driveDroidQueueItem(this.queueIO(w), plan.index, droidTotal, 'delete', { group: plan.group, text: item.text });
      if (!ok) return `Droid queue review did not open on ${w.info.name}; check its terminal before retrying`;
    }
    if (this.edit(w, 'discard', { item, droidTotal }).clear) await clearDroidPendingAll(this.queueIO(w));
    return undefined;
  }
  async promoteQueue(
    id: string,
    opts: { index?: number; all?: boolean; urgent?: boolean } = {},
  ): Promise<{ error?: string; promoted: QueuedMessageItem[]; delivery?: 'steering' | 'next_step' | 'interrupted' | 'sent' | 'already_delivered'; stillPending?: boolean; remaining: WorkerQueueState }> {
    const empty: WorkerQueueState = { count: 0, items: [], moreSteering: 0, moreQueued: 0 };
    const w = this.context.get(id);
    if (!w) return { error: 'No such worker', promoted: [], stillPending: false, remaining: empty };
    const guard = this.queueGuard(w);
    if (guard) return { error: guard, promoted: [], stillPending: false, remaining: empty };
    const failWithPending = (error: string, targets?: readonly string[]) => {
      const remaining = this.queueState(id) ?? empty;
      const result = terminal.call<{ error: string; stillPending: boolean }>('queue.failure', { remaining, targets, queued: w.queued, error });
      return { ...result, promoted: [], remaining };
    };
    const current = this.resolvedQueue(w);
    const plan = terminal.call<{ error: string; targets?: string[] } | { selected: number[]; urgent?: string }>('queue.plan', {
      items: current.items,
      name: w.info.name,
      status: w.info.status,
      activity: w.info.activity,
      all: opts.all,
      index: opts.index,
      urgent: opts.urgent,
    });
    if ('error' in plan) return failWithPending(plan.error, plan.targets);
    const targets = plan.selected.map((i) => current.resolved[i]);
    const plainItems = plan.selected.map((i) => current.items[i]);
    const targetTexts = targets.map((t) => t.text);
    if (plan.urgent) {
      const joined = plan.urgent;
      let droidCount = current.droid?.items.length ?? 0;
      const removedTexts: string[] = [];
      for (const item of [...targets].reverse()) {
        const delErr = await this.deleteSingleQueueItem(w, item, droidCount);
        if (delErr) {
          if (removedTexts.length) this.edit(w, 'restore', { texts: removedTexts, reverse: true });
          return failWithPending(delErr, targetTexts);
        }
        removedTexts.push(item.text);
        if (item.droidIndex !== undefined) droidCount = Math.max(0, droidCount - 1);
      }
      const sent = await this.urgentPrompt(id, joined);
      if (sent.error) return this.edit(w, 'restore', { texts: targetTexts }), failWithPending(sent.error, targetTexts);
      return { promoted: plainItems, delivery: sent.interrupted ? 'interrupted' : 'sent', stillPending: false, remaining: this.queueState(id) ?? empty };
    }
    const initialInFlight = [...w.inFlight].filter((f) => f.queued);
    let delivery: 'steering' | 'next_step' | 'sent' | 'already_delivered' = 'steering';
    for (const item of targets) {
      const effect = terminal.call<{ action: 'hold' | 'notice' | 'skip' } | { action: 'drive' | 'send' | 'submit'; index: number }>('queue.promote', {
        item,
        status: w.info.status,
        attached: !!w.pty && !!w.term,
        outbox: item.source === 'outbox' ? w.outbox : undefined,
      });
      if (effect.action === 'skip') continue;
      if (effect.action === 'hold') {
        delivery = 'next_step';
        continue;
      }
      if (effect.action === 'send') {
        const outIdx = effect.index;
        this.edit(w, 'take', { index: outIdx });
        const err = this.prompt(id, item.text, undefined, false);
        if (err) {
          this.edit(w, 'restore', { index: outIdx, texts: [item.text] });
          return failWithPending(err, targetTexts);
        }
        delivery = 'sent';
        continue;
      }
      if (effect.action === 'submit') {
        const entry = initialInFlight[effect.index];
        if (entry && w.inFlight.has(entry)) {
          void (clearTimeout(entry.timer), w.inFlight.delete(entry));
          this.edit(w, 'submit', { count: 1 });
        }
        delivery = 'steering';
        continue;
      }
      if (effect.action === 'drive') {
        const queuedBefore = w.queued;
        const statusBefore = w.info.status;
        const ok = await driveDroidQueueItem(this.queueIO(w), effect.index, current.droid?.items.length ?? 1, 'promote', { group: 'queued', text: item.text });
        if (!ok) {
          const afterRows = w.term ? screenRows(w.term) : undefined;
          const afterPending = afterRows ? readDroidPending(afterRows) : undefined;
          const afterScreen = afterRows ? readDroidScreen(afterRows) : undefined;
          const recovery = this.edit(w, 'recover', {
            item,
            now: Date.now(),
            after: {
              before: queuedBefore,
              wasWorking: statusBefore === 'working',
              status: w.info.status,
              screen: afterScreen,
              present: !!afterPending,
              review: !!afterPending?.reviewActive,
              matches: afterPending?.items.some((r) => showsAs(r, item.text)),
              more: afterPending?.moreQueued,
              held: w.outbox.includes(item.text),
            },
          });
          if (recovery.delivered) {
            delivery = 'already_delivered';
            continue;
          }
          return failWithPending(`Droid queue review did not open on ${w.info.name}; check its terminal before retrying`, targetTexts);
        }
        this.edit(w, 'promote', { item });
      } else {
        if (this.notice(id, item.text)) delivery = 'next_step';
        else {
          const err = this.prompt(id, item.text, undefined, false);
          if (err) return failWithPending(err, targetTexts);
          delivery = w.info.status === 'working' ? 'steering' : 'sent';
        }
        if (this.edit(w, 'notice', { item, droidTotal: current.droid?.items.length ?? 0 }).clear) await clearDroidPendingAll(this.queueIO(w));
      }
    }
    return { promoted: plainItems, delivery, stillPending: false, remaining: this.queueState(id) ?? empty };
  }
  sendLaunchPrompt(w: Worker) {
    const pending = w.launchPrompt;
    w.launchPrompt = undefined;
    if (!pending) return;
    if (w.pty) {
      void ((w.info.lastInputAt = Date.now()), this.typeIn(w, pending.text));
      if (w.outbox.length) this.flushOutbox(w);
    }
    this.context.persist();
  }
  notice(id: string, text: string, images?: readonly string[]): boolean {
    const w = this.context.get(id);
    const typed = this.compose(text);
    // A worker held only by background work has ended its turn: no next step would carry the notice.
    if (
      !w ||
      !policy.call<boolean>('notice', {
        kind: w.info.kind,
        status: w.info.status,
        attached: !!w.pty,
        content: !!typed || !!images?.length,
        background: w.backgroundAt !== undefined,
        blocked: w.bootBlocked,
        supported: w.hookVersion >= HOOK_VERSION,
      })
    )
      return false;
    const clean = images?.length ? withImages(typed, this.context.drops.adopt(id, images)) : typed;
    return !clean ? false : (this.edit(w, 'restore', { texts: [clean] }), true);
  }
  hold(id: string, text: string): string | undefined {
    const w = this.context.get(id);
    if (!w) return 'No such worker';
    const plan = terminal.call<{ error: string } | { text: string }>('effect.hold', { text, attached: !!w.pty });
    if ('error' in plan) return plan.error;
    this.edit(w, 'restore', { texts: [plan.text] });
    return undefined;
  }
  takeOutbox(w: Worker): string[] {
    void (clearTimeout(w.outboxTimer), (w.outboxTimer = undefined));
    const notes = w.outbox;
    return (w.outbox = []), notes;
  }
  flushOutbox(w: Worker) {
    void (clearTimeout(w.outboxTimer), (w.outboxTimer = undefined));
    const wait = policy.call<number | null>('flush', {
      waiting: !!w.outbox.length,
      launch: !!w.launchPrompt,
      current: !this.context.closing() && this.context.get(w.info.id) === w,
      attached: !!w.pty,
      rewind: !!w.rewind,
      changing: this.context.changing(w.info.id),
      status: w.info.status,
      lastInputAt: w.info.lastInputAt,
      now: Date.now(),
    });
    if (wait === null) return;
    if (wait > 0) {
      void ((w.outboxTimer = setTimeout(() => this.flushOutbox(w), wait)), w.outboxTimer.unref());
      return;
    }
    const notes = this.takeOutbox(w);
    void (this.prompt(w.info.id, notes.join('\n\n')), this.context.persist());
  }
}
