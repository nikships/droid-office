import { TeamJournal } from './team-runtime/journal.js';
import path from 'node:path';
import { DESK_BY_ID } from '../shared/layout.js';
import type { WorkerInfo } from '../shared/protocol.js';
import { isBuildingAgent } from './building-agent.js';
import { analyzeCheckoutSafety, type FloorTreeContext } from './floor-watch.js';
import { modelList } from './model-policy.js';
import { officePrompt } from './prompts.js';
import { finishCheck, flushHolds, gateEvent, gateOn, handleNote, handleReport, handleSend, localTeammates, recheckHolds, releaseHolds, scheduleNudge, unnudged, wakeContext, wakeLead, wakePacket } from './team-runtime/delivery.js';
import { clip, formatBoardMember, formatSiblingSnapshot, formatStatusEvent, newsWords, no, ok, teamBoardText, teamDeliveryReply } from './team-runtime/formatting.js';
import { buildFormerMember, buildLiveMember, formerMatches, handleStatus, inspectWorker, recheckIfRetrying, rememberSubagent, resolveWithFormer, resolveWorker } from './team-runtime/members.js';
import { handleModels, handleSwitchModel, refuseSpawnModel } from './team-runtime/models.js';
import { persistTeamState, restoreTeamState, type TeamPersistedState } from './team-runtime/persistence.js';
import { cloneWorkerResult, settled } from './team-runtime/results.js';
import { handleDiff, handleDismiss, handleHire, handleLog, handleMerge, handleOpenPull, handleWatch } from './team-runtime/review-merge.js';
import {
  TEAM_EVENT_KINDS,
  type KnownWorker,
  type ProviderQuotaSummary,
  type ResultStatus,
  type SubagentRecord,
  type TeamBoardMember,
  type TeamDelivery,
  type TeamEvent,
  type TeamEventKind,
  type TeamMember,
  type TeamModel,
  type TeamNote,
  type TeamOptions,
  type TeamReply,
  type TeamRuntimeContext,
  type TeamSignal,
  type TeamState,
  type TeamViews,
  type TeamWorkers,
  type WorkerResult,
} from './team-runtime/types.js';
import type { WakeLeadView, WakePacket, WakeTeammate } from './wake-filter.js';
import type { WorkerInspection } from './worker-status.js';
export { settled, TEAM_EVENT_KINDS, teamBoardText, teamDeliveryReply };
export type { ProviderQuotaSummary, ResultStatus, TeamBoardMember, TeamDelivery, TeamEvent, TeamEventKind, TeamMember, TeamModel, TeamNote, TeamOptions, TeamReply, TeamSignal, TeamState, TeamViews, TeamWorkers, WorkerResult };
export class Team {
  private readonly journal: TeamJournal;
  private listeners = new Set<(signal: TeamSignal) => void>();
  private timers = new Map<string, NodeJS.Timeout>();
  private known = new Map<string, KnownWorker>();
  private watched = new Map<string, Set<string>>();
  private pullStates = new Map<string, 'open' | 'merged' | 'closed'>();
  private startedAt: number;
  private reported = new Set<string>();
  private spoke = new Set<string>();
  private sending = new Map<string, 'lead' | 'owner'>();
  private stopped = false;
  private now: () => number;
  private idleSince = new Map<string, number>();
  private notes = new Map<string, TeamNote>();
  private subagents = new Map<string, SubagentRecord>();
  private holdTimers = new Map<string, NodeJS.Timeout>();
  private readonly runtimeCtx: TeamRuntimeContext;
  constructor(
    private workers: TeamWorkers,
    private opts: TeamOptions,
  ) {
    void ((this.journal = new TeamJournal(path.join(opts.dataDir, 'team.json'))), (this.now = opts.now ?? Date.now), (this.startedAt = this.now()), (this.runtimeCtx = this.createRuntimeContext()), this.restore());
    for (const w of workers.list()) {
      void (this.known.set(w.id, { name: w.name, lead: w.lead, status: w.status, prNumber: w.pr?.number }), rememberSubagent(this.runtimeCtx, w));
      if (w.pr && !this.pullStates.has(`${w.id}:${w.pr.number}`)) this.pullStates.set(`${w.id}:${w.pr.number}`, 'open');
      if ((w.status === 'idle' || w.status === 'done') && !this.idleSince.has(w.id)) this.idleSince.set(w.id, this.now());
    }
  }
  private createRuntimeContext(): TeamRuntimeContext {
    const self = this;
    return {
      get workers() {
        return self.workers;
      },
      get opts() {
        return self.opts;
      },
      get now() {
        return self.now;
      },
      get log() {
        return self.journal.log;
      },
      journal: this.journal,
      timers: this.timers,
      known: this.known,
      watched: this.watched,
      pullStates: this.pullStates,
      reported: this.reported,
      spoke: this.spoke,
      sending: this.sending,
      idleSince: this.idleSince,
      notes: this.notes,
      subagents: this.subagents,
      holdTimers: this.holdTimers,
      persist: () => this.persist(),
      emit: (signal) => this.emit(signal),
      push: (e, gated) => this.push(e, gated),
      nextTurn: (worker) => this.nextTurn(worker),
      scheduleNudge: (lead) => scheduleNudge(this.runtimeCtx, lead),
      recheckHolds: (lead) => this.recheckHolds(lead),
      releaseHolds: (lead) => releaseHolds(this.runtimeCtx, lead),
      teamOf: (leadId) => this.teamOf(leadId),
      watchedOf: (leadId) => this.watchedOf(leadId),
      followedOf: (leadId) => this.followedOf(leadId),
      watchersOf: (workerId) => this.watchersOf(workerId),
      resolve: (lead, ref) => resolveWorker(this.runtimeCtx, lead, ref),
      resolveWithFormer: (lead, ref) => resolveWithFormer(this.runtimeCtx, lead, ref),
      rememberSubagent: (w) => rememberSubagent(this.runtimeCtx, w),
      member: (w, leadId, warnings) => buildLiveMember(this.runtimeCtx, w, leadId, warnings),
      formerMember: (rec) => buildFormerMember(this.runtimeCtx, rec),
      board: (lead) => this.board(lead),
      canControlWatched: (lead) => this.canControlWatched(lead),
      cannotHire: (w) => this.cannotHire(w),
      floorTreeContext: () => this.floorTreeContext(),
      onPullState: (w, pr, opts) => this.onPullState(w, pr, opts),
      inspectWorker: (w, precomputed) => this.inspectWorker(w, precomputed),
      recheckIfRetrying: (workers) => this.recheckIfRetrying(workers),
    };
  }
  private persistedState(): TeamPersistedState {
    return { journal: this.journal, idleSince: this.idleSince, notes: this.notes, subagents: this.subagents, watched: this.watched, pullStates: this.pullStates };
  }
  isWatching(leadId: string, workerId: string): boolean {
    return this.watched.get(leadId)?.has(workerId) ?? false;
  }
  private watchersOf(workerId: string): string[] {
    const out: string[] = [];
    for (const [leadId, ids] of this.watched) if (ids.has(workerId)) out.push(leadId);
    return out;
  }
  private recipientsOf(w: Pick<WorkerInfo, 'id' | 'lead'>): string[] {
    const out = new Set<string>();
    if (w.lead) out.add(w.lead);
    for (const [leadId, ids] of this.watched) if (ids.has(w.id)) out.add(leadId);
    return [...out];
  }
  private floorTreeContext(): FloorTreeContext & { workers: WorkerInfo[] } {
    return {
      id: this.opts.floorId ?? '',
      name: this.opts.floorName ?? path.basename(this.opts.dir),
      dir: this.opts.dir,
      plain: !this.opts.git,
      branch: this.opts.checkoutBranch?.(),
      baseBranch: this.opts.baseBranch?.(),
      workers: this.workers.list(),
    };
  }
  onWorker(w: WorkerInfo) {
    this.observe(w);
    if (w.lead || this.watchersOf(w.id).length) this.emit({ type: 'worker', worker: w });
    if (w.lead) this.recheckHolds(w.lead);
  }
  private observe(w: WorkerInfo) {
    const prev = this.known.get(w.id);
    void (this.known.set(w.id, { name: w.name, lead: w.lead, status: w.status, prNumber: w.pr?.number, ...(w.prOpening ? { prOpening: true } : {}) }), rememberSubagent(this.runtimeCtx, w));
    if (w.pr && w.pr.number !== prev?.prNumber && !this.pullStates.has(`${w.id}:${w.pr.number}`)) this.onPullState(w, { number: w.pr.number, url: w.pr.url, state: 'open' });
    const transition = this.journal.read<{ changed: boolean; resting: boolean; nextTurn: boolean; nudge: boolean; kind?: TeamEventKind }>('observe', {
      previous: prev?.status,
      status: w.status,
      opening: prev?.prOpening,
      stillOpening: !!w.prOpening,
    });
    if (!transition.resting) this.idleSince.delete(w.id);
    else if (!this.idleSince.has(w.id)) this.idleSince.set(w.id, this.now());
    if (transition.nudge && w.lead) scheduleNudge(this.runtimeCtx, w.lead);
    if (!transition.changed) return;
    this.persist();
    if (transition.nextTurn) this.nextTurn(w.id);
    if (transition.resting) {
      this.leadRested(w.id);
      if (w.lead) scheduleNudge(this.runtimeCtx, w.lead);
    }
    const recipients = this.recipientsOf(w);
    const { kind } = transition;
    if (!recipients.length || !kind || (kind === 'done' && this.reported.delete(w.id))) return;
    const text = kind === 'needs_input' ? w.activity : kind === 'done' ? (w.task?.summary ?? w.activity) : w.exitCode !== undefined ? `exit code ${w.exitCode}` : undefined;
    for (const leadId of recipients) {
      const gating = kind === 'done' && leadId === w.lead && gateOn(this.runtimeCtx);
      const packet = gating ? wakePacket(this.runtimeCtx, 'done', leadId, w, { text: text ?? 'Finished its turn without sending a report.' }) : undefined;
      const event = this.push({ lead: leadId, worker: w.id, name: w.name, kind, ...(text ? { text } : {}), ...(leadId !== w.lead ? { watched: true as const } : {}) }, gating);
      if (packet) void gateEvent(this.runtimeCtx, event, packet);
    }
  }
  onPullState(w: WorkerInfo, pr: { number: number; url: string; title?: string; state: 'open' | 'merged' | 'closed'; createdAt?: number }, opts?: { excludeLead?: string; initialScan?: boolean }) {
    const key = `${w.id}:${pr.number}`;
    const prev = this.pullStates.get(key);
    const action = this.journal.read<'same' | 'remember' | 'announce'>('pull', { previous: prev, state: pr.state, initial: opts?.initialScan, workerAt: w.createdAt, startedAt: this.startedAt, createdAt: pr.createdAt });
    if (action === 'same') return;
    this.pullStates.set(key, pr.state);
    this.persist();
    if (action === 'remember') return;
    const recipients = this.recipientsOf(w).filter((leadId) => leadId !== opts?.excludeLead);
    if (!recipients.length) return;
    const verb = pr.state === 'open' ? 'Opened' : pr.state === 'merged' ? 'Merged' : 'Closed';
    const summary = `${verb} PR #${pr.number}${pr.title ? `: ${clip(pr.title, 140)}` : ''} (${pr.url})`;
    const status: ResultStatus = pr.state === 'closed' ? 'partial' : 'ok';
    const result: WorkerResult = { status, summary, artifacts: { prNumber: pr.number, prUrl: pr.url } };
    for (const leadId of recipients) this.push({ lead: leadId, worker: w.id, name: w.name, kind: 'pr', text: summary, prUrl: pr.url, result: cloneWorkerResult(result), ...(leadId !== w.lead ? { watched: true as const } : {}) });
  }
  nextTurn(id: string) {
    this.reported.delete(id);
    this.spoke.delete(id);
    if (this.journal.change<boolean>('nextTurn', id)) this.persist();
  }
  onWorkerGone(id: string) {
    const previous = this.known.get(id);
    const by = this.sending.get(id);
    const recipients = new Set<string>();
    if (previous?.lead) recipients.add(previous.lead);
    for (const [watcher, ids] of this.watched) if (ids.has(id)) recipients.add(watcher);
    for (const leadId of recipients)
      if ((leadId !== previous?.lead || by !== 'lead') && (this.workers.get(leadId) || this.workers.buildingAgent?.(leadId)))
        this.push({ lead: leadId, worker: id, name: previous?.name ?? id, kind: by === 'owner' ? 'sent_home' : 'left', ...(leadId !== previous?.lead ? { watched: true as const } : {}) });
    void (this.known.delete(id), this.idleSince.delete(id), clearTimeout(this.holdTimers.get(id)), this.holdTimers.delete(id));
    const hadNote = this.notes.delete(id);
    const hadSubagent = this.subagents.has(id);
    let droppedFormer = false;
    for (const [subId, rec] of this.subagents) if (rec.lead === id) void (this.subagents.delete(subId), (droppedFormer = true));
    const ownRec = this.subagents.get(id);
    if (ownRec && !this.workers.get(ownRec.lead) && !this.workers.buildingAgent?.(ownRec.lead)) void (this.subagents.delete(id), (droppedFormer = true));
    let hadWatch = this.watched.delete(id);
    for (const [watcher, ids] of this.watched)
      if (ids.delete(id)) {
        hadWatch = true;
        if (!ids.size) this.watched.delete(watcher);
      }
    let hadPullState = false;
    for (const key of [...this.pullStates.keys()]) if (key.startsWith(`${id}:`)) void (this.pullStates.delete(key), (hadPullState = true));
    this.reported.delete(id);
    this.spoke.delete(id);
    const changed = this.journal.change<boolean>('gone', id);
    void (clearTimeout(this.timers.get(id)), this.timers.delete(id));
    if (changed || hadNote || hadSubagent || droppedFormer || hadWatch || hadPullState) this.persist();
    if (previous?.lead) this.recheckHolds(previous.lead);
  }
  sendingHome<T>(id: string, by: 'lead' | 'owner', send: () => T): T {
    this.sending.set(id, by);
    try {
      return send();
    } finally {
      this.sending.delete(id);
    }
  }
  stop() {
    this.stopped = true;
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
    for (const t of this.holdTimers.values()) clearTimeout(t);
    void (this.holdTimers.clear(), this.journal.change('stop'));
  }
  eventBySeq(seq: number): TeamEvent | undefined {
    return this.journal.read<TeamEvent | null>('event', seq) ?? undefined;
  }
  subscribe(listener: (signal: TeamSignal) => void): () => void {
    return this.listeners.add(listener), () => this.listeners.delete(listener);
  }
  watchers(): number {
    return this.listeners.size;
  }
  latest(): number {
    return this.journal.read<number>('latest');
  }
  news(lead: string, filter: { after?: number; kinds?: ReadonlySet<TeamEventKind>; workers?: ReadonlySet<string>; unread?: boolean } = {}): TeamEvent[] {
    return this.journal.read<TeamEvent[]>('news', { lead, after: filter.after, unread: filter.unread, kinds: filter.kinds && [...filter.kinds], workers: filter.workers && [...filter.workers] });
  }
  markSeen(lead: string, seqs: Iterable<number>) {
    if (this.journal.change<boolean>('seen', { lead, ids: [...seqs] })) this.persist();
  }
  questions(lead: string): TeamEvent[] {
    return this.news(lead, { kinds: new Set(['question']) }).filter((e) => !e.answered && (this.workers.get(e.worker)?.lead === lead || this.isWatching(lead, e.worker)));
  }
  reports(lead: string, ref?: string): TeamEvent[] {
    const want = ref?.trim().toLowerCase();
    return this.news(lead, { kinds: new Set(['report', 'question']) }).filter((e) => !want || e.worker === want || e.name.toLowerCase() === want || e.name.replace(/ 🐚$/, '').toLowerCase() === want);
  }
  roster(lead: string): TeamMember[] {
    const safety = this.opts.git ? analyzeCheckoutSafety([this.floorTreeContext()]) : undefined;
    return this.followedOf(lead).map((w) => buildLiveMember(this.runtimeCtx, w, lead, safety?.perWorker.get(w.id)));
  }
  beforePrompt(w: WorkerInfo): string | undefined {
    return finishCheck(this.runtimeCtx, w, 'prompt')?.text;
  }
  beforeStop(w: WorkerInfo): string | undefined {
    if (this.opts.settings().officeMcp === false) return undefined;
    const lead = w.lead ? this.workers.get(w.lead) : undefined;
    if (lead) return this.spoke.has(w.id) ? undefined : officePrompt(this.opts.prompts, 'subagent.report', { lead: lead.name });
    if (!this.opts.settings().wakeLead) return undefined;
    const news = unnudged(this.runtimeCtx, w.id);
    const check = finishCheck(this.runtimeCtx, w, 'stop');
    check?.delivered();
    if (!news.length) return check?.text;
    void (this.journal.change('nudged', { lead: w.id, seq: news[news.length - 1].seq }), this.persist());
    return [officePrompt(this.opts.prompts, 'subagent.nudge', { news: newsWords(news) }), check?.text].filter(Boolean).join('\n\n');
  }
  leadRested(lead: string) {
    // Droid skips beforeStop on a Stop that follows a Stop reminder, so rest is the remaining checkpoint.
    if (unnudged(this.runtimeCtx, lead).length || this.teamOf(lead).length) scheduleNudge(this.runtimeCtx, lead);
  }
  hasNews(lead: string): boolean {
    return this.journal.read<boolean>('hasNews', lead);
  }
  inbox(lead: string, ack: readonly number[] = []): TeamEvent[] {
    if (ack.length) this.markSeen(lead, ack);
    return this.news(lead, { unread: true });
  }
  async handle(caller: WorkerInfo, raw: unknown): Promise<TeamReply> {
    const b = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    switch (b.action) {
      case 'whoami':
        return ok(this.whoami(caller));
      case 'status':
        return await handleStatus(
          this.runtimeCtx,
          caller,
          b,
          (w) => this.whoami(w),
          (l, s, k) => this.statusNews(l, s, k),
          this.latest(),
        );
      case 'board':
        return ok({ members: this.board(caller.lead ?? caller.id), you: caller.id });
      case 'note':
        return await handleNote(this.runtimeCtx, caller, b);
      case 'hire':
        return handleHire(this.runtimeCtx, caller, b);
      case 'models':
        return handleModels(this.runtimeCtx, caller);
      case 'models_list':
        return handleModels(this.runtimeCtx, caller, true);
      case 'merge':
        return handleMerge(this.runtimeCtx, caller, b);
      case 'pr':
        return handleOpenPull(this.runtimeCtx, caller, b);
      case 'diff':
        return handleDiff(this.runtimeCtx, caller, b);
      case 'log':
        return handleLog(this.runtimeCtx, caller, b);
      case 'send':
        return handleSend(this.runtimeCtx, caller, b);
      case 'switch_model':
        return handleSwitchModel(this.runtimeCtx, caller, b);
      case 'watch':
        return handleWatch(this.runtimeCtx, caller, b);
      case 'dismiss':
        return handleDismiss(this.runtimeCtx, caller, b);
      case 'report':
        return handleReport(this.runtimeCtx, caller, b);
      default:
        return no(400, 'Unknown action: use whoami, status, watch, hire, models, send, switch_model, dismiss or report');
    }
  }
  cannotHire(w: WorkerInfo): string | undefined {
    if (w.lead) {
      const boss = this.workers.get(w.lead)?.name ?? 'your lead';
      return `You're a subagent of ${boss}, and subagents can't hire their own: do your task yourself, or ask ${boss} with team_report and question: true`;
    }
    if (w.ssh) return 'SSH workers cannot hire office subagents: do the focused task itself in the remote checkout, or ask the owner to hire a local worker';
    if (isBuildingAgent(w)) return undefined;
    const s = this.opts.settings();
    return !s.on ? 'Subagents are turned off in this office (⚙️ Settings → Subagents & visits)' : w.kind !== 'agent' ? 'Only agents hire subagents' : undefined;
  }
  private whoami(w: WorkerInfo): Record<string, unknown> {
    const s = this.opts.settings();
    const why = this.cannotHire(w);
    const lead = w.lead ? this.workers.get(w.lead) : undefined;
    const team = this.teamOf(w.id).length;
    const watching = this.watchedOf(w.id).length;
    return {
      you: { id: w.id, name: w.name, desk: DESK_BY_ID.get(w.deskId)?.label ?? w.deskId, role: lead ? 'subagent' : team ? 'lead' : 'worker' },
      ...(lead ? { lead: { id: lead.id, name: lead.name } } : {}),
      canHire: !why,
      ...(why ? { why } : {}),
      subagents: team,
      ...(watching ? { watching } : {}),
      ...(isBuildingAgent(w) ? {} : { max: s.maxPerLead }),
      worktree: s.worktree && this.opts.git,
      wakeLead: s.wakeLead,
      ...(modelList(s) ? { models: modelList(s)!.length } : {}),
    };
  }
  async refuseSpawnModel(caller: WorkerInfo, model?: string, cloud = false): Promise<string | undefined> {
    return refuseSpawnModel(this.runtimeCtx, caller, model, cloud);
  }
  private teamOf(leadId: string): WorkerInfo[] {
    return this.workers
      .list()
      .filter((w) => w.lead === leadId)
      .sort((a, b) => a.createdAt - b.createdAt);
  }
  private watchedOf(leadId: string): WorkerInfo[] {
    const ids = this.watched.get(leadId);
    return !ids?.size
      ? []
      : this.workers
          .list()
          .filter((w) => w.lead !== leadId && ids.has(w.id))
          .sort((a, b) => a.createdAt - b.createdAt);
  }
  private followedOf(leadId: string): WorkerInfo[] {
    const ids = this.watched.get(leadId);
    return this.workers
      .list()
      .filter((w) => w.lead === leadId || !!ids?.has(w.id))
      .sort((a, b) => a.createdAt - b.createdAt);
  }
  board(lead: string): TeamBoardMember[] {
    return this.teamOf(lead)
      .map((w) => buildLiveMember(this.runtimeCtx, w, lead))
      .map((w) => formatBoardMember(w, this.notes.get(w.id)));
  }
  siblingSnapshot(lead: string, exclude: string): string | undefined {
    return formatSiblingSnapshot(this.board(lead).filter((w) => w.id !== exclude));
  }
  localTeammates(lead: string, rich = false): WakeTeammate[] {
    return localTeammates(this.runtimeCtx, lead, rich);
  }
  wakeLead(lead: string): WakeLeadView {
    return wakeLead(this.runtimeCtx, lead);
  }
  wakeContext(lead: string, sender: WorkerInfo): Pick<WakePacket, 'lead' | 'sender' | 'teammates'> {
    return wakeContext(this.runtimeCtx, lead, sender);
  }
  recheckHolds(lead: string) {
    recheckHolds(this.runtimeCtx, lead);
  }
  flushHolds() {
    flushHolds(this.runtimeCtx);
  }
  inspectWorker(w: WorkerInfo, precomputed?: { last?: TeamEvent; open?: TeamEvent }): WorkerInspection {
    return inspectWorker(this.runtimeCtx, w, precomputed);
  }
  async recheckIfRetrying(workers: readonly WorkerInfo[]): Promise<void> {
    return recheckIfRetrying(this.runtimeCtx, workers);
  }
  formerMatches(lead: string, ref: string): { id: string; name: string; worktree?: { path: string; branch: string; base?: string; from?: string } }[] {
    return formerMatches(this.runtimeCtx, lead, ref);
  }
  private canControlWatched(lead: WorkerInfo): boolean {
    return isBuildingAgent(lead) || Boolean(this.workers.buildingAgent?.(lead.id));
  }
  private remoteStatusNews(lead: string, kinds?: ReadonlySet<TeamEventKind>): TeamEvent[] {
    const { events, changed } = this.journal.change<{ events: TeamEvent[]; changed: boolean }>('remoteNews', { lead, kinds: kinds && [...kinds] });
    if (changed) this.persist();
    return events;
  }
  private statusNews(lead: WorkerInfo, since: number | undefined, kinds: ReadonlySet<TeamEventKind> | undefined) {
    if (lead.remote) return since === undefined ? this.remoteStatusNews(lead.id, kinds) : this.news(lead.id, { after: since, kinds });
    const news = this.news(lead.id, since === undefined ? { unread: true, kinds } : { after: since, kinds });
    return (
      this.markSeen(
        lead.id,
        news.map((e) => e.seq),
      ),
      news.map(formatStatusEvent)
    );
  }
  private push(e: Omit<TeamEvent, 'seq' | 'at' | 'gate'>, gated = false): TeamEvent {
    const event = this.journal.change<TeamEvent>('push', { event: e, gated, owner: this.known.get(e.worker)?.lead, now: this.now() });
    if (!gated) releaseHolds(this.runtimeCtx, e.lead);
    this.persist();
    if (!gated) scheduleNudge(this.runtimeCtx, e.lead);
    return this.emit({ type: 'event', event: { ...event } }), event;
  }
  private emit(signal: TeamSignal) {
    for (const listener of [...this.listeners])
      try {
        listener(signal);
      } catch (err) {
        console.error('Team listener failed:', err);
      }
  }
  private restore() {
    restoreTeamState(this.persistedState(), this.workers, this.now);
  }
  private persist() {
    if (this.stopped) return;
    persistTeamState(this.persistedState());
  }
}
