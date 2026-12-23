import { Engine } from '../rust-engine.js';
import { z } from 'zod';
import { canAnswer, menuTakesText } from '../../shared/asks.js';
import { permissionLine, questionPresentation } from '../../shared/ask-question.js';
import { DESK_BY_ID } from '../../shared/layout.js';
import type { WorkerInfo } from '../../shared/protocol.js';
import { formatImageLines, withImageOrigin, type OfficeImageRef } from '../office-images.js';
import { TEAM_EVENT_KINDS, type Team, type TeamEvent, type TeamEventKind, type TeamMember, type TeamViews, type WorkerResult } from '../team.js';
import { briefAge, formatForgeLines, formatTaskTag } from '../worker-status.js';
import type { WorkerManager } from '../workers.js';
import { formatBlockingSummary, formatQueueBrief } from '../worker-queue.js';
import type { OtherFloorWorker } from '../floor-watch.js';
import { mcpDeepLinkBase, questionDeepLink, withQuestionDeepLink, workerDeepLink } from './deep-links.js';
import { officeAccess, officeError, officeResult, ownFloor, type OfficeMcpAccess, type OfficeMcpCaller, type OfficeMcpDeps, type OfficeMcpServer, type OfficeProgress } from './index.js';
import { floorNamed } from '../remote-office.js';
export type TeamScope = {
  id: string;
  team: Pick<Team, 'handle' | Exclude<TeamViews, 'isWatching'>> & Partial<Pick<Team, 'isWatching'>>;
  workers: Pick<WorkerManager, 'get' | 'list'> & Partial<Pick<WorkerManager, 'screenLines' | 'screenMenu' | 'write'>>;
};
export const EVENT_FILTERS = [...TEAM_EVENT_KINDS, 'blocked'] as const;
const WAIT_FOR = [...EVENT_FILTERS, 'idle'] as const;
const WAIT_DEFAULT: (typeof WAIT_FOR)[number][] = ['report', 'question', 'pr', 'blocked', 'idle'];
const WAIT_DEFAULT_SEC = 30;
const WAIT_MAX_SEC = 600;
export const WAIT_HOLD_MAX_SEC = 90;
const eventsPolicy = new Engine('events');
const HISTORY_MAX = 20;
export const DETAIL_LEVELS = ['compact', 'full'] as const;
export type DetailLevel = (typeof DETAIL_LEVELS)[number];
export const STATUS_INCLUDE_GROUPS = ['tools', 'forge', 'notes', 'paths', 'reports', 'links'] as const;
export type StatusIncludeGroup = (typeof STATUS_INCLUDE_GROUPS)[number];
export const STATUS_SECTIONS = ['workers', 'news', 'floor'] as const;
export type StatusSection = (typeof STATUS_SECTIONS)[number];
export const DEFAULT_STATUS_SECTIONS: readonly StatusSection[] = ['workers', 'news'];
export const WAIT_SECTIONS = ['events', 'questions', 'workers'] as const;
export type WaitSection = (typeof WAIT_SECTIONS)[number];
export const DEFAULT_WAIT_SECTIONS: readonly WaitSection[] = ['events', 'questions'];
export type CompactOptions = { detail?: DetailLevel; include?: readonly StatusIncludeGroup[]; multiFloor?: boolean; imageOrigin?: string; linkBase?: string };
export const resolveDetail = (detail?: DetailLevel, verbose?: boolean): DetailLevel => (detail !== undefined ? detail : verbose === true ? 'full' : 'compact');
export const includeSet = (detail: DetailLevel, include?: readonly StatusIncludeGroup[]): ReadonlySet<StatusIncludeGroup> => (detail === 'full' ? new Set(STATUS_INCLUDE_GROUPS) : new Set(include ?? []));
const eventId = (floor: string, seq: number) => `team:${floor}:${seq}`;
const iso = (at: number) => new Date(at).toISOString();
export function eventKinds(filters: readonly string[] | undefined): Set<TeamEventKind> | undefined {
  if (!filters) return undefined;
  return new Set(eventsPolicy.call<TeamEventKind[]>('kinds', { filters, kinds: TEAM_EVENT_KINDS }));
}
export function parseCursor(value: string, own: string | undefined): Map<string, number> | undefined {
  const entries = eventsPolicy.call<[string, number][] | null>('cursor', { value, own });
  return entries ? new Map(entries) : undefined;
}
export const cursorOf = (latest: Record<string, number>): string => eventsPolicy.call('cursorOf', latest);
export { withImageOrigin };
export type CompactPull = { number: number; state?: NonNullable<TeamMember['prStatus']>['state']; checks?: NonNullable<TeamMember['prStatus']>['checks']; url?: string };
export type CompactModelAlert = { state: NonNullable<TeamMember['modelStatus']>['state']; summary: string };
type Member = TeamMember & { terminal?: string; terminalUnavailable?: string };
type EventInput = Pick<TeamEvent, 'seq' | 'kind' | 'worker' | 'name' | 'at' | 'text' | 'options' | 'progress' | 'watched' | 'images' | 'result' | 'pushedSha' | 'prUrl'>;
export type CompactWorker = Pick<TeamMember, 'id' | 'name' | 'state'> &
  Partial<
    Pick<
      Member,
      | 'status'
      | 'desk'
      | 'task'
      | 'plan'
      | 'activity'
      | 'watched'
      | 'awaitingJob'
      | 'currentTool'
      | 'lastTool'
      | 'lastActivityAt'
      | 'silentForMs'
      | 'retryingModel'
      | 'modelError'
      | 'blockingTool'
      | 'queuedMessages'
      | 'areas'
      | 'note'
      | 'model'
      | 'effort'
      | 'branch'
      | 'cwd'
      | 'sharedCheckout'
      | 'warnings'
      | 'prStatus'
      | 'releaseRun'
      | 'terminal'
      | 'terminalUnavailable'
    >
  > & {
    floor?: string;
    doing?: string;
    taskLabel?: TeamMember['taskLabel'] | { stale: true };
    modelStatus?: TeamMember['modelStatus'] | CompactModelAlert;
    queuedCount?: number;
    worktree?: string;
    from?: string;
    pr?: CompactPull;
    ci?: TeamMember['ci'] | 'failed';
    lastReportId?: string;
    lastReportKind?: string;
    lastReportSummary?: string;
    resultStatus?: WorkerResult['status'];
    lastReportAt?: string;
    lastReportText?: string;
    images?: OfficeImageRef[];
    result?: WorkerResult;
    openQuestionId?: string;
    deepLink?: string;
    questionDeepLink?: string;
  };
