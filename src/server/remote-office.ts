import { Engine } from './rust-engine.js';
import { normalizeDeepLinkBase, questionDeepLink, workerDeepLink } from '../shared/deep-links.js';
import type { WorkerInfo } from '../shared/protocol.js';
import { buildGrokWebhookPayload, buildTeamWebhookItem, sendGrokWebhook, webhookWorkerFromMember, type GrokWebhookItem, type GrokWebhookResult } from './grok-webhook.js';
import { formatImageLines, OfficeImageStore, type OfficeImageRef, type StoredImageMeta } from './office-images.js';
import { terminalQuestion } from './office-mcp/team-events.js';
import { pushedSha } from './team-inspect.js';
import type { WakeTraffic } from '../shared/gemini-decisions.js';
import { teamDeliveryReply, type Team, type TeamDelivery, type TeamEvent, type TeamReply, type TeamViews } from './team.js';
import type { Visits } from './visits.js';
import type { GrokBotInput, RemoteMessage, RemoteWorkers } from './remote-workers.js';
import type { WorkerManager } from './workers.js';
import type { WhiteboardStore } from './whiteboard.js';
export type RemoteFloor = {
  id: string;
  def: { name: string };
  dir: string;
  workers: Pick<WorkerManager, 'get' | 'list' | 'authenticate' | 'releaseLead'> & Partial<Pick<WorkerManager, 'screenLines' | 'screenMenu' | 'write'>>;
  team: Pick<Team, 'handle' | 'inbox' | 'onWorkerGone' | 'cannotHire' | 'hasNews' | 'leadRested' | TeamViews> & Partial<Pick<Team, 'formerMatches' | 'eventBySeq'>>;
  visits: Pick<Visits, 'handle' | 'onWorkerGone' | 'cannotVisit'>;
  whiteboard: WhiteboardStore;
};
const remote = new Engine('remote');
const floorInfo = (f: { id: string; def: { name: string }; dir: string }) => ({ id: f.id, name: f.def.name, dir: f.dir });
type RemoteSummary = { id: string; name: string; cwd: string; subagents: number; unreadTeam: number };
type InboxMessage = { id: string; floor?: string; at: number; kind: string; text: string; acked?: boolean; images?: OfficeImageRef[] };
type TeamCall = { floor: string; args: Record<string, unknown> & { worker?: string }; name?: string; failed?: never } | { failed: { id: string; error: string } };
type Plan = { reply: TeamReply } | { mode: string; calls: TeamCall[]; floors?: string[]; parallel?: boolean; watch?: boolean };
export function floorNamed<F extends { id: string; def: { name: string }; dir: string }>(floors: readonly F[], ref: string): F | string {
  const result = remote.call<{ id: string } | { error: string }>('floor', { ref, floors: floors.map(floorInfo) });
  return 'error' in result ? result.error : floors.find((f) => f.id === result.id)!;
}
export type RemoteOfficeOptions = {
  fetchImpl?: typeof fetch;
  webhookDelayMs?: number;
  webhookTimeoutMs?: number;
  deepLinkBase?: () => string | undefined;
  now?: () => number;
  images?: OfficeImageStore;
  imageOrigin?: () => string | undefined;
};
type PendingPush = { type: 'team'; id: string; floor: RemoteFloor; event: TeamEvent } | { type: 'inbox'; id: string; message: RemoteMessage } | { type: 'direct'; id: string; item: GrokWebhookItem };
const WEBHOOK_DELAY_MS = 1500;

