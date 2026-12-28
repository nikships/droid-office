import { randomBytes } from 'node:crypto';
import path from 'node:path';
import type { WorkerInfo } from '../../shared/protocol.js';
import { withImages } from '../../shared/drops.js';
import { CTRL_ENTER, wantsCsiEnter } from '../../shared/csi-enter.js';
import { CLEAR_DROID_QUEUE, clearDroidBox, droidBox, readDroidPending, showsAs } from '../../shared/droid-queue.js';
import { withoutReminders } from '../../shared/prompts.js';
import { clearDroidPendingAll, driveDroidQueueItem, resolveWorkerQueue, type QueuedMessageItem, type ResolvedQueueItem, type WorkerQueueState } from '../worker-queue.js';
import type { DropStore } from '../drops.js';
import { readDroidScreen, type DroidScreen } from '../droid-screen.js';
import { readSideChat } from '../../shared/thread-live.js';
import { sideQuestion } from '../../shared/slash-commands.js';
import { screenRows, type StoppedTurn, type Typing, type Worker } from './state.js';
import { accountFor, submittedIn, type Account, type GivenMessage, type Message, type Said } from './undelivered.js';
import { HOOK_VERSION } from './hook-transport.js';
import { truncate } from './activity.js';
type DeliveryContext = {
  get(id: string): Worker | undefined;
  closing(): boolean;
  changing(id: string): boolean;
  canDeliver?(id: string, text: string): boolean;
  direction?(id: string, text: string): void;
  persist(): void;
  update(worker: Worker): void;
  notePrompt(worker: Worker, text: string): void;
  onManualPrompt?(info: WorkerInfo): void;
  resume(id: string, text: string): string | undefined;
  drops: Pick<DropStore, 'adopt'>;
  /** Messages Droid never took now wait for a client. */
  returned?(info: WorkerInfo): void;
};
export type PromptOptions = { avoidMenu?: boolean; internal?: boolean; hint?: string; direction?: boolean };
const NOTICE_TYPING_MS = 5000;
const ENTER_DELAY_MS = 120;
/** A paste right behind an Enter can reach Droid in the same read. */
const TYPING_GAP_MS = 40;
/** How long Droid may take to rest after Escape: with messages to give back, and without. */
const STOP_WAIT_MS = 5000;
const REST_WAIT_MS = 1200;
/** Droid's box, its queue and the submit hook each catch up on their own once the turn has stopped. */
const SETTLE_MS = 800;
const CLEARED_MS = 1000;
/** How long a sent prompt may show without Droid starting on it. */
const SHOWN_MS = 5000;
const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
export class WorkerDelivery {
  constructor(private context: DeliveryContext) {}
  cancelTurn(id: string): boolean {
    const w = this.context.get(id);
    return !w?.pty || !w.term || w.info.kind !== 'agent' || w.info.status !== 'working' ? false : readDroidScreen(screenRows(w)) !== 'busy' ? false : (this.escape(w), true);
  }
  private escape(w: Worker) {
    void (w.pty?.write('\x1b'), (w.cancelAt = Date.now()));
  }
  /** Stops the turn. What Droid had not taken waits for a client in `returned`. A stop asked for while one runs joins it. */
  stopTurn(id: string): Promise<StoppedTurn> {
    const w = this.context.get(id);
    if (!w?.pty) return Promise.resolve({ error: `${w?.info.name ?? 'This worker'} is not running. Nothing was stopped.`, returned: [], kept: 0 });
    return (w.stopping ??= this.stop(w).finally(() => (w.stopping = undefined)));
  }
  private async stop(w: Worker): Promise<StoppedTurn> {
    const { back, kept } = await this.halt(w, () => (this.escape(w), (w.inputEpoch = (w.inputEpoch ?? 0) + 1), true));
    return { returned: this.keep(w, back), kept };
  }
  /** Presses Escape with nothing half typed, then takes back every message Droid had not taken. Prompts given meanwhile wait their turn. */
  private async halt(w: Worker, press: () => boolean): Promise<{ pressed: boolean; back: Message[]; kept: number }> {
    while (w.typingHeld) await pause(20);
    w.typingHeld = true;
    try {
      const untyped = this.withdraw(w, () => true);
      // An Escape between a paste and its Enter is lost.
      while (w.pty && w.inFlight.values().next().value?.pasted) await pause(20);
      while (w.pty && w.typedAt !== undefined && Date.now() - w.typedAt < ENTER_DELAY_MS) await pause(20);
      this.resolvedQueue(w);
      const shown = new Set(w.sentQueue.map((sent) => sent.id));
      if (!press()) return { pressed: false, back: untyped, kept: 0 };
      const { back, kept } = await this.takeBack(w, shown);
      return { pressed: true, back: [...back, ...untyped], kept };
    } finally {
      w.typingHeld = false;
      this.typeNext(w);
    }
  }
  /**
   * After a stop Droid puts the steers it still held in its input box and keeps the queued messages, which it never sends.
   * Takes both back, each only when the office can answer for everything in it. `shown`: what Droid's queue held before the stop.
   */
  private async takeBack(w: Worker, shown: ReadonlySet<number>): Promise<{ back: Message[]; kept: number }> {
    const rested = Date.now() + (w.given.length ? STOP_WAIT_MS : REST_WAIT_MS);
    for (let screen = this.turnScreen(w.info.id); screen !== 'idle'; screen = this.turnScreen(w.info.id)) {
      if (!w.pty || !w.term || screen === 'asking') return { back: [], kept: 0 };
      if (Date.now() > rested) return { back: [], kept: w.given.length };
      await pause(20);
    }
    const settled = Date.now() + SETTLE_MS;
    let held: Account | undefined;
    for (;;) {
      if (!w.pty || !w.term) return { back: [], kept: 0 };
      held = accountFor(screenRows(w), w.given);
      const { box, queue } = held ?? {};
      if (queue && box && box !== 'other' && w.given.every((message) => queue.includes(message) || (box !== 'empty' && box.includes(message)))) break;
      if (Date.now() > settled) break;
      await pause(25);
    }
    const back = new Set<GivenMessage>();
    if (held?.queue?.length && (await this.emptied(w, CLEAR_DROID_QUEUE, () => !this.queueRows(w)))) for (const message of held.queue) back.add(message);
    if (held && Array.isArray(held.box) && (await this.emptied(w, clearDroidBox(held.box.map((message) => message.typed).join('\n\n')), () => droidBox(screenRows(w))?.text === ''))) for (const message of held.box) back.add(message);
    // Shown as waiting a moment ago, submitted by no hook, and nowhere on the screen: Droid dropped it.
    if (held?.queue && held.box !== 'other' && w.hookVersion >= HOOK_VERSION)
      for (const message of w.given) if (shown.has(message.id) && !held.queue.includes(message) && !(held.box !== 'empty' && held.box.includes(message))) back.add(message);
    const returned = w.given.filter((message) => back.has(message));
    const inDoubt = held?.box === 'other' ? w.given.filter((message) => shown.has(message.id) && !back.has(message) && !held.queue?.includes(message)).length : 0;
    const kept = this.queueRows(w) + inDoubt;
    void ((w.given = kept ? w.given.filter((message) => !back.has(message)) : []), (w.sentQueue = []), (w.queued = 0));
    return { back: returned, kept };
  }
  private queueRows(w: Worker): number {
    const pending = w.term ? readDroidPending(screenRows(w), true) : undefined;
    return pending ? pending.items.length + pending.moreSteering + pending.moreQueued : 0;
  }
  private async emptied(w: Worker, keys: string, empty: () => boolean): Promise<boolean> {
    w.pty?.write(keys);
    for (const until = Date.now() + CLEARED_MS; Date.now() < until; await pause(20)) {
      if (!w.pty || !w.term) return false;
      if (empty()) return true;
    }
    return false;
  }
  /** Holds messages for this worker's draft. The office's own notes have no sender to go back to. */
  private keep(w: Worker, messages: readonly Message[]) {
    const items = messages.flatMap(({ said }) => said.map((one) => ({ id: randomBytes(8).toString('hex'), ...one })));
    if (items.length) void (w.returned.push(...items), this.context.persist(), this.context.returned?.(w.info));
    return items;
  }
  /** Droid submitted this prompt, so the messages in it are no longer waiting. */
  submitted(w: Worker, prompt: string) {
    const taken = new Set(submittedIn(prompt, w.given));
    if (!taken.size) return;
    for (const message of taken) if (message.group === 'queued') this.shiftQueue(w, message.queuePosition);
    w.given = w.given.filter((message) => !taken.has(message));
    for (const message of taken) this.delivered(w, message);
    const ids = new Set([...taken].map((message) => message.id));
    w.queued = Math.max(0, w.queued - [...taken].filter((message) => message.group === 'queued').length);
    w.sentQueue = w.sentQueue.filter((sent) => !ids.has(sent.id));
  }
  private delivered(w: Worker, message: Message) {
    for (const text of message.directions ?? []) this.context.direction?.(w.info.id, text);
  }
  // Raw terminal Ctrl+Enter takes a slot too, but has no message in given.
  private shiftQueue(w: Worker, position: number | undefined) {
    if (position === undefined) return;
    for (const message of w.given) if (message.queuePosition && message.queuePosition > position) message.queuePosition--;
  }
  /** Ctrl+Enter starts the next turn at Stop without a UserPromptSubmit hook. */
  advanceQueue(w: Worker) {
    const next = w.given.find((message) => message.group === 'queued' && message.queuePosition === 1);
    this.shiftQueue(w, 1);
    if (!next) return;
    this.release(w, next.id);
    this.delivered(w, next);
  }
  turnScreen(id: string): DroidScreen | undefined {
    const w = this.context.get(id);
    return w?.term && w.info.kind === 'agent' ? readDroidScreen(screenRows(w)) : undefined;
  }
  private isAsking(w: Worker): boolean {
    return w.info.status === 'needs_input' || (!!w.term && w.info.kind === 'agent' && readDroidScreen(screenRows(w)) === 'asking');
  }
  /** `hint`: a note for Droid that is not part of what the sender wrote. */
  prompt(id: string, text: string, images?: readonly string[], queue = false, options: PromptOptions = {}): string | undefined {
    const w = this.context.get(id);
    if (!w) return 'No such worker';
    const refused = this.refusal(w, options.avoidMenu);
    if (refused) return refused;
    const message = this.compose(w, text, images, options);
    if (message && options.direction) message.directions = [text];
    return message ? this.give(w, message, queue, options) : 'Empty prompt';
  }
  private refusal(w: Worker, avoidMenu = false): string | undefined {
    if (!w.pty) return 'Worker is not running';
    if (w.rewind) return `${w.info.name} is rewinding its conversation`;
    if (this.context.changing(w.info.id)) return `${w.info.name} is changing a setting. Try again in a moment.`;
    return avoidMenu && this.isAsking(w) ? `${w.info.name} is waiting on an answer in its own terminal. Nothing was sent.` : undefined;
  }
  private compose(w: Worker, text: string, images: readonly string[] | undefined, { internal = false, hint }: PromptOptions = {}): Message | undefined {
    const words = text.replace(/\r\n?/g, '\n').trim();
    const files = images?.length ? this.context.drops.adopt(w.info.id, images) : [];
    if (!words && !files.length) return undefined;
    return { typed: withImages(hint ? `${words}\n\n${hint}` : words, files), said: internal ? [] : [{ text: words, ...(files.length ? { files: files.map((file) => path.basename(file)) } : {}) }] };
  }
  private give(w: Worker, message: Message, queue: boolean, { avoidMenu = false, internal = false }: PromptOptions): undefined {
    if (!internal) {
      w.inputEpoch = (w.inputEpoch ?? 0) + 1;
      this.context.onManualPrompt?.(w.info);
    }
    this.recoverBox(w);
    const { typed } = message;
    const side = w.term && w.info.kind === 'agent' ? readSideChat(screenRows(w)) : undefined;
    const question = side ? sideQuestion(typed) : undefined;
    if (question) this.typeIn(w, { ...message, typed: question }, { avoidMenu });
    else {
      const ctrlEnter = queue && wantsCsiEnter(w.info.kind);
      const queued = ctrlEnter && w.info.status === 'working';
      const group = w.info.kind === 'agent' && w.info.status === 'working' && w.backgroundAt === undefined ? (queued ? 'queued' : 'steering') : undefined;
      if (queued) w.queued++;
      if (!side && !group && !internal) this.showAtOnce(w, message);
      const how = { submit: ctrlEnter ? CTRL_ENTER : '\r', queued, group, avoidMenu } as const;
      if (side) void (w.pty?.write('\x1b'), setTimeout(() => this.typeIn(w, message, how), 150));
      else this.typeIn(w, message, how);
    }
    const shown =
      withoutReminders(
        message.said
          .map((one) => one.text)
          .filter(Boolean)
          .join('\n\n') || (message.said.length ? '' : typed),
      ) || 'See the attached images';
    return (w.info.activity = truncate(shown, 80)), this.context.notePrompt(w, shown), (w.info.lastInputAt = Date.now()), this.context.update(w), undefined;
  }
  /** Droid takes a moment to record what starts its next turn. Until then the Thread shows it as it was sent. */
  private showAtOnce(w: Worker, { said }: Message) {
    const [one, ...others] = said;
    const rests = w.info.status === 'done' || w.info.status === 'idle';
    if (w.info.kind !== 'agent' || !rests || !one?.text || one.files || others.length || /^[/!]/.test(one.text)) return;
    const opening = { text: one.text, at: Date.now() };
    w.opening = opening;
    const giveUp = () => {
      if (w.opening !== opening || (w.info.status !== 'done' && w.info.status !== 'idle')) return;
      void ((w.opening = undefined), this.context.update(w));
    };
    setTimeout(giveUp, SHOWN_MS).unref();
  }
  /** A turn stopped with Escape in the terminal leaves its steers in Droid's input box, where the next prompt would join them. */
  private recoverBox(w: Worker) {
    if (!w.given.length || w.typingHeld || !w.term || this.turnScreen(w.info.id) !== 'idle') return;
    const box = accountFor(screenRows(w), w.given)?.box;
    if (!Array.isArray(box)) return;
    w.pty?.write(clearDroidBox(box.map((message) => message.typed).join('\n\n')));
    w.given = w.given.filter((message) => !box.includes(message));
    this.keep(w, box);
  }
  private typeIn(w: Worker, message: Message, how: { submit?: string; queued?: boolean; group?: Typing['group']; avoidMenu?: boolean } = {}) {
    w.inFlight.add({ text: message.typed, message, submit: how.submit ?? '\r', queued: how.queued ?? false, group: how.group, avoidMenu: how.avoidMenu ?? false });
    this.typeNext(w);
  }
  /** Types one message at a time: pastes that overtake each other's Enter reach Droid as one message. */
  private typeNext(w: Worker, rested = false) {
    const next = w.inFlight.values().next().value;
    if (!next || next.timer || w.typingHeld) return;
    if (!rested && Date.now() - (w.typedAt ?? 0) < TYPING_GAP_MS) {
      next.timer = setTimeout(() => void ((next.timer = undefined), this.typeNext(w, true)), TYPING_GAP_MS);
      return;
    }
    void (w.pty?.write(`\x1b[200~${next.text}\x1b[201~`), (next.pasted = true), (next.timer = setTimeout(() => void (this.submit(w, next), this.typeNext(w)), ENTER_DELAY_MS)));
  }
  private submit(w: Worker, entry: Typing) {
    w.inFlight.delete(entry);
    // A pause can invalidate just one note between a batched paste and its Enter.
    const notes = entry.message.outboxNotes ?? [entry.text];
    const valid = notes.filter((text) => this.context.canDeliver?.(w.info.id, text) !== false);
    if (valid.length !== notes.length) {
      w.pty?.write(clearDroidBox(entry.text));
      if (entry.queued && w.queued > 0) w.queued--;
      if (valid.length) void (w.outbox.unshift(...valid), this.context.persist(), this.flushOutbox(w));
      return;
    }
    if (entry.avoidMenu && this.isAsking(w)) {
      if (entry.queued && w.queued > 0) w.queued--;
      // Clear the pasted draft instead of submitting a menu that opened before its Enter, and hold the message for after it closes.
      void (w.pty?.write(clearDroidBox(entry.text)), w.outbox.push(entry.text), this.context.persist());
      return;
    }
    const deferred = entry.group === 'queued' && w.info.status === 'working';
    if (entry.group && w.info.status === 'working') {
      const id = ++w.sentQueueSeq;
      w.sentQueue.push({ id, text: entry.text, group: entry.group, at: Date.now() });
      if (w.sentQueue.length > 32) w.sentQueue.splice(0, w.sentQueue.length - 32);
      const queuePosition = deferred ? Math.max(1, w.queued - [...w.inFlight].filter((other) => other.queued).length) : undefined;
      w.given.push({ ...entry.message, id, group: entry.group, queuePosition, directions: deferred ? entry.message.directions : undefined });
    }
    void (w.pty?.write(entry.submit), (w.typedAt = Date.now()));
    if (!deferred) this.delivered(w, entry.message);
    else if (entry.message.directions) this.context.persist();
  }
  /** Takes messages out before Droid has them: untyped ones (`which` picks), and with `pasted` the one waiting for its Enter too. */
  private withdraw(w: Worker, which: (entry: Typing) => boolean, pasted = false): Message[] {
    const out: Message[] = [];
    for (const entry of [...w.inFlight]) {
      if ((entry.pasted && !pasted) || !which(entry)) continue;
      void (clearTimeout(entry.timer), w.inFlight.delete(entry), out.push(entry.message));
      if (entry.queued && w.queued > 0) w.queued--;
      if (entry.pasted) w.pty?.write(clearDroidBox(entry.text));
    }
    this.typeNext(w);
    return out;
  }
  private resolvedQueue(w: Worker, now = Date.now()) {
    const res = resolveWorkerQueue({ outbox: w.outbox, sent: w.sentQueue, inFlight: [...w.inFlight].filter((f) => f.queued).map((f) => ({ text: f.text, queued: true })), rows: w.term ? screenRows(w) : undefined, now });
    w.sentQueue = res.keptSent;
    // Droid's own queue review can turn a queued message into a steer.
    for (const { id, group } of w.sentQueue) for (const message of w.given) if (message.id === id) message.group = group;
    return res;
  }
  queueState(id: string, now = Date.now()): WorkerQueueState | undefined {
    const w = this.context.get(id);
    if (w?.info.kind !== 'agent' || w.info.cloud || w.info.remote) return undefined;
    const { count, items, moreSteering, moreQueued } = this.resolvedQueue(w, now);
    return { count, items, moreSteering, moreQueued };
  }
  urgentPrompt(id: string, text: string, images?: readonly string[], direction = false): Promise<{ error?: string; interrupted?: boolean }> {
    return this.urgent(id, (w) => {
      const message = this.compose(w, text, images);
      if (message && direction) message.directions = [text];
      return message;
    });
  }
  private async urgent(id: string, compose: (w: Worker) => Message | undefined): Promise<{ error?: string; interrupted?: boolean }> {
    const w = this.context.get(id);
    if (!w) return { error: 'No such worker' };
    if (w.rewind) return { error: `${w.info.name} is rewinding its conversation` };
    if (this.context.changing(id)) return { error: `${w.info.name} is changing a setting. Try again in a moment.` };
    if (w.info.status === 'starting') return { error: `${w.info.name} is still starting up: try again in a few seconds` };
    if (w.info.status === 'needs_input') return { error: `${w.info.name} is waiting on an answer in its own terminal (${w.info.activity ?? 'a prompt'}): someone has to answer it there` };
    const message = compose(w);
    if (!message) return { error: 'Empty prompt' };
    if (!w.pty) {
      const error = this.context.resume(id, message.typed);
      if (!error) this.delivered(w, message);
      return { error };
    }
    let interrupted = false;
    let back: Message[] = [];
    if (w.info.kind === 'agent' && w.info.status === 'working') {
      ({ pressed: interrupted, back } = await this.halt(w, () => this.cancelTurn(id) || this.escapeTool(w)));
      const error = this.turnScreen(id) === 'asking' || this.isAsking(w) ? `${w.info.name} opened an interactive prompt while stopping; check its terminal before sending` : this.refusal(w);
      if (error) return this.keep(w, back), { error, ...(interrupted ? { interrupted: true } : {}) };
    }
    const all = [...back, message];
    this.give(w, { typed: all.map((one) => one.typed).join('\n\n'), said: all.flatMap((one) => one.said), directions: all.flatMap((one) => one.directions ?? []) }, false, {});
    return interrupted ? { interrupted: true } : {};
  }
  /** A tool can hide the busy line, so an active call is stopped unless the screen shows a menu or a turn at rest. */
  private escapeTool(w: Worker): boolean {
    const screen = this.turnScreen(w.info.id);
    return !w.activeTool.size || w.info.status === 'needs_input' || screen === 'idle' || screen === 'asking' ? false : (this.escape(w), true);
  }
  async clearQueue(id: string, index?: number): Promise<{ error?: string; cleared: QueuedMessageItem[]; remaining: WorkerQueueState }> {
    const empty: WorkerQueueState = { count: 0, items: [], moreSteering: 0, moreQueued: 0 };
    const w = this.context.get(id);
    if (!w) return { error: 'No such worker', cleared: [], remaining: empty };
    if (w.info.kind === 'shell') return { error: `${w.info.name} is a shell: shells have no Droid message queue`, cleared: [], remaining: empty };
    if (w.info.cloud || w.info.remote) return { error: `${w.info.name} runs remotely and has no local message queue`, cleared: [], remaining: empty };
    const current = this.resolvedQueue(w);
    if (index !== undefined) {
      if (!current.resolved.length) return { error: `${w.info.name} has no queued messages to clear`, cleared: [], remaining: this.queueState(id) ?? empty };
      const target = current.resolved[index - 1];
      if (!target) return { error: `No queued message #${index} on ${w.info.name} (queue has ${current.resolved.length})`, cleared: [], remaining: this.queueState(id) ?? empty };
      const delErr = await this.deleteSingleQueueItem(w, target, current.droid?.items.length ?? 0);
      if (delErr) return { error: delErr, cleared: [], remaining: this.queueState(id) ?? empty };
      const { index: i, text, preview, moreLines, source, delivery } = target;
      return { cleared: [{ index: i, text, preview, moreLines, source, delivery }], remaining: this.queueState(id) ?? empty };
    }
    const cleared = [...current.items];
    this.withdraw(w, (entry) => entry.queued, true);
    if (this.takeOutbox(w).length) this.context.persist();
    if (w.pty && w.term) await clearDroidPendingAll({ write: (d) => w.pty?.write(d), rows: () => (w.term ? screenRows(w) : undefined) });
    return (w.queued = 0), (w.sentQueue = []), (w.given = []), this.context.persist(), { cleared, remaining: this.queueState(id) ?? empty };
  }
  private async deleteSingleQueueItem(w: Worker, item: ResolvedQueueItem, droidTotal: number): Promise<string | undefined> {
    if (item.outboxIndex !== undefined) {
      w.outbox.splice(item.outboxIndex, 1);
      if (!w.outbox.length) void (clearTimeout(w.outboxTimer), (w.outboxTimer = undefined));
      return this.context.persist(), undefined;
    }
    if (item.inFlightIndex !== undefined) {
      const queuedEntries = [...w.inFlight].filter((f) => f.queued);
      const entry = queuedEntries[item.inFlightIndex];
      this.withdraw(w, (one) => one === entry, true);
      return undefined;
    }
    if (item.droidIndex !== undefined && w.pty && w.term) {
      const ok = await driveDroidQueueItem({ write: (d) => w.pty?.write(d), rows: () => (w.term ? screenRows(w) : undefined) }, item.droidIndex, droidTotal, 'delete', {
        group: item.delivery === 'after_turn' ? 'queued' : 'steering',
        text: item.text,
      });
      if (!ok) return `Droid queue review did not open on ${w.info.name}; check its terminal before retrying`;
    }
    if (item.delivery === 'after_turn') this.removeQueued(w, item);
    if (item.sentId !== undefined) {
      this.release(w, item.sentId);
      this.context.persist();
      if (item.droidIndex === undefined && !w.sentQueue.length && !droidTotal && w.pty && w.term) await clearDroidPendingAll({ write: (d) => w.pty?.write(d), rows: () => (w.term ? screenRows(w) : undefined) });
    }
    return undefined;
  }
  private removeQueued(w: Worker, item: ResolvedQueueItem) {
    if (w.queued > 0) w.queued--;
    this.shiftQueue(w, item.queuePosition ?? w.given.find((m) => m.id === item.sentId)?.queuePosition);
    if (item.sentId === undefined) this.context.persist();
  }
  private release(w: Worker, id: number) {
    void ((w.sentQueue = w.sentQueue.filter((sent) => sent.id !== id)), (w.given = w.given.filter((message) => message.id !== id)));
  }
  private deliveredFromQueue(w: Worker, id: number) {
    const given = w.given.find((message) => message.id === id);
    this.release(w, id);
    if (given) this.delivered(w, given);
    this.context.persist();
  }
  async promoteQueue(
    id: string,
    opts: { index?: number; all?: boolean; urgent?: boolean } = {},
  ): Promise<{ error?: string; promoted: QueuedMessageItem[]; delivery?: 'steering' | 'next_step' | 'interrupted' | 'sent' | 'already_delivered'; stillPending?: boolean; remaining: WorkerQueueState }> {
    const empty: WorkerQueueState = { count: 0, items: [], moreSteering: 0, moreQueued: 0 };
    const w = this.context.get(id);
    if (!w) return { error: 'No such worker', promoted: [], stillPending: false, remaining: empty };
    if (w.info.kind === 'shell') return { error: `${w.info.name} is a shell: shells have no Droid message queue`, promoted: [], stillPending: false, remaining: empty };
    if (w.info.cloud || w.info.remote) return { error: `${w.info.name} runs remotely and has no local message queue`, promoted: [], stillPending: false, remaining: empty };
    const slotLabel = (d: QueuedMessageItem['delivery']) => (d === 'after_turn' ? 'after turn' : d === 'steering' ? 'mid-turn steer' : 'next step');
    const failWithPending = (baseError: string, targetTexts?: readonly string[]) => {
      const remaining = this.queueState(id) ?? empty;
      const matched = targetTexts?.length ? remaining.items.filter((it) => targetTexts.some((t) => it.text === t || showsAs({ text: it.text, cut: it.preview, more: it.moreLines }, t))) : remaining.items;
      const stillPending = targetTexts?.length ? matched.length > 0 || (remaining.moreQueued + remaining.moreSteering > 0 && w.queued > 0) : remaining.count > 0;
      let suffix: string;
      if (stillPending)
        if (matched.length === 1) suffix = `Message is still pending in queue (#${matched[0].index} [${slotLabel(matched[0].delivery)}]; ${remaining.count} pending).`;
        else if (matched.length > 1) suffix = `${matched.length} targeted messages are still pending in queue (${remaining.count} pending).`;
        else suffix = `Queue still has ${remaining.count} pending message${remaining.count === 1 ? '' : 's'}.`;
      else if (remaining.count > 0) suffix = `Targeted message is no longer pending in queue (${remaining.count} other message${remaining.count === 1 ? '' : 's'} pending).`;
      else suffix = 'No messages are pending in the queue.';
      return { error: `${baseError.replace(/\.$/, '')}. ${suffix}`, promoted: [], stillPending, remaining };
    };
    if (w.info.status === 'starting') return failWithPending(`${w.info.name} is still starting up: try again in a few seconds`);
    if (w.info.status === 'needs_input') return failWithPending(`${w.info.name} is waiting on an answer in its own terminal (${w.info.activity ?? 'a prompt'}): someone has to answer it there`);
    const current = this.resolvedQueue(w);
    if (!current.resolved.length) return failWithPending(`${w.info.name} has no queued messages to promote`, []);
    let targets: ResolvedQueueItem[];
    if (opts.index !== undefined) {
      const picked = current.resolved[opts.index - 1];
      if (!picked) return failWithPending(`No queued message #${opts.index} on ${w.info.name} (queue has ${current.resolved.length})`, []);
      targets = [picked];
    } else if (opts.all) {
      targets = opts.urgent ? [...current.resolved] : current.resolved.filter((it) => it.delivery === 'after_turn' || (it.source === 'outbox' && w.info.status !== 'working'));
      if (!targets.length) targets = [...current.resolved];
    } else {
      const firstAfterTurn = current.resolved.find((it) => it.delivery === 'after_turn');
      targets = [firstAfterTurn ?? current.resolved[0]];
    }
    const plainItems = targets.map(({ index: i, text, preview, moreLines, source, delivery }) => ({ index: i, text, preview, moreLines, source, delivery }));
    const targetTexts = targets.map((t) => t.text);
    if (opts.urgent) {
      const previewTarget = targets.find((t) => t.preview);
      if (previewTarget)
        return failWithPending(`Queued message #${previewTarget.index} was typed directly in the terminal and only its truncated preview is visible; promote without urgent first or re-send full text with urgent: true`, targetTexts);
      const joined = targetTexts.join('\n\n');
      if (!joined.trim()) return failWithPending('Empty prompt', targetTexts);
      const said = targets.flatMap((item): Said[] => w.given.find((message) => message.id === item.sentId)?.said ?? [{ text: item.text }]);
      const inFlight = [...w.inFlight].filter((entry) => entry.queued);
      const directions = targets.flatMap((item) => (item.inFlightIndex === undefined ? w.given.find((m) => m.id === item.sentId) : inFlight[item.inFlightIndex]?.message)?.directions ?? []);
      let droidCount = current.droid?.items.length ?? 0;
      const removedTexts: string[] = [];
      for (const item of [...targets].reverse()) {
        const delErr = await this.deleteSingleQueueItem(w, item, droidCount);
        if (delErr) {
          if (removedTexts.length) void (w.outbox.push(...removedTexts.reverse()), this.context.persist());
          return failWithPending(delErr, targetTexts);
        }
        removedTexts.push(item.text);
        if (item.droidIndex !== undefined) droidCount = Math.max(0, droidCount - 1);
      }
      const sent = await this.urgent(id, () => ({ typed: joined, said, directions }));
      if (sent.error) return w.outbox.push(...targetTexts), this.context.persist(), failWithPending(sent.error, targetTexts);
      return { promoted: plainItems, delivery: sent.interrupted ? 'interrupted' : 'sent', stillPending: false, remaining: this.queueState(id) ?? empty };
    }
    const initialInFlight = [...w.inFlight].filter((f) => f.queued);
    let delivery: 'steering' | 'next_step' | 'sent' | 'already_delivered' = 'steering';
    for (const item of targets) {
      if (item.source === 'outbox') {
        if (w.info.status === 'done' || w.info.status === 'idle') {
          const outIdx = item.outboxIndex !== undefined && item.outboxIndex >= 0 && item.outboxIndex < w.outbox.length && w.outbox[item.outboxIndex] === item.text ? item.outboxIndex : w.outbox.indexOf(item.text);
          if (outIdx >= 0) w.outbox.splice(outIdx, 1);
          if (!w.outbox.length) void (clearTimeout(w.outboxTimer), (w.outboxTimer = undefined));
          this.context.persist();
          const err = this.prompt(id, item.text, undefined, false);
          if (err) {
            const restoreIdx = outIdx >= 0 && outIdx <= w.outbox.length ? outIdx : w.outbox.length;
            return w.outbox.splice(restoreIdx, 0, item.text), this.context.persist(), failWithPending(err, targetTexts);
          }
          delivery = 'sent';
        } else delivery = 'next_step';
        continue;
      }
      if (item.inFlightIndex !== undefined) {
        const entry = initialInFlight[item.inFlightIndex];
        if (entry && w.inFlight.has(entry)) {
          void ((entry.submit = '\r'), (entry.queued = false), (entry.group = 'steering'));
          if (w.queued > 0) w.queued--;
        }
        delivery = 'steering';
        continue;
      }
      if (item.delivery === 'after_turn')
        if (item.droidIndex !== undefined && w.pty && w.term) {
          const queuedBefore = w.queued;
          const statusBefore = w.info.status;
          const ok = await driveDroidQueueItem({ write: (d) => w.pty?.write(d), rows: () => (w.term ? screenRows(w) : undefined) }, item.droidIndex, current.droid?.items.length ?? 1, 'promote', { group: 'queued', text: item.text });
          if (!ok) {
            const drainedByHook = w.queued < queuedBefore;
            const afterRows = w.term ? screenRows(w) : undefined;
            const afterPending = afterRows ? readDroidPending(afterRows) : undefined;
            const afterScreen = afterRows ? readDroidScreen(afterRows) : undefined;
            const turnEndedCleanly = statusBefore === 'working' && (w.info.status === 'done' || w.info.status === 'idle' || afterScreen === 'idle');
            const goneFromScreen = afterPending !== undefined && !afterPending.reviewActive && !afterPending.items.some((r) => showsAs(r, item.text)) && afterPending.moreQueued === 0;
            if ((drainedByHook || turnEndedCleanly) && goneFromScreen && !w.outbox.includes(item.text)) {
              if (turnEndedCleanly && !drainedByHook) this.removeQueued(w, item);
              if (item.sentId !== undefined) this.deliveredFromQueue(w, item.sentId);
              delivery = 'already_delivered';
              continue;
            }
            if (item.sentId !== undefined) {
              const sentEntry = w.sentQueue.find((s) => s.id === item.sentId);
              if (sentEntry && w.info.status === 'working' && w.queued >= queuedBefore) void ((sentEntry.seen = undefined), (sentEntry.at = Date.now()));
            } else if (!item.preview && afterPending === undefined && w.info.status === 'working') w.sentQueue.push({ id: ++w.sentQueueSeq, text: item.text, group: 'queued', at: Date.now() });
            return failWithPending(`Droid queue review did not open on ${w.info.name}; check its terminal before retrying`, targetTexts);
          }
          this.removeQueued(w, item);
          if (item.sentId !== undefined) {
            const sentEntry = w.sentQueue.find((s) => s.id === item.sentId);
            if (sentEntry) sentEntry.group = 'steering';
            // Droid puts it behind the steers it already holds.
            const given = w.given.find((message) => message.id === item.sentId);
            if (given) {
              w.given = [...w.given.filter((message) => message !== given), { ...given, group: 'steering', directions: undefined }];
              this.delivered(w, given);
              this.context.persist();
            }
          }
        } else {
          if (this.notice(id, item.text)) delivery = 'next_step';
          else {
            const err = this.prompt(id, item.text, undefined, false);
            if (err) return failWithPending(err, targetTexts);
            delivery = w.info.status === 'working' ? 'steering' : 'sent';
          }
          this.removeQueued(w, item);
          if (item.sentId !== undefined) {
            this.deliveredFromQueue(w, item.sentId);
            if (!w.sentQueue.length && !(current.droid?.items.length ?? 0) && w.pty && w.term) await clearDroidPendingAll({ write: (d) => w.pty?.write(d), rows: () => (w.term ? screenRows(w) : undefined) });
          }
        }
    }
    return { promoted: plainItems, delivery, stillPending: false, remaining: this.queueState(id) ?? empty };
  }
  sendLaunchPrompt(w: Worker) {
    const pending = w.launchPrompt;
    w.launchPrompt = undefined;
    if (!pending) return;
    if (this.context.canDeliver?.(w.info.id, pending.text) === false) {
      w.opening = undefined;
      w.info.status = 'idle';
      this.context.update(w);
      this.context.persist();
      this.flushOutbox(w);
      return;
    }
    if (w.pty) {
      void ((w.info.lastInputAt = Date.now()), this.typeIn(w, { typed: pending.text, said: [{ text: pending.text }] }));
      if (w.outbox.length) this.flushOutbox(w);
    }
    this.context.persist();
  }
  notice(id: string, text: string, images?: readonly string[]): boolean {
    const w = this.context.get(id);
    const typed = text.replace(/\r\n?/g, '\n').trim();
    // A worker held only by background work has ended its turn: no next step would carry the notice.
    if (!w?.pty || (!typed && !images?.length) || w.info.kind !== 'agent' || w.info.status !== 'working' || w.backgroundAt !== undefined || w.bootBlocked || w.hookVersion < HOOK_VERSION) return false;
    const clean = images?.length ? withImages(typed, this.context.drops.adopt(id, images)) : typed;
    return !clean ? false : (w.outbox.push(clean), this.context.persist(), true);
  }
  hold(id: string, text: string): string | undefined {
    const w = this.context.get(id);
    if (!w) return 'No such worker';
    // During fresh session provisioning the launch has started but the PTY is not attached yet.
    if (!w.pty && !w.provisioning) return 'Worker is not running';
    const clean = text.replace(/\r\n?/g, '\n').trim();
    return !clean ? 'Empty prompt' : (w.outbox.push(clean), this.context.persist(), undefined);
  }
  takeOutbox(w: Worker): string[] {
    void (clearTimeout(w.outboxTimer), (w.outboxTimer = undefined));
    const notes = w.outbox;
    w.outbox = [];
    return notes.filter((text) => this.context.canDeliver?.(w.info.id, text) !== false);
  }
  flushOutbox(w: Worker) {
    void (clearTimeout(w.outboxTimer), (w.outboxTimer = undefined));
    if (!w.outbox.length || w.launchPrompt || this.context.closing() || this.context.get(w.info.id) !== w || !w.pty) return;
    if (w.rewind || this.context.changing(w.info.id)) {
      void ((w.outboxTimer = setTimeout(() => this.flushOutbox(w), 250)), w.outboxTimer.unref());
      return;
    }
    if (w.info.status !== 'done' && w.info.status !== 'idle') return;
    const wait = (w.info.lastInputAt ?? 0) + NOTICE_TYPING_MS - Date.now();
    if (wait > 0) {
      void ((w.outboxTimer = setTimeout(() => this.flushOutbox(w), wait)), w.outboxTimer.unref());
      return;
    }
    const notes = this.takeOutbox(w);
    if (notes.length) {
      const typed = notes.join('\n\n');
      this.give(w, { typed, said: [{ text: typed }], outboxNotes: notes }, false, {});
    }
    this.context.persist();
  }
}