export type CompactEvent = Omit<EventInput, 'seq' | 'at' | 'images'> & { id: string; at: string; floor?: string; summary?: string; images?: OfficeImageRef[]; imageCount?: number; resultStatus?: WorkerResult['status'] };
export type CompactFloorWorker = Pick<OtherFloorWorker, 'id' | 'name' | 'status' | 'kind' | 'floor'> & Partial<OtherFloorWorker> & { deepLink?: string };
export function compactWorker(m: Member, floor: string, optsOrOrigin?: CompactOptions | string): CompactWorker {
  const opts = typeof optsOrOrigin === 'string' ? { imageOrigin: optsOrOrigin } : (optsOrOrigin ?? {});
  const inc = includeSet(opts.detail ?? 'compact', opts.include);
  const openQuestionId = m.openQuestion !== undefined ? eventId(floor, m.openQuestion) : undefined;
  return eventsPolicy.call('project.worker', {
    member: m,
    floor,
    detail: opts.detail,
    include: opts.include,
    multiFloor: opts.multiFloor,
    images: inc.has('reports') ? withImageOrigin(m.report?.images, opts.imageOrigin) : undefined,
    lastReportAt: inc.has('reports') && m.report ? iso(m.report.at) : undefined,
    deepLink: inc.has('links') ? workerDeepLink(m.id, floor || undefined, opts.linkBase) : undefined,
    questionDeepLink: inc.has('links') ? questionDeepLink(m.id, floor || undefined, openQuestionId, opts.linkBase) : undefined,
  });
}
export function compactEvent(e: EventInput, floor: string, optsOrVerbose: CompactOptions | boolean = false, imageOrigin?: string): CompactEvent {
  const opts: CompactOptions = typeof optsOrVerbose === 'boolean' ? { detail: optsOrVerbose ? 'full' : 'compact', multiFloor: true, imageOrigin } : optsOrVerbose;
  const images = includeSet(opts.detail ?? 'compact', opts.include).has('reports') ? withImageOrigin(e.images, opts.imageOrigin ?? imageOrigin) : undefined;
  return eventsPolicy.call('project.event', { event: e, at: iso(e.at), floor, images, detail: opts.detail, include: opts.include, multiFloor: opts.multiFloor });
}
export function compactFloorWorker(worker: OtherFloorWorker, defaultFloorId: string | undefined, opts?: CompactOptions): CompactFloorWorker {
  const links = includeSet(opts?.detail ?? 'compact', opts?.include).has('links');
  return eventsPolicy.call('project.floor', { worker, detail: opts?.detail, include: opts?.include, deepLink: links ? workerDeepLink(worker.id, worker.floor || defaultFloorId || undefined, opts?.linkBase) : undefined });
}
export function compactFloorWorkersText(workers: readonly CompactFloorWorker[]): string[] {
  return eventsPolicy.call('project.floorText', workers);
}
export function resultDetailLines(result: WorkerResult | undefined): string[] {
  return eventsPolicy.call('project.result', result);
}
export function compactWorkerText(w: CompactWorker): string {
  const forge = formatForgeLines({ pr: w.prStatus, ci: typeof w.ci === 'object' ? w.ci : undefined, releaseRun: w.releaseRun });
  const tag = w.taskLabel && 'source' in w.taskLabel ? formatTaskTag(w.taskLabel) : w.taskLabel?.stale ? ' [stale label]' : '';
  return eventsPolicy.call('project.workerText', {
    worker: w,
    forge,
    tag,
    queue: w.queuedMessages ? formatQueueBrief(w.queuedMessages) : undefined,
    blocking: w.blockingTool ? formatBlockingSummary(w.blockingTool) : undefined,
    running: w.currentTool ? briefAge(w.currentTool.runningForMs) : undefined,
    silent: w.silentForMs !== undefined ? briefAge(w.silentForMs) : undefined,
  });
}
export function compactEventText(e: CompactEvent): string {
  return eventsPolicy.call('project.eventText', e);
}
function teamScopes(caller: OfficeMcpCaller, deps: OfficeMcpDeps, floor?: string): TeamScope[] | string {
  if (caller.building && deps.remote) {
    const all = deps.remote.floors();
    if (floor === undefined) return all.length ? all : 'No floor is open.';
    const named = floorNamed(all, floor);
    return typeof named === 'string' ? named : [named];
  }
  const own = ownFloor(caller);
  return floor && floor !== own.id ? 'Floor workers manage only their own floor' : [own];
}
function watchedWorkers(scopes: TeamScope[], lead: string, names: readonly string[] | undefined): Set<string> | string | undefined {
  if (!names?.length) return undefined;
  const workers = scopes.flatMap((s) =>
    s.workers
      .list()
      .filter((w) => w.lead === lead || s.team.isWatching?.(lead, w.id))
      .map(({ id, name }) => ({ id, name })),
  );
  const result = eventsPolicy.call<string | string[]>('watched', { names, workers });
  return typeof result === 'string' ? result : new Set(result);
}
const deskLabel = (w: WorkerInfo) => DESK_BY_ID.get(w.deskId)?.label ?? w.deskId;
const desk = (w: WorkerInfo | undefined) => (w ? { desk: deskLabel(w) } : {});
export type QuestionOption = { id: string; label: string; description?: string; selected?: boolean };
export type OpenQuestion = {
  id: string;
  kind: 'team' | 'terminal' | 'permission';
  worker: string;
  name: string;
  floor: string;
  desk?: string;
  at?: string;
  question: string;
  options: QuestionOption[];
  multiSelect: boolean;
  takesText: boolean;
  answerable: boolean;
  why?: string;
};
export function terminalQuestion(scope: TeamScope, w: WorkerInfo): OpenQuestion | undefined {
  if (w.status !== 'needs_input' || w.kind !== 'agent' || w.cloud) return undefined;
  const permission = w.ask?.kind === 'permission';
  const menu = !permission && w.ask?.kind === 'question' && scope.workers.write && canAnswer(w, scope.workers.screenLines?.(w.id)) ? scope.workers.screenMenu?.(w.id) : undefined;
  return eventsPolicy.call('question.terminal', {
    worker: w.id,
    name: w.name,
    floor: scope.id,
    desk: deskLabel(w),
    at: w.waitingSince ? iso(w.waitingSince) : undefined,
    activity: w.activity,
    ask: w.ask?.kind,
    permission: w.ask?.kind === 'permission' ? permissionLine(w.ask) : undefined,
    menu,
    shown: menu ? questionPresentation(menu, [], w.ask) : undefined,
    takesText: menu ? menuTakesText(menu) : undefined,
  });
}
const openQuestions = (scopes: TeamScope[], lead: string, watched?: ReadonlySet<string>): OpenQuestion[] =>
  scopes.flatMap((s) => {
    const asked = s.team
      .questions(lead)
      .filter((e) => !watched || watched.has(e.worker))
      .map((e) => eventsPolicy.call<OpenQuestion>('question.team', { floor: s.id, seq: e.seq, worker: e.worker, name: e.name, ...desk(s.workers.get(e.worker)), at: iso(e.at), text: e.text, options: e.options }));
    const terminal = s.workers
      .list()
      .filter((w) => (w.lead === lead || s.team.isWatching?.(lead, w.id)) && (!watched || watched.has(w.id)))
      .flatMap((w) => terminalQuestion(s, w) ?? []);
    return [...asked, ...terminal];
  });
