import { randomBytes } from 'node:crypto';
import { DESK_BY_ID } from '../shared/layout.js';
import type { WorkerInfo } from '../shared/protocol.js';
import type { GuestNamed } from '../shared/guest-policy.js';
import type { DroidScreen } from './droid-screen.js';
import { isAsleep, isBusy } from '../shared/status.js';
import { type VisitKind, VISIT_KINDS } from '../shared/visits.js';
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
type Run = {
  id: string;
  kind: VisitKind;
  visitor: string;
  visitorName: string;
  host: string;
  hostName: string;
  since: number;
  delivered?: boolean;
  deadline?: number;
  answeredAt?: number;
  error?: string;
};
type Note = { visit: string; from: string; fromName: string; fromDesk: string; kind: VisitKind | 'reply'; urgent: boolean; text: string; title?: string; interruptedAt?: number; question?: Run };
const TEXT_MAX = 20_000;
const TITLE_MAX = 80;
const LINES_DEFAULT = 80;
const LINES_MAX = 400;
export const ASK_REPLY_MS = 30 * 60_000;
/** How long an undelivered message keeps its sender from starting another. It stays queued after that. */
export const SEND_WAIT_MS = 12_000;
const TYPING_MS = 5000;
const GAP_MS = 2000;
const SETTLE_MS = 15_000;
export const URGENT_WAIT_MS = 5000;
const KEEP_MS = 10 * 60_000;
const TICK_MS = 250;
const URGENT_LINE = "Delivery: urgent. The sender requested cancellation of your running turn. Handle promptly without overriding the owner's task.";
const ok = (body: Record<string, unknown>): VisitReply => ({ status: 200, body });
const no = (status: number, error: string): VisitReply => ({ status, body: { error } });
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\r\n?/g, '\n').slice(0, max).trim() : '');
const clip = (s: string, n: number) => {
  const flat = s.replace(/\s+/g, ' ').trim();
  return flat.length > n ? `${flat.slice(0, n - 1)}…` : flat;
};
const deskLabel = (deskId: string) => DESK_BY_ID.get(deskId)?.label ?? deskId;
const whole = (v: unknown, max: number, fallback: number) => (Number.isInteger(v) ? Math.min(max, Math.max(1, v as number)) : fallback);
const SAYING: Record<VisitKind, { what: string; verb: string; icon: string }> = {
  tell: { what: 'message', verb: 'told', icon: '💬' },
  ask: { what: 'question', verb: 'asked', icon: '❓' },
  handoff: { what: 'task', verb: 'handed a task to', icon: '📦' },
};
export function waitWords(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 90 ? `${s} seconds` : `about ${Math.round(s / 60)} minutes`;
}
export const independent = (w: WorkerInfo): boolean => w.kind === 'agent' && !w.lead && !w.cloud;
export class Visits {
  private runs = new Map<string, Run>();
  private questions = new Map<string, Run>();
  private ended = new Map<string, { run: Run; at: number }>();
  private inbox = new Map<string, Note[]>();
  private last = new Map<string, { at: number; sawWork: boolean }>();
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
    void ((this.started = true), this.syncTimer());
  }
  stop() {
    void ((this.started = false), this.syncTimer());
  }
  private syncTimer() {
    const active = this.started && (this.runs.size > 0 || this.questions.size > 0 || this.inbox.size > 0 || this.ended.size > 0);
    if (!active) {
      if (this.timer) void (clearInterval(this.timer), (this.timer = undefined));
      return;
    }
    if (!this.timer) void ((this.timer = setInterval(() => this.tick(), TICK_MS)), this.timer.unref?.());
  }
  cannotVisit(w: WorkerInfo): string | undefined {
    if (!this.opts.on()) return 'Visits between workers are turned off in this office (⚙️ Settings → Subagents & visits → Visits)';
    if (w.lead) {
      const boss = this.workers.get(w.lead)?.name ?? 'your lead';
      return `You're a subagent of ${boss}: subagents don't visit other workers or see the roster. Ask ${boss} with team_report and question: true instead`;
    }
    return !independent(w) ? 'Only agents at a desk on this floor visit other workers' : undefined;
  }
  handle(caller: WorkerInfo, raw: unknown): VisitReply {
    const b = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const why = this.cannotVisit(caller);
    if (why) return no(403, why);
    const reply = this.act(caller, b);
    return this.syncTimer(), reply;
  }
  onWorker(w: WorkerInfo) {
    const last = this.last.get(w.id);
    if (last && w.status === 'working') last.sawWork = true;
  }
  onWorkerGone(id: string) {
    const now = this.now();
    for (const run of this.open()) if (run.visitor === id || run.host === id) this.close(run, `${run.visitor === id ? run.visitorName : run.hostName} left the floor`, now);
    void (this.inbox.delete(id), this.last.delete(id));
    for (const host of [...this.inbox.keys()]) this.keepNotes(host, (n) => n.from !== id);
    this.syncTimer();
  }
  tick(now = this.now()) {
    if (!this.opts.on()) {
      for (const run of this.open()) this.close(run, 'Visits were turned off in this office', now);
      this.inbox.clear();
    }
    for (const run of [...this.questions.values()])
      if (run.deadline !== undefined && now >= run.deadline) this.close(run, 'This ask expired: questions stay open for 30 minutes after delivery. Use visit_message to ask again or send a tell.', now);
    for (const host of [...this.inbox.keys()]) this.deliver(host, now);
    for (const run of [...this.runs.values()]) if (now - run.since >= SEND_WAIT_MS) this.runs.delete(run.id);
    for (const [id, e] of this.ended) if (now - e.at > KEEP_MS) this.ended.delete(id);
    this.syncTimer();
  }
  private open(): Set<Run> {
    return new Set([...this.runs.values(), ...this.questions.values()]);
  }
  private act(caller: WorkerInfo, b: Record<string, unknown>): VisitReply {
    switch (b.action) {
      case 'whoami':
        return ok(this.whoami(caller));
      case 'roster':
        return ok({ ...this.whoami(caller), roster: this.roster(caller) });
      case 'visit':
        return this.begin(caller, b);
      case 'look': {
        const host = this.resolve(caller, b.worker);
        if (!('id' in host)) return host;
        const text = this.workers.tail(host.id, whole(b.lines, LINES_MAX, LINES_DEFAULT));
        return text === undefined ? no(409, `${host.name} has no terminal yet: it's ${host.status}`) : ok({ host: host.name, text });
      }
      case 'reply':
        return this.reply(caller, b);
      default:
        return no(400, 'Unknown action: use whoami, roster, visit, look or reply');
    }
  }
  private whoami(w: WorkerInfo): Record<string, unknown> {
    const away = this.sending(w.id);
    const waiting = this.inbox.get(w.id)?.length ?? 0;
    return { you: { id: w.id, name: w.name, desk: deskLabel(w.deskId) }, ...(away ? { visiting: { visit: away.id, host: away.hostName, kind: away.kind } } : {}), ...(waiting ? { queued: waiting } : {}) };
  }
  private sending(id: string): Run | undefined {
    return [...this.runs.values()].find((r) => r.visitor === id);
  }
  private roster(caller: WorkerInfo): RosterEntry[] {
    const at = new Map([...this.runs.values()].map((r) => [r.visitor, r.hostName]));
    return this.workers
      .list()
      .filter(independent)
      .sort((a, b) => a.createdAt - b.createdAt)
      .map((w) => ({
        id: w.id,
        name: w.name,
        desk: deskLabel(w.deskId),
        status: w.status,
        busy: isBusy(w.status),
        ...(w.task ? { task: w.task.name } : {}),
        ...(w.activity ? { activity: w.activity } : {}),
        ...(w.id === caller.id ? { you: true as const } : {}),
        ...(at.has(w.id) ? { visiting: at.get(w.id) } : {}),
      }));
  }
  private resolve(caller: WorkerInfo, ref: unknown): WorkerInfo | VisitReply {
    const want = typeof ref === 'string' ? ref.trim().toLowerCase() : '';
    if (!want) return no(400, 'Name the worker to visit: visit_roster lists who is here');
    const found = this.workers.list().find((w) => w.id === want || w.name.toLowerCase() === want);
    if (!found) return no(404, `No one called ${clip(String(ref), 40)} on this floor's roster: visit_roster lists who you can visit`);
    if (found.id === caller.id) return no(400, "That's you: visit someone else");
    if (found.lead) return no(403, `${found.name} is a subagent: subagents can't be visited, and only their own lead reaches them`);
    return !independent(found) ? no(403, `${found.name} isn't an agent at a desk here, so it can't be visited`) : found;
  }
  private begin(caller: WorkerInfo, b: Record<string, unknown>): VisitReply {
    const kind = b.kind as VisitKind;
    if (!VISIT_KINDS.includes(kind)) return no(400, `A visit is one of ${VISIT_KINDS.join(', ')}`);
    const host = this.resolve(caller, b.worker);
    if (!('id' in host)) return host;
    const text = str(b.text, TEXT_MAX);
    if (!text) return no(400, `Give the ${SAYING[kind].what} in visit_message's text parameter`);
    const busy = this.sending(caller.id);
    if (busy) return no(409, `You're already on a visit to ${busy.hostName} (${busy.id}): one at a time`);
    const now = this.now();
    const id = `v-${randomBytes(4).toString('hex')}`;
    const urgent = b.urgent === true;
    const title = kind === 'handoff' ? str(b.title, TITLE_MAX) : '';
    const run: Run = { id, kind, visitor: caller.id, visitorName: caller.name, host: host.id, hostName: host.name, since: now };
    this.runs.set(id, run);
    if (kind === 'ask') void ((run.deadline = now + ASK_REPLY_MS), this.questions.set(id, run));
    const note: Note = { visit: id, from: caller.id, fromName: caller.name, fromDesk: deskLabel(caller.deskId), kind, urgent, text, ...(title ? { title } : {}) };
    const notes = this.inbox.get(host.id) ?? [];
    const at = urgent ? notes.findIndex((n) => !n.urgent) : -1;
    if (at >= 0) notes.splice(at, 0, note);
    else notes.push(note);
    void (this.inbox.set(host.id, notes), this.deliver(host.id, now));
    if (run.error) return no(409, run.error);
    const { icon, verb } = SAYING[kind];
    this.opts.toast?.(`${icon} ${caller.name} ${verb} ${host.name}${urgent ? ' (urgent)' : ''}: “${clip(text, 90)}”`, 'info', caller.id, [{ id: host.id }]);
    return ok({ visit: id, kind, host: { id: host.id, name: host.name, desk: deskLabel(host.deskId) }, ...(run.delivered ? { delivered: true } : { queued: true }) });
  }
  private reply(caller: WorkerInfo, b: Record<string, unknown>): VisitReply {
    const id = typeof b.visit === 'string' ? b.visit.trim() : '';
    const text = str(b.text, TEXT_MAX);
    const run = this.questions.get(id) ?? this.ended.get(id)?.run;
    if (!run || run.host !== caller.id) return no(404, `No question ${clip(id, 20) || '(none given)'} is addressed to you: the visit id is in the message that asked it`);
    if (!text) return no(400, 'Give the answer in visit_reply’s text parameter');
    const now = this.now();
    if (run.deadline !== undefined && now >= run.deadline && this.questions.has(id)) this.close(run, 'This ask expired: questions stay open for 30 minutes after delivery. Use visit_message to send a tell instead.', now);
    if (run.error) return no(409, run.error);
    if (run.answeredAt !== undefined) return no(409, `You already answered this ask. Use visit_message to tell ${run.visitorName} anything else`);
    if (!this.questions.has(id)) return no(409, 'This ask is no longer open. Use visit_message to send a tell instead');
    if (!run.delivered) return no(409, 'This question has not been delivered to your session yet');
    void ((run.answeredAt = now), this.questions.delete(id), this.ended.set(id, { run, at: now }));
    const notes = this.inbox.get(run.visitor) ?? [];
    const note: Note = { visit: id, from: caller.id, fromName: caller.name, fromDesk: deskLabel(caller.deskId), kind: 'reply', urgent: false, text, question: run };
    void (notes.push(note), this.inbox.set(run.visitor, notes));
    const error = this.deliver(run.visitor, now);
    if (error && !notes.includes(note)) return no(409, `Couldn't deliver your answer to ${run.visitorName}: ${error}. Retry visit_reply when its session is available`);
    this.opts.toast?.(`💬 ${caller.name} answered ${run.visitorName}: “${clip(text, 90)}”`, 'info', caller.id, [{ id: run.visitor }]);
    return ok({ visit: id, to: run.visitorName, ...(notes.includes(note) ? { queued: true } : { delivered: true }) });
  }
  private reopen(run: Run, note: Note, error: string) {
    if (run.error) return;
    void ((run.answeredAt = undefined), this.ended.delete(run.id), this.questions.set(run.id, run));
    this.opts.toast?.(`Couldn't get ${note.fromName}'s answer to ${run.visitorName}: ${error}. The question is open again.`, 'warn', note.from, [{ id: run.visitor }]);
  }
  private close(run: Run, error: string, now: number) {
    void ((run.error = error), this.runs.delete(run.id), this.dropNote(run.host, run.id));
    if (run.kind === 'ask') void (this.questions.delete(run.id), this.ended.set(run.id, { run, at: now }));
  }
  private dropNote(host: string, visit: string) {
    this.keepNotes(host, (n) => n.visit !== visit);
  }
  private keepNotes(host: string, keep: (n: Note) => boolean) {
    const notes = this.inbox.get(host);
    if (!notes) return;
    const kept = notes.filter(keep);
    if (kept.length) this.inbox.set(host, kept);
    else this.inbox.delete(host);
  }
  private deliver(hostId: string, now: number) {
    const notes = this.inbox.get(hostId);
    const note = notes?.[0];
    if (!notes || !note) return;
    const host = this.workers.get(hostId);
    if (!host) return;
    if (!host.remote && this.mustWait(hostId, host, note, now)) return;
    const text = this.noteText(note);
    const err = host.remote ? this.workers.prompt(hostId, text) : isAsleep(host.status) ? this.workers.resume(hostId, text) : !note.urgent && this.workers.tell ? this.workers.tell(hostId, text) : this.workers.prompt(hostId, text);
    notes.shift();
    if (!notes.length) this.inbox.delete(hostId);
    const run = note.kind === 'reply' ? undefined : (this.runs.get(note.visit) ?? this.questions.get(note.visit));
    if (err) {
      if (run) this.close(run, `Couldn't get it to ${host.name}: ${err}`, now);
      if (note.question) this.reopen(note.question, note, err);
      return err;
    }
    this.last.set(hostId, { at: now, sawWork: false });
    if (run) {
      void ((run.delivered = true), this.runs.delete(run.id));
      if (run.kind === 'ask') run.deadline = now + ASK_REPLY_MS;
    }
  }
  private mustWait(hostId: string, host: WorkerInfo, note: Note, now: number): boolean {
    const last = this.last.get(hostId);
    if (last && now - last.at < GAP_MS) return true;
    if (!note.urgent && last && !last.sawWork && now - last.at < SETTLE_MS) return true;
    if (host.lastInputAt !== undefined && now - host.lastInputAt < TYPING_MS && !(last && host.lastInputAt <= last.at + 1000)) return true;
    if (this.workers.turnScreen(hostId) === 'asking') return true;
    switch (host.status) {
      case 'starting':
      case 'needs_input':
        return true;
      case 'working':
        if (!note.urgent) return false;
        if (note.interruptedAt === undefined) {
          note.interruptedAt = now;
          if (this.workers.cancelTurn(hostId)) return true;
        }
        return this.workers.turnScreen(hostId) !== 'idle' && now - note.interruptedAt < URGENT_WAIT_MS;
    }
    return false;
  }
  private noteText(n: Note): string {
    return officePrompt(this.opts.prompts, `visit.${n.kind}`, {
      from: n.fromName,
      desk: n.fromDesk,
      ...workerMessageVars(`${n.title ?? ''}\n${n.text}`),
      text: n.text,
      urgent: n.urgent ? URGENT_LINE : '',
      visit: n.visit,
      title: n.title ? `Task: ${n.title}` : '',
      wait: n.kind === 'ask' ? waitWords(ASK_REPLY_MS) : '',
    });
  }
}