export class RemoteOffice {
  private readonly unsubs = new Map<RemoteFloor, () => void>();
  private readonly queue = new Engine('remote');
  // The native queue owns ordering and lifetime. Keep the live floor handles here.
  private readonly handles = new Map<number, PendingPush>();
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private readonly inFlight = new Map<string, Promise<GrokWebhookResult | undefined>>();
  readonly images: OfficeImageStore;
  private stopped = false;
  constructor(
    readonly store: RemoteWorkers,
    readonly floors: () => RemoteFloor[],
    private readonly opts: RemoteOfficeOptions = {},
  ) {
    this.images = opts.images ?? new OfficeImageStore(store.dataDir, { origin: opts.imageOrigin });
    if (this.store.hasGrokBots()) this.syncWatches();
  }
  setImageOrigin(origin: (() => string | undefined) | undefined): void {
    this.images.setOrigin(origin);
  }
  syncWatches() {
    if (this.stopped || !this.store.hasGrokBots()) {
      for (const unsub of this.unsubs.values()) unsub();
      this.unsubs.clear();
      return;
    }
    const open = new Set(this.floors());
    for (const [floor, unsub] of this.unsubs) if (!open.has(floor)) void (unsub(), this.unsubs.delete(floor));
    for (const floor of open) {
      if (this.unsubs.has(floor)) continue;
      this.unsubs.set(
        floor,
        floor.team.subscribe((signal) => {
          if (signal.type === 'event') this.teamPush(floor, signal.event);
          else if (signal.type === 'gate') this.teamPush(floor, signal.event, signal.traffic);
        }),
      );
    }
  }
  stop() {
    this.stopped = true;
    for (const unsub of this.unsubs.values()) unsub();
    this.unsubs.clear();
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    this.queue.call('stop');
    this.handles.clear();
  }
  add(name: string, grokBot?: GrokBotInput) {
    const added = this.store.add(name, grokBot);
    return this.syncWatches(), added;
  }
  setGrokBot(id: string, grokBot: GrokBotInput | null) {
    this.store.setGrokBot(id, grokBot);
    if (grokBot === null) this.clearLeadQueue(id);
    this.syncWatches();
  }
  revoke(id: string) {
    void (this.clearLeadQueue(id), this.store.remove(id), this.syncWatches());
    for (const floor of this.floors()) void (floor.workers.releaseLead(id), floor.team.onWorkerGone(id), floor.visits.onWorkerGone(id), floor.whiteboard.forgetReader(id));
  }
  tell(id: string, text: string, floor?: string): string | undefined {
    const { message, error } = this.store.enqueueMessage(id, text, floor);
    if (error || !message) return error;
    if (this.store.isGrokBot(id)) void (this.syncWatches(), this.queuePush(id, { type: 'inbox', id: message.id, message }), this.scheduleFlush(id));
    return undefined;
  }
  async pushTeamReport(floorId: string, leadId: string, event?: TeamEvent): Promise<GrokWebhookResult | undefined> {
    if (!this.store.isGrokBot(leadId)) return undefined;
    this.syncWatches();
    if (event) {
      const floor = this.floors().find((f) => f.id === floorId);
      const id = `team:${floorId}:${event.seq}`;
      if (floor) this.queuePush(leadId, { type: 'team', id, floor, event });
      if (event.gate) return undefined;
    }
    return this.flushLeadPush(leadId);
  }
  async notifyLead(
    caller: { worker: WorkerInfo; floor: { id: string; name: string; dir: string } },
    input: { kind: 'update' | 'question' | 'blocker' | 'test'; text: string; options?: string[]; prUrl?: string; pushedSha?: string; images?: readonly StoredImageMeta[]; quiet?: boolean },
  ): Promise<{ ok: boolean; status?: number; error?: string; ackId?: string; lead: string; images?: OfficeImageRef[]; deferred?: true }> {
    const leadId = caller.worker.lead;
    const lead = leadId ? this.store.identity(leadId) : undefined;
    if (!leadId || !lead || !this.store.isGrokBot(leadId)) return { ok: false, error: 'Your lead does not have a Grok Bot push webhook configured.', lead: lead?.name ?? leadId ?? 'unknown' };
    this.syncWatches();
    const now = (this.opts.now ?? Date.now)();
    const floor = this.floors().find((f) => f.id === caller.floor.id);
    const member = floor?.team.roster(leadId).find((m) => m.id === caller.worker.id);
    const sha = input.pushedSha ?? (input.kind === 'test' ? undefined : await pushedSha(caller.floor.dir, caller.worker));
    const images = this.images.withUrls(input.images);
    const { data, message } = this.queue.call<{ data: Partial<GrokWebhookItem>; message?: string }>('notify', {
      kind: input.kind,
      name: caller.worker.name,
      text: input.text,
      options: input.options,
      prUrl: input.prUrl ?? caller.worker.pr?.url,
      pushedSha: sha,
      images,
      lines: formatImageLines(images),
    });
    const ackId = message ? this.store.enqueueMessage(leadId, message, caller.floor.id, input.images).message?.id : undefined;
    const base = normalizeDeepLinkBase(this.opts.deepLinkBase?.());
    const item = this.queue.call<GrokWebhookItem>('item', {
      data,
      ackId,
      at: new Date(now).toISOString(),
      floor: { id: caller.floor.id, name: caller.floor.name, cwd: caller.floor.dir },
      worker: webhookWorkerFromMember(member, caller.worker),
      workerLink: base ? workerDeepLink(caller.worker.id, caller.floor.id, base) : undefined,
      questionLink: base ? questionDeepLink(caller.worker.id, caller.floor.id, undefined, base) : undefined,
    });
    this.queuePush(leadId, { type: 'direct', id: item.id, item });
    const result = input.quiet && ackId ? undefined : await this.flushLeadPush(leadId);
    return this.queue.call('receipt', { quiet: input.quiet, ackId, images, lead: lead.name, result });
  }
  async testWebhook(id: string, note = 'Connectivity test from Droid Office Settings.'): Promise<GrokWebhookResult> {
    const bot = this.store.identity(id);
    const target = this.store.grokWebhook(id);
    if (!bot || !target) throw new Error('Configure a Grok Bot webhook on this bot first');
    const now = (this.opts.now ?? Date.now)();
    const item = this.queue.call<GrokWebhookItem>('test', { note, at: new Date(now).toISOString() });
    const payload = buildGrokWebhookPayload({ id: bot.id, name: bot.name }, [item], now);
    const result = await sendGrokWebhook(target, payload, { fetchImpl: this.opts.fetchImpl, timeoutMs: this.opts.webhookTimeoutMs });
    return this.store.recordDelivery(id, { at: now, ok: result.ok, ...(result.status !== undefined ? { status: result.status } : {}), event: 'test', ...(result.error ? { error: result.error } : {}) }), result;
  }
  flushLeadPush(leadId: string): Promise<GrokWebhookResult | undefined> {
    const timer = this.timers.get(leadId);
    if (timer) void (clearTimeout(timer), this.timers.delete(leadId));
    const prev = this.inFlight.get(leadId) ?? Promise.resolve(undefined);
    const next = prev.catch(() => undefined).then(() => this.deliverPending(leadId));
    return (
      this.inFlight.set(leadId, next),
      void next.finally(() => {
        if (this.inFlight.get(leadId) === next) this.inFlight.delete(leadId);
      }),
      next
    );
  }
  private teamPush(floor: RemoteFloor, event: TeamEvent, traffic?: WakeTraffic) {
    if (this.stopped || !this.store.isGrokBot(event.lead)) return;
    const member = event.kind === 'done' ? floor.team.roster(event.lead).find((m) => m.id === event.worker) : undefined;
    const waiting = !!member && (member.openQuestion !== undefined || !!member.awaitingJob);
    this.queuePush(event.lead, { type: 'team', id: `team:${floor.id}:${event.seq}`, floor, event }, { source: traffic ? 'gate' : 'event', traffic, waiting, gated: !!event.gate });
  }
  private queuePush(lead: string, entry: PendingPush, gate?: { source: 'gate' | 'event'; traffic?: WakeTraffic; waiting: boolean; gated: boolean }) {
    const result = this.queue.call<{ token: number; schedule: boolean } | null>('queue', { lead, id: entry.id, kind: entry.type, source: 'manual', ...gate });
    if (!result) return;
    const existing = this.handles.get(result.token);
    if (!existing) this.handles.set(result.token, entry);
    else if (existing.type === 'team' && entry.type === 'team') existing.event = entry.event;
    if (result.schedule) this.scheduleFlush(lead);
  }
  private scheduleFlush(leadId: string) {
    if (this.stopped || this.timers.has(leadId)) return;
    const delay = this.opts.webhookDelayMs ?? WEBHOOK_DELAY_MS;
    const timer = setTimeout(() => void (this.timers.delete(leadId), void this.flushLeadPush(leadId)), delay);
    void (timer.unref?.(), this.timers.set(leadId, timer));
  }
  private clearLeadQueue(leadId: string) {
    const timer = this.timers.get(leadId);
    if (timer) clearTimeout(timer);
    this.timers.delete(leadId);
    for (const token of this.queue.call<number[]>('clear', { lead: leadId })) this.handles.delete(token);
  }
  deliveryAckIds(lead: string, id: string): string[] | undefined {
    return this.queue.call<string[] | null>('lookup', { lead, id }) ?? undefined;
  }
  private async deliverPending(leadId: string): Promise<GrokWebhookResult | undefined> {
    const bot = this.store.identity(leadId);
    const target = this.store.grokWebhook(leadId);
    const tokens = this.queue.call<number[]>('drain', { lead: leadId, deliver: !!bot && !!target });
    const entries: PendingPush[] = [];
    for (const token of tokens) {
      const entry = this.handles.get(token);
      this.handles.delete(token);
      if (entry) entries.push(entry);
    }
    if (!entries.length || !bot || !target) return undefined;
    const items = entries.map((entry) => this.materializeItem(leadId, entry));
    const deliveryId = this.queue.call<string | null>('batch', { lead: leadId, ids: items.map((item) => item.ackId) }) ?? undefined;
    const now = (this.opts.now ?? Date.now)();
    const payload = buildGrokWebhookPayload({ id: bot.id, name: bot.name }, items, now, deliveryId);
    const result = await sendGrokWebhook(target, payload, { fetchImpl: this.opts.fetchImpl, timeoutMs: this.opts.webhookTimeoutMs });
    return this.store.recordDelivery(leadId, { at: now, ok: result.ok, ...(result.status !== undefined ? { status: result.status } : {}), event: payload.event, ...(result.error ? { error: result.error } : {}) }), result;
  }
  private materializeItem(leadId: string, entry: PendingPush): GrokWebhookItem {
    if (entry.type === 'direct') {
      const refreshed = entry.item.images?.length ? this.images.withUrls(entry.item.images) : undefined;
      return refreshed ? { ...entry.item, images: refreshed } : entry.item;
    }
    if (entry.type === 'inbox') {
      const m = entry.message;
      const f = m.floor ? this.floors().find((x) => x.id === m.floor) : undefined;
      const images = this.images.withUrls(m.images);
      return this.queue.call('message', { id: m.id, at: new Date(m.at).toISOString(), floor: f ? { id: f.id, name: f.def.name, cwd: f.dir } : undefined, text: m.text, images });
    }
    const { floor } = entry;
    const event = floor.team.eventBySeq?.(entry.event.seq) ?? entry.event;
    const member = floor.team.roster(leadId).find((m) => m.id === event.worker);
    const worker = floor.workers.get(event.worker);
    const openQuestion = event.kind === 'needs_input' && worker ? terminalQuestion(floor, worker) : undefined;
    return buildTeamWebhookItem({ event, floor: { id: floor.id, name: floor.def.name, cwd: floor.dir }, member, worker, openQuestion, imageOrigin: this.images.origin(), deepLinkBase: normalizeDeepLinkBase(this.opts.deepLinkBase?.()) });
  }
  list(id: string): RemoteSummary[] {
    return this.queue.call('list', { lead: id, floors: this.floors().map((f) => ({ ...floorInfo(f), leads: f.workers.list().map((w) => w.lead), unreadTeam: f.team.inbox(id).length })) });
  }
  ackError(lead: string, ack: string[], delivery?: string): string | undefined {
    return this.queue.call<string | null>('ackError', { lead, ack, delivery }) ?? undefined;
  }
  inbox(id: string, ack: readonly string[] = [], limit = 50, own = true, filter?: { ids?: readonly string[]; deliveryId?: string; origin?: string }) {
    const floors = this.floors();
    const scope = this.queue.call<{ only: string[] | null; effectiveAck: string[]; storeLimit: number; teams: Record<string, { heard: number[]; history: boolean; wanted: number[] }> }>('scope', {
      lead: id,
      ack,
      delivery: filter?.deliveryId,
      ids: filter?.ids,
      floors: floors.map((f) => f.id),
    });
    const only = scope.only ? new Set(scope.only) : undefined;
    const direct = own ? this.store.inbox(id, scope.effectiveAck, scope.storeLimit, only).messages.map((m) => ({ ...m, images: this.images.withUrls(m.images, filter?.origin) })) : [];
    const teams = floors.map((f) => {
      const { heard, history, wanted } = scope.teams[f.id];
      const unread = f.team.inbox(id, heard);
      const all = history && typeof f.team.news === 'function' ? f.team.news(id) : unread;
      const events = all
        .filter((e) => !only || wanted.includes(e.seq))
        .map((e) => {
          const images = this.images.withUrls(e.images, filter?.origin);
          return { seq: e.seq, name: e.name, kind: e.kind, text: e.text, at: e.at, images, lines: formatImageLines(images) };
        });
      return { id: f.id, unread: unread.map((e) => e.seq), events };
    });
    const result = this.queue.call<{ messages: InboxMessage[]; remaining: number; filtered?: true; missingIds?: string[]; ignoredAck?: string[] }>('inbox', { scope, direct, teams, limit });
    return { ...result, floors: this.list(id) };
  }
  async team(worker: WorkerInfo, args: { action: string; worker?: string; lines?: number; text?: string; floor?: string; since?: Record<string, number>; kinds?: string[]; [key: string]: unknown }): Promise<TeamReply> {
    const all = this.floors();
    const floors = all.map((f) => ({
      ...floorInfo(f),
      workers: args.worker || args.workers || args.all ? f.workers.list().map((w) => ({ id: w.id, name: w.name, remote: !!w.remote, lead: w.lead, watching: f.team.isWatching?.(worker.id, w.id) })) : [],
      former: args.action === 'diff' && args.worker ? f.team.formerMatches?.(worker.id, args.worker)?.map(({ id, name }) => ({ id, name })) : undefined,
    }));
    const plan = this.queue.call<Plan>('route', { lead: worker.id, args, floors });
    if ('reply' in plan) return plan.reply;
    const run = async (task: TeamCall) => {
      if (task.failed) return task;
      const floor = all.find((f) => f.id === task.floor)!;
      const reply = await floor.team.handle(worker, task.args);
      return { floor: task.floor, id: task.args.worker, name: task.name, reply };
    };
    const replies: Awaited<ReturnType<typeof run>>[] = plan.parallel ? await Promise.all(plan.calls.map(run)) : [];
    if (!plan.parallel) for (const task of plan.calls) replies.push(await run(task));
    const selected = all.filter((f) => plan.floors?.includes(f.id));
    // Preserve floor insertion order in reusable cursors. The selected
    // floor's snapshot replaces its value when Rust combines the replies.
    const latest = plan.mode === 'oneStatus' ? Object.fromEntries(selected.map((f) => [f.id, f.team.latest()])) : undefined;
    const rosters = plan.mode === 'watch' ? selected.map((f) => ({ floor: f.id, members: f.team.roster(worker.id) })) : undefined;
    const combined = this.queue.call<TeamReply | { deliveries: TeamDelivery[] }>('combine', { mode: plan.mode, watch: plan.watch, replies, latest, rosters });
    return 'deliveries' in combined ? teamDeliveryReply(combined.deliveries) : combined;
  }
}