const questionText = (q: OpenQuestion): string => eventsPolicy.call('question.text', q);
function compactQuestion(q: OpenQuestion, opts: { full: boolean; links: boolean; linkBase?: string }): OpenQuestion & { deepLink?: string } {
  const { desk: _desk, at: _at, ...core } = q;
  return { ...core, ...(opts.full && q.desk ? { desk: q.desk } : {}), ...(opts.full && q.at ? { at: q.at } : {}), ...(opts.links ? { deepLink: questionDeepLink(q.worker, q.floor || undefined, q.id, opts.linkBase) } : {}) };
}
const workerOut = z.looseObject({
  id: z.string(),
  name: z.string(),
  floor: z.string().optional(),
  desk: z.string().optional(),
  state: z.string(),
  status: z.string().optional(),
  task: z.string().optional(),
  doing: z.string().optional(),
  areas: z.array(z.string()).optional(),
  note: z.object({ text: z.string(), at: z.number() }).optional(),
  branch: z.string().optional(),
  worktree: z.string().optional(),
  lastReportId: z.string().optional(),
  lastReportAt: z.string().optional(),
  lastReportSummary: z.string().optional(),
  openQuestionId: z.string().optional(),
  deepLink: z.string().optional(),
  questionDeepLink: z.string().optional(),
});
const eventOut = z.looseObject({ id: z.string(), kind: z.string(), worker: z.string(), name: z.string(), floor: z.string().optional(), at: z.string(), summary: z.string().optional(), text: z.string().optional() });
const questionOut = z.looseObject({
  id: z.string(),
  kind: z.enum(['team', 'terminal', 'permission']),
  worker: z.string(),
  name: z.string(),
  floor: z.string(),
  question: z.string(),
  options: z.array(z.looseObject({ id: z.string(), label: z.string() })),
  multiSelect: z.boolean(),
  takesText: z.boolean(),
  answerable: z.boolean(),
  why: z.string().optional(),
  deepLink: z.string().optional(),
});
const statusOutput = { workers: z.array(workerOut), news: z.array(eventOut), cursor: z.string() };
const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const cursorArg = z.string().trim().min(1).max(4000).describe('Cursor or team:<floor>:<seq> id; considers events after it.');
export const floorArg = z.string().trim().min(1).max(4096).optional().describe('Building agents only (floor workers omit): floor id, name, or path.');
const mayWait: OfficeMcpAccess = (c) => officeAccess.team(c) ?? (c.worker.remote || !c.settings.wakeLead ? undefined : 'Wake the lead is on, so a wake note tells you when your team has news: end your turn instead of waiting.');
export function register(server: OfficeMcpServer, deps: OfficeMcpDeps): void {
  const waiting = new Engine('events');
  server.tool(
    {
      name: 'team_wait',
      description:
        'Wait for matching team events or state transitions. For local leads, available when Wake the lead is off. Local waits mark matching events seen even when omitted from the response; external waits without a cursor start at the latest event and do not acknowledge the inbox. Reuse a cursor with the same filters.',
      inputSchema: z.object({
        until: z
          .array(z.enum(WAIT_FOR))
          .min(1)
          .max(WAIT_FOR.length)
          .optional()
          .describe(`Event kinds, blocked, or idle. Default ${WAIT_DEFAULT.join(', ')}.`),
        workers: z.array(z.string().trim().min(1).max(128)).min(1).max(20).optional().describe('Subagent or watched worker names or ids; omit for all.'),
        timeoutSec: z
          .number()
          .int()
          .min(1)
          .max(WAIT_MAX_SEC)
          .optional()
          .describe(`Max seconds (default ${WAIT_DEFAULT_SEC}, max ${WAIT_MAX_SEC}; holds up to ${WAIT_HOLD_MAX_SEC}s per call under client timeouts, returning matched: false + cursor to continue).`),
        since: cursorArg.optional(),
        floor: floorArg,
        detail: z.enum(DETAIL_LEVELS).optional().describe('compact (default) or full (includes all field groups and full event text).'),
        include: z.array(z.enum(STATUS_INCLUDE_GROUPS)).min(1).max(STATUS_INCLUDE_GROUPS.length).optional().describe('Additional fields in compact mode.'),
        sections: z.array(z.enum(WAIT_SECTIONS)).min(1).max(WAIT_SECTIONS.length).optional().describe('Sections to return (default: events, questions; add workers for fleet roster).'),
        verbose: z.boolean().optional().describe('Deprecated alias for detail (true -> full, false -> compact).'),
      }),
      outputSchema: z.looseObject({
        matched: z.boolean(),
        reason: z.string(),
        waitedMs: z.number(),
        capped: z.boolean().optional(),
        events: z.array(eventOut).optional(),
        questions: z.array(questionOut).optional(),
        workers: statusOutput.workers.optional(),
        cursor: statusOutput.cursor,
      }),
      annotations: { ...readOnly, readOnlyHint: false, idempotentHint: false },
    },
    mayWait,
    async (args, caller, signal, progress) => {
      const scopes = teamScopes(caller, deps, args.floor);
      if (typeof scopes === 'string') return officeError(scopes);
      const lead = caller.worker.id;
      const watched = watchedWorkers(scopes, lead, args.workers);
      if (typeof watched === 'string') return officeError(watched);
      const since = args.since === undefined ? undefined : parseCursor(args.since, caller.floor?.id);
      if (args.since !== undefined && !since) return officeError('since takes a cursor from an earlier team status or team_wait, or one team:<floor>:<seq> event id.');
      const team = () =>
        scopes.flatMap((s) =>
          s.workers
            .list()
            .filter((w) => (w.lead === lead || s.team.isWatching?.(lead, w.id)) && (!watched || watched.has(w.id)))
            .map((w) => ({ id: w.id, kind: w.kind, status: w.status, cloud: !!w.cloud, askKind: w.ask?.kind, waitingSince: w.waitingSince, questions: w.ask?.kind === 'question' ? w.ask.questions : undefined })),
        );
      const until = args.until ?? WAIT_DEFAULT;
      const requestedSec = args.timeoutSec ?? WAIT_DEFAULT_SEC;
      const wait = waiting.call<{ error: string } | { id: number; holdMs: number; capped: boolean }>('wait.open', {
        lead,
        until,
        team: team(),
        requestedMs: requestedSec * 1000,
        overrideMs: deps.waitHoldMaxMs,
        maxMs: WAIT_HOLD_MAX_SEC * 1000,
      });
      if ('error' in wait) return officeError(wait.error);
      const { id } = wait;
      try {
        const kinds = eventKinds(until);
        const after = new Map(scopes.map((s) => [s.id, since?.has(s.id) ? since.get(s.id)! : caller.worker.remote ? s.team.latest() : undefined]));
        const news = () => scopes.flatMap((s) => s.team.news(lead, { after: after.get(s.id), unread: after.get(s.id) === undefined, kinds, workers: watched }).map((e) => ({ e, floor: s.id })));
        const reasonOf = (events: Matched['events']) => waiting.call<string | null>('wait.check', events.length ? { id, event: events[0].e.kind } : { id, team: team() });
        const started = performance.now();
        const outcome = await waitFor(scopes, {
          signal,
          progress,
          tick: () => waiting.call<Tick>('wait.tick', { id, elapsed: Math.floor(performance.now() - started) }),
          check: () => {
            const events = news();
            const reason = reasonOf(events);
            return reason ? { reason, events } : undefined;
          },
        });
        if (signal.aborted) return officeError('Wait cancelled.');
        const found = news();
        const reason = outcome?.reason ?? (found.length ? reasonOf(found) : null);
        const floors = scopes.map((s) => s.id);
        const latest = Object.fromEntries(scopes.map((s) => [s.id, s.team.latest()]));
        const result = waiting.call<{ headline: string; body: { matched: boolean; reason: string; capped?: true; cursor: string }; seen: Record<string, number[]> }>('wait.finish', {
          id,
          reason,
          floors,
          latest,
          remote: !!caller.worker.remote,
          events: found.map(({ e, floor }) => ({ floor, seq: e.seq })),
        });
        for (const scope of scopes) if (Object.hasOwn(result.seen, scope.id)) scope.team.markSeen(lead, result.seen[scope.id]);
        const detail = resolveDetail(args.detail, args.verbose);
        const full = detail === 'full';
        const inc = includeSet(detail, args.include);
        const sections = new Set<WaitSection>(args.sections ?? DEFAULT_WAIT_SECTIONS);
        const multiFloor = Boolean(caller.building) || scopes.length > 1;
        const imageOrigin = caller.remoteOrigin ?? (deps.images ?? deps.remote?.images)?.origin();
        const linkBase = mcpDeepLinkBase(deps);
        const compactOpts: CompactOptions = { detail, include: args.include, multiFloor, imageOrigin, linkBase };
        const events = sections.has('events') ? found.map(({ e, floor }) => compactEvent(e, floor, compactOpts)) : undefined;
        const questions = sections.has('questions') ? openQuestions(scopes, lead, watched).map((q) => compactQuestion(q, { full, links: inc.has('links'), linkBase })) : undefined;
        const workers = sections.has('workers')
          ? scopes.flatMap((s) =>
              s.team
                .roster(lead)
                .filter((m) => !watched || watched.has(m.id))
                .map((m) => compactWorker(m, s.id, compactOpts)),
            )
          : undefined;
        const body = { ...result.body, waitedMs: Math.floor(performance.now() - started), ...(events ? { events } : {}), ...(questions ? { questions } : {}), ...(workers ? { workers } : {}) };
        return officeResult(
          [
            result.headline,
            ...(events ? events.map(compactEventText) : []),
            ...(questions?.length ? [`Questions waiting on you:\n${questions.map(questionText).join('\n')}`] : []),
            ...(workers ? (workers.length ? workers.map(compactWorkerText) : ['You have no subagents.']) : []),
            `Cursor: ${body.cursor}`,
          ].join('\n'),
          body,
        );
      } finally {
        waiting.call('wait.close', { id });
      }
    },
  );
  server.tool(
    {
      name: 'team_report_get',
      description: 'Read one full subagent report or question (by id or worker’s latest) plus recent history, read-only.',
      inputSchema: z.object({ worker: z.string().trim().min(1).max(128).optional().describe('Subagent name or id.'), id: z.string().trim().min(1).max(200).optional().describe('Event id (team:<floor>:<seq>).'), floor: floorArg }),
      outputSchema: z.looseObject({ report: eventOut, history: z.array(eventOut) }),
      annotations: readOnly,
    },
    officeAccess.team,
    (args, caller) => {
      if (!args.worker && !args.id) return officeError('Name the subagent with worker, or give a report id.');
      const scopes = teamScopes(caller, deps, args.floor);
      if (typeof scopes === 'string') return officeError(scopes);
      const lead = caller.worker.id;
      const wanted = args.id === undefined ? undefined : parseCursor(args.id, caller.floor?.id);
      if (args.id !== undefined && (wanted?.size !== 1 || args.id.includes(','))) return officeError('id takes one event id, such as team:<floor>:<seq> from lastReportId.');
      const [floor, seq] = wanted ? [...wanted][0] : [];
      const found = scopes.flatMap((s) => s.team.reports(lead, args.worker).map((e) => ({ e, floor: s.id })));
      const onTeam = scopes.flatMap((s) =>
        s.workers
          .list()
          .filter((w) => w.lead === lead || s.team.isWatching?.(lead, w.id))
          .map((w) => w.id),
      );
      const index = eventsPolicy.call<number | string>('report', { id: args.id, worker: args.worker, floor, seq, multi: scopes.length > 1, onTeam, reports: found.map(({ e, floor }) => ({ floor, seq: e.seq, worker: e.worker })) });
      if (typeof index === 'string') return officeError(index);
      const pick = found[index];
      const imageOrigin = caller.remoteOrigin ?? (deps.images ?? deps.remote?.images)?.origin();
      const history = scopes.flatMap((s) => s.team.reports(lead, pick.e.worker).map((e) => compactEvent(e, s.id, false, imageOrigin))).slice(-HISTORY_MAX);
      const report = compactEvent(pick.e, pick.floor, true, imageOrigin);
      const linkBase = mcpDeepLinkBase(deps);
      const deepLink = report.kind === 'question' ? questionDeepLink(report.worker, report.floor || undefined, report.id, linkBase) : workerDeepLink(report.worker, report.floor || undefined, linkBase);
      return officeResult(
        [
          `${report.kind === 'question' ? 'Question' : report.progress ? 'Progress report (not finished)' : 'Report'} ${report.id} from ${report.name} at ${report.at}:`,
          pick.e.text ?? '',
          ...resultDetailLines(pick.e.result),
          ...formatImageLines(report.images),
          ...(history.length > 1 ? [`History:\n${history.map(compactEventText).join('\n')}`] : []),
        ].join('\n'),
        { report, history, deepLink },
      );
    },
  );
  server.tool(
    {
      name: 'questions_list',
      description: 'List open team questions and terminal prompts. Permission prompts require the owner and are marked unanswerable.',
      inputSchema: z.object({ workers: z.array(z.string().trim().min(1).max(128)).min(1).max(20).optional().describe('Subagent or watched worker names or ids; omit for all.'), floor: floorArg }),
      outputSchema: z.looseObject({ questions: z.array(questionOut) }),
      annotations: readOnly,
    },
    officeAccess.team,
    (args, caller) => {
      const scopes = teamScopes(caller, deps, args.floor);
      if (typeof scopes === 'string') return officeError(scopes);
      const watched = watchedWorkers(scopes, caller.worker.id, args.workers);
      if (typeof watched === 'string') return officeError(watched);
      const questions = openQuestions(scopes, caller.worker.id, watched).map((q) => withQuestionDeepLink(q, mcpDeepLinkBase(deps)));
      return officeResult(questions.length ? questions.map(questionText).join('\n\n') : 'No questions are waiting on you.', { questions });
    },
  );
  server.tool(
    {
      name: 'question_answer',
      description: 'Answer an open question. Team questions accept a choice and/or text. Terminal answers must match the current menu; only multi-select choices can be combined with text. Permission prompts cannot be answered here.',
      inputSchema: z.object({
        questionId: z.string().trim().min(1).max(400).describe('Question id from questions_list.'),
        optionId: z.string().trim().min(1).max(8).optional().describe('Single option id.'),
        optionIds: z.array(z.string().trim().min(1).max(8)).max(9).optional().describe('Multi-select option ids.'),
        text: z.string().trim().min(1).max(20_000).optional().describe('Typed answer.'),
      }),
      outputSchema: z.looseObject({ answered: z.boolean(), questionId: z.string(), worker: z.string() }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    officeAccess.team,
    async (args, caller, signal) => {
      const target = eventsPolicy.call<string | { floor: string; seq: number } | { floor: string; worker: string }>('question.route', { args });
      if (typeof target === 'string') return officeError(target);
      const scopes = teamScopes(caller, deps);
      if (typeof scopes === 'string') return officeError(scopes);
      const lead = caller.worker.id;
      const done = (name: string, worker: string) => officeResult(`Answered ${name}'s question.`, { answered: true, questionId: args.questionId, worker });
      const scope = scopes.find((s) => s.id === target.floor);
      if ('seq' in target) {
        const asked = scope?.team.questions(lead).find((e) => e.seq === target.seq);
        const effect = eventsPolicy.call<string | { action: 'send'; worker: string; text: string }>('question.teamAnswer', { args, asked: asked && { worker: asked.worker, options: asked.options } });
        if (typeof effect === 'string') return officeError(effect);
        if (!scope || !asked) return officeError('That question is no longer open.');
        const result = await scope.team.handle(caller.worker, effect);
        return result.status >= 400 ? officeError(typeof result.body.error === 'string' ? result.body.error : 'The answer could not be sent.') : done(asked.name, asked.worker);
      }
      const w = scope?.workers.get(target.worker);
      const authorized = !!w && (w.lead === lead || !!(caller.building && scope?.team.isWatching?.(lead, w.id)));
      const now = authorized && scope && w ? terminalQuestion(scope, w) : undefined;
      const shown = now?.answerable && scope && w ? scope.workers.screenMenu?.(w.id) : undefined;
      const reply = eventsPolicy.call<string | { choice?: number; choices?: number[]; text?: string }>('question.terminalAnswer', { args, authorized, now, shown });
      if (typeof reply === 'string') return officeError(reply);
      if (!scope || !w || !shown) return officeError('The question changed or was already answered, so nothing was sent.');
      const error = await deps.answers.answer(w.id, shown, reply, {
        worker: () => scope.workers.get(w.id),
        lines: () => scope.workers.screenLines?.(w.id),
        menu: () => scope.workers.screenMenu?.(w.id),
        write: (data) => scope.workers.write?.(w.id, data),
        live: () => !signal.aborted,
      });
      return error ? officeError(error) : done(w.name, w.id);
    },
  );
}
type Matched = { reason: string; events: { e: TeamEvent; floor: string }[] };
type Tick = { done?: boolean; delay: number; progress?: number };
// The planner chooses the next deadline. Only the live event loop owns
// listener references, cancellation and the single timeout handle.
function waitFor(scopes: TeamScope[], opts: { check(): Matched | undefined; tick(): Tick; signal: AbortSignal; progress: OfficeProgress }): Promise<Matched | undefined> {
  const first = opts.check();
  if (first || opts.signal.aborted) return Promise.resolve(first);
  return new Promise((resolve, reject) => {
    let finished = false;
    let timer: NodeJS.Timeout | undefined;
    const unsubscribe: (() => void)[] = [];
    const finish = (value?: Matched, error?: unknown) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      opts.signal.removeEventListener('abort', aborted);
      for (const off of unsubscribe) off();
      if (error) reject(error);
      else resolve(value);
    };
    const aborted = () => finish();
    const schedule = () => {
      if (finished) return;
      try {
        const tick = opts.tick();
        if (tick.done) return finish();
        if (tick.progress !== undefined) opts.progress(tick.progress, 'Waiting for your team');
        if (!finished) timer = setTimeout(schedule, tick.delay);
      } catch (err) {
        finish(undefined, err);
      }
    };
    const check = () => {
      if (finished) return;
      try {
        const found = opts.check();
        if (found) finish(found);
      } catch (err) {
        finish(undefined, err);
      }
    };
    opts.signal.addEventListener('abort', aborted, { once: true });
    try {
      for (const scope of scopes) {
        const off = scope.team.subscribe(check);
        if (finished) {
          off();
          return;
        }
        unsubscribe.push(off);
      }
      if (opts.signal.aborted) return finish();
      schedule();
    } catch (err) {
      finish(undefined, err);
    }
  });
}
