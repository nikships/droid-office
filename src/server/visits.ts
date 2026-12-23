import { Engine } from './rust-engine.js';
import { DESK_BY_ID } from '../shared/layout.js';
import type { WorkerInfo } from '../shared/protocol.js';
import type { GuestNamed } from '../shared/guest-policy.js';
import type { DroidScreen } from './droid-screen.js';
import type { VisitKind } from '../shared/visits.js';
import { officePrompt, type PromptSource } from './prompts.js';
import { workerMessageVars } from '../shared/prompts.js';
export type VisitWorkers = {
  list(): WorkerInfo[];
  get(id: string): WorkerInfo | undefined;
  tail(id: string, lines: number): string | undefined;
  prompt(id: string, text: string): string | undefined;
  tell?(id: string, text: string): string | undefined;
  resume(id: string, text: string): string | undefined;
  cancelTurn(id: string): boolean;
  turnScreen(id: string): DroidScreen | undefined;
};
export type VisitOptions = {
  on(): boolean;
  toast?(text: string, level: 'info' | 'warn', workerId?: string, about?: readonly GuestNamed[]): void;
  prompts?: PromptSource;
  now?: () => number;
};
export type VisitReply = { status: number; body: Record<string, unknown> };
export type RosterEntry = { id: string; name: string; desk: string; status: WorkerInfo['status']; busy: boolean; task?: string; activity?: string; you?: true; visiting?: string };
const policy = new Engine('floor', { service: 'visits' });
export const { ASK_REPLY_MS, SEND_WAIT_MS, URGENT_WAIT_MS } = policy.call<{ ASK_REPLY_MS: number; SEND_WAIT_MS: number; URGENT_WAIT_MS: number }>('timing');
export function waitWords(ms: number): string {
  return policy.call('wait', ms);
}
export const independent = (w: WorkerInfo): boolean => !policy.call('cannot', { on: true, caller: worker(w) });

function worker(w: WorkerInfo) {
  return { id: w.id, name: w.name, desk: DESK_BY_ID.get(w.deskId)?.label ?? w.deskId, kind: w.kind, lead: w.lead, cloud: !!w.cloud, createdAt: w.createdAt, status: w.status, task: w.task?.name, activity: w.activity };
}

type RequestResult = VisitReply | { look: { id: string; name: string; status: string; lines: number } } | { target: string; body: Record<string, unknown>; toast: string };
type Instruction = { mode: 'cancel' } | { mode: 'prompt' | 'tell' | 'resume'; title: string; kind: VisitKind | 'reply'; vars: Record<string, string> & { text: string; visit: string } };
type Receipt = { visit: string; error?: string; warning?: { text: string; from: string; to: string } };

export class Visits {
  private readonly state = new Engine('floor', { service: 'visits' });
  private timer?: NodeJS.Timeout;
  private started = false;
  private now: () => number;
  constructor(
    private workers: VisitWorkers,
    private opts: VisitOptions,
  ) {
    this.now = opts.now ?? Date.now;
  }
  start() {
    this.started = true;
    this.syncTimer();
  }
  stop() {
    this.started = false;
    this.syncTimer();
  }
  private syncTimer() {
    if (!this.started || !this.state.call<boolean>('active')) {
      if (this.timer) clearInterval(this.timer);
      this.timer = undefined;
      return;
    }
    this.timer ??= setInterval(() => this.tick(), 250).unref();
  }
  private context(w: WorkerInfo) {
    return { on: this.opts.on(), caller: worker(w), boss: w.lead ? this.workers.get(w.lead)?.name : undefined };
  }
  cannotVisit(w: WorkerInfo): string | undefined {
    return this.state.call<string | null>('cannot', this.context(w)) ?? undefined;
  }
  handle(caller: WorkerInfo, raw: unknown): VisitReply {
    const now = this.now();
    const result = this.state.call<RequestResult>('request', { ...this.context(caller), raw, now, workers: this.workers.list().map(worker) });
    if ('status' in result) return result;
    if ('look' in result) {
      const { id, lines } = result.look;
      return this.state.call('look', { ...result.look, text: this.workers.tail(id, lines) });
    }
    const receipt = this.deliver(result.target, now);
    const reply = this.state.call<VisitReply>('result', { body: result.body, receipt });
    if (reply.status === 200) this.opts.toast?.(result.toast, 'info', caller.id, [{ id: result.target }]);
    this.syncTimer();
    return reply;
  }
  onWorker(w: WorkerInfo) {
    if (w.status === 'working') this.state.call('working', w.id);
  }
  onWorkerGone(id: string) {
    this.state.call('gone', { id, now: this.now() });
    this.syncTimer();
  }
  tick(now = this.now()) {
    const targets = this.state.call<string[]>('tick', { now, on: this.opts.on() });
    for (const target of targets) this.deliver(target, now);
    this.state.call('settle', { now });
    this.syncTimer();
  }
  private deliver(id: string, now: number): Receipt | null {
    const host = this.workers.get(id);
    if (!host) return null;
    const prepare = () => this.state.call<Instruction | null>('prepare', { id, now, remote: host.remote, status: host.status, lastInputAt: host.lastInputAt, screen: host.remote ? undefined : this.workers.turnScreen(id) });
    let step = prepare();
    if (step?.mode === 'cancel') {
      if (this.workers.cancelTurn(id)) return null;
      step = prepare();
    }
    if (!step || step.mode === 'cancel') return null;
    const { vars, title, kind, mode } = step;
    const prompt = officePrompt(this.opts.prompts, `visit.${kind}`, { ...workerMessageVars(`${title}\n${vars.text}`), ...vars });
    const error = mode === 'resume' ? this.workers.resume(id, prompt) : mode === 'tell' && this.workers.tell ? this.workers.tell(id, prompt) : this.workers.prompt(id, prompt);
    const receipt = this.state.call<Receipt | null>('receipt', { id, now, name: host.name, error, visit: vars.visit, kind });
    const warning = receipt?.warning;
    if (warning) this.opts.toast?.(warning.text, 'warn', warning.from, [{ id: warning.to }]);
    return receipt;
  }
}
