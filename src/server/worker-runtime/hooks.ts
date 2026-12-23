import { Engine } from '../rust-engine.js';
import type { WorkerInfo, WorkerStatus } from '../../shared/protocol.js';
import { inputQuestions, permissionLine } from '../../shared/ask-question.js';
import { toolRefresh, type ToolRefresh } from '../hook-refresh.js';
import { FAILS_TO_DESPAIR, outputFailed, toolAction } from '../../shared/actions.js';
import { OFFICE_SAYS, withoutReminders } from '../../shared/prompts.js';
import { readDroidQueue } from '../../shared/droid-queue.js';
import { readDroidScreen, SCREEN_SETTLE_MS } from '../droid-screen.js';
import { type PendingExecute, pendingExecutes } from './background.js';
import { screenRows, type Worker } from './state.js';
import { HOOK_EVENTS, HOOK_VERSION } from './hook-transport.js';
import { describeTool, permissionAsk, truncate } from './activity.js';
import type { WorkerDelivery } from './delivery.js';
type HookContext = {
  get(id: string): Worker | undefined;
  closing(): boolean;
  persist(): void;
  update(worker: Worker): void;
  setStatus(worker: Worker, status: WorkerStatus): void;
  setup(worker: Worker, report: Record<string, unknown>): boolean;
  refreshModel(worker: Worker): void;
  syncBranch(worker: Worker): Promise<void>;
  tool(workerId: string, refresh: ToolRefresh): void;
  notePrompt(worker: Worker, text: string): void;
  /** Context for the submission Droid is about to run; `prompt` is its text as submitted. */
  beforePrompt?(info: WorkerInfo, prompt: string | undefined): string | undefined;
  onTurnStart?(info: WorkerInfo): void;
  onStop?(info: WorkerInfo): void;
  onTurnProgress?(info: WorkerInfo): void;
  sessionStart?(info: WorkerInfo): string | undefined;
  beforeStop(info: WorkerInfo): string | undefined;
  /** Why the office refuses this tool call right now, if it does. */
  beforeTool?(info: WorkerInfo, tool: string): string | undefined;
  nextTurn(info: WorkerInfo): void;
  delivery: Pick<WorkerDelivery, 'sendLaunchPrompt' | 'takeOutbox'>;
  /** Office decisions with no status change of their own, for local telemetry. */
  trace?(worker: Worker, d: Record<string, unknown>): void;
  /** The worker ended its turn and now waits only for a background Execute's result. */
  backgroundHeld?(worker: Worker): void;
};
type BackgroundCheck = 'stop' | 'idle_prompt' | 'screen';
export const STOP_GRACE_MS = 1200;
const COMPACTING = 'Compacting its conversation';
export const ASK_TOOLS = new Set<unknown>(['AskUser', 'AskUserQuestion', 'request_user_input']);
const terminal = new Engine('terminal');
type HookPlan = {
  operation: 'startTool' | 'finishTool' | 'endTool' | 'notify' | 'working' | 'ignore' | 'compacted' | 'start' | 'prompt' | 'stop' | 'childDone' | 'compacting' | 'idle';
  child: boolean;
  sub: boolean;
  replies: boolean;
  refreshAfter: boolean;
  identity?: string;
  activity?: string;
  hookAt: number;
  transcript?: string;
  endBackground: boolean;
  clear: boolean;
  explicitClear: boolean;
  complete: boolean;
  afterTask: boolean;
  childDone: boolean;
  refresh: boolean;
};
type BackgroundAction = 'probe' | 'ignore' | 'hold' | 'first' | 'extend' | 'clear';
export class WorkerHooks {
  constructor(
    private context: HookContext,
    private pending: (session: string, now: number) => readonly PendingExecute[] = pendingExecutes,
  ) {}
  accept(w: Worker, event: string, payload: unknown, from: { version: number } | { at: number }): string | undefined {
    if (!payload || typeof payload !== 'object') return undefined;
    const report = payload as Record<string, unknown>;
    if (report.hook_event_name !== event) return undefined;
    if (event === 'WorktreeSetup') return this.context.setup(w, report) ? '' : undefined;
    if (typeof report.session_id !== 'string') return undefined;
    const session = report.session_id;
    const caller = typeof report.calling_session_id === 'string' && report.calling_session_id ? report.calling_session_id : undefined;
    const plan = terminal.call<HookPlan | null>('hook.enter', {
      event,
      session,
      caller,
      events: HOOK_EVENTS,
      reported: report.hook_event_name,
      kind: w.info.kind,
      name: w.info.name,
      current: w.info.sessionId,
      source: report.source,
      hired: w.hiredSession,
      fork: w.pendingFork?.sessionId,
      status: w.info.status,
      blocked: w.bootBlocked,
      knownCaller: caller && w.subSessions.has(caller),
      knownSub: w.subSessions.has(session),
      ...from,
      supported: HOOK_VERSION,
      notification: report.notification_type,
      tool: report.tool_name,
      toolInProgress: w.currentTool?.name,
      askingSession: w.asking?.session,
      legacy: ('version' in from ? from.version : w.hookVersion) < HOOK_VERSION,
      rewind: !!w.rewind,
      rewindFork: w.rewindFork,
      now: Date.now(),
      transcript: report.transcript_path,
      taskName: report.task_name,
      taskError: report.task_error,
    });
    if (!plan) return undefined;
    if (plan.child) {
      w.info.sessionId ??= caller;
      w.subSessions.add(session);
    }
    if ('version' in from) w.hookVersion = from.version;
    w.hookAt = plan.hookAt;
    w.stopAt = undefined;
    const reply = this.sessionHook(w, event, report, plan);
    return this.context.update(w), this.context.persist(), reply ?? '';
  }
  private sessionHook(w: Worker, event: string, report: Record<string, unknown>, plan: HookPlan): string | undefined {
    const session = report.session_id as string;
    const { replies, sub, operation } = plan;
    if (plan.endBackground) this.endBackground(w, 'hook', { hook: event });
    if (plan.transcript) w.transcript = plan.transcript;
    let reply: string | undefined;
    if (operation === 'compacted') {
      w.info.sessionId = session;
      if (w.info.activity === COMPACTING) w.info.activity = undefined;
    } else if (operation === 'start') {
      if (plan.clear) this.clearTask(w, plan.explicitClear);
      void ((w.rewindFork = undefined), (w.info.sessionId = session), (w.pendingFork = undefined), w.subSessions.clear(), w.lastTool.clear(), (w.currentTool = undefined), (w.completedTool = undefined), w.activeTool.clear());
      void ((w.bootBlocked = false), (w.settingUp = false), (w.queued = 0), (w.sentQueue = []), (w.info.activity = undefined), this.context.setStatus(w, 'idle'), this.context.delivery.sendLaunchPrompt(w));
    } else if (operation === 'prompt') {
      void ((w.bootBlocked = false), (w.currentTool = undefined), (w.info.action = undefined), delete w.info.limitPause, delete w.limitPauseHitAt, delete w.limitPauseRestoreEffort);
      if (typeof report.prompt === 'string') {
        // A team hire's first submission wraps the assignment in Office instructions.
        const prompt = terminal.call<string>('hook.prompt', { lead: !!w.info.lead, activity: !!w.info.activity, task: w.info.prompt, prompt: report.prompt });
        const said = withoutReminders(prompt) || prompt;
        void ((w.info.activity = truncate(said, 80)), this.context.notePrompt(w, said));
      }
      this.context.onTurnStart?.(w.info);
      if (replies) {
        const notes: string[] = [];
        const reminder = this.context.beforePrompt?.(w.info, typeof report.prompt === 'string' ? report.prompt : undefined);
        if (reminder) notes.push(reminder);
        void (notes.push(...this.context.delivery.takeOutbox(w)), (reply = this.hookContext('UserPromptSubmit', notes)));
      }
      this.context.setStatus(w, 'working');
    } else if (operation === 'startTool') {
      const refused = replies && typeof report.tool_name === 'string' ? this.context.beforeTool?.(w.info, report.tool_name) : undefined;
      if (refused) reply = this.hookContext('PreToolUse', [refused]);
      else {
        this.toolStarted(w, session, report, sub);
        if (!sub) void (this.context.onTurnProgress?.(w.info), this.context.refreshModel(w));
      }
    } else if (operation === 'finishTool') {
      if (!sub && w.currentTool && plan.complete) void ((w.completedTool = { ...w.currentTool, at: w.hookAt || Date.now() }), (w.currentTool = undefined));
      w.activeTool.delete(session);
      if (!sub && report.tool_name === 'TodoWrite') this.noteTodos(w, report.tool_input);
      this.noteOutcome(w, report);
      if (plan.refreshAfter) this.refreshAfter(w, report);
      if (!sub) void (this.context.onTurnProgress?.(w.info), this.context.refreshModel(w));
      if (!sub && plan.afterTask) this.context.setStatus(w, 'working');
      else this.toolFinished(w, session, report);
      if (replies && w.outbox.length) reply = this.hookContext('PostToolUse', this.context.delivery.takeOutbox(w));
    } else if (operation === 'idle') {
      if (!this.awaitingBackground(w, Date.now(), 'idle_prompt')) this.context.setStatus(w, 'done');
    } else if (operation === 'notify') this.notified(w, session, report, sub);
    else if (operation === 'stop') void (this.context.onStop?.(w.info), w.activeTool.delete(session), (reply = this.stopped(w, report, replies)));
    else if (operation === 'endTool') w.activeTool.delete(session);
    else if (operation === 'working') this.context.setStatus(w, 'working');
    else if (operation === 'childDone') {
      w.activeTool.delete(session);
      if (plan.childDone) this.context.setStatus(w, 'working');
      if (plan.activity) w.info.activity = plan.activity;
    } else if (operation === 'compacting') w.info.activity = COMPACTING;
    if (event === 'SessionStart' && replies) {
      const notes: string[] = plan.identity ? [plan.identity] : [];
      const note = this.context.sessionStart?.(w.info);
      if (note) notes.push(note);
      reply = this.hookContext('SessionStart', notes);
    }
    if (plan.refresh) this.context.refreshModel(w);
    return reply;
  }
  private hookContext(event: 'SessionStart' | 'UserPromptSubmit' | 'PreToolUse' | 'PostToolUse' | 'Stop', notes: readonly string[]): string | undefined {
    return terminal.call<string | null>('hook.reply', { event, notes, prefix: OFFICE_SAYS }) ?? undefined;
  }
  private stopped(w: Worker, report: Record<string, unknown>, replies: boolean): string | undefined {
    const decision = terminal.call<{ sent: Worker['sentQueue']; queued: number; advance: boolean; remind: boolean; settle: boolean }>('hook.stop', {
      sent: w.sentQueue,
      queued: w.queued,
      empty: w.queued > 0 && w.term && readDroidQueue(screenRows(w.term))?.length === 0,
      cancelAt: w.cancelAt,
      replies,
      status: w.info.status,
      bootBlocked: w.bootBlocked,
      stopActive: report.stop_hook_active,
      now: Date.now(),
    });
    w.queued = decision.queued;
    w.sentQueue = decision.sent;
    if (decision.advance) return this.context.nextTurn(w.info), undefined;
    if (decision.remind) {
      const reminder = this.context.beforeStop(w.info);
      const notes = [...this.context.delivery.takeOutbox(w), ...(reminder ? [reminder] : [])];
      if (notes.length) return this.context.trace?.(w, { event: 'stop', outcome: 'blocked', notes: notes.length, ...(reminder ? { reminder: true } : {}) }), this.hookContext('Stop', notes);
    }
    if (!decision.settle) return undefined;
    const at = Date.now();
    return (w.stopAt = at), setTimeout(() => this.settleStop(w, at), STOP_GRACE_MS).unref(), undefined;
  }
  settleStop(w: Worker, at: number, now = Date.now()) {
    if (w.stopAt !== at || this.context.closing() || this.context.get(w.info.id) !== w || !w.term) return;
    if (!terminal.call<boolean>('hook.settle', { status: w.info.status, screen: readDroidScreen(screenRows(w.term)), outputAt: w.outputAt, grace: STOP_GRACE_MS, now }) || this.awaitingBackground(w, now, 'stop')) return;
    this.context.setStatus(w, 'done');
  }
  awaitingBackground(w: Worker, now: number, via: BackgroundCheck = 'screen'): boolean {
    const { sessionId, ssh, remote } = w.info;
    const decide = (pending?: boolean) => terminal.call<BackgroundAction>('hook.background', { session: sessionId, ssh: !!ssh, remote: !!remote, status: w.info.status, at: w.backgroundAt, grace: SCREEN_SETTLE_MS, now, pending });
    const action = decide();
    if (action !== 'probe' || !sessionId) return action === 'hold';
    const jobs = this.pending(sessionId, now);
    const next = decide(jobs.length > 0);
    if (next === 'hold') return true;
    if (next === 'first' || next === 'extend') {
      w.backgroundAt = now;
      if (next === 'first') void (this.context.update(w), this.context.trace?.(w, { event: 'background', phase: 'held', via, jobs }), this.context.backgroundHeld?.(w));
      return true;
    }
    this.endBackground(w, via);
    return false;
  }
  endBackground(w: Worker, via: BackgroundCheck | 'hook', extra: Record<string, unknown> = {}): void {
    if (w.backgroundAt === undefined) return;
    void (this.context.trace?.(w, { event: 'background', phase: 'cleared', via, ...extra }), (w.backgroundAt = undefined));
  }
  private refreshAfter(w: Worker, report: Record<string, unknown>) {
    const refresh = toolRefresh(report.tool_name, report.tool_input);
    if (!refresh) return;
    if (refresh.branch) void this.context.syncBranch(w);
    this.context.tool(w.info.id, refresh);
  }
  private toolStarted(w: Worker, session: string, report: Record<string, unknown>, sub = false) {
    const tool = report.tool_name;
    if (typeof tool === 'string') w.lastTool.set(session, { tool, input: report.tool_input });
    const isAsk = ASK_TOOLS.has(tool);
    const input = report.tool_input && typeof report.tool_input === 'object' ? (report.tool_input as Record<string, unknown>) : {};
    const summary = isAsk ? undefined : describeTool(report);
    const now = w.hookAt || Date.now();
    const plan = terminal.call<{ asking?: Worker['asking']; ask?: WorkerInfo['ask']; activity?: string; working?: boolean; current?: Worker['currentTool'] }>('hook.tool', {
      status: w.info.status,
      askingSession: w.asking?.session,
      session,
      sub,
      tool,
      isAsk,
      questions: isAsk ? inputQuestions(input) : undefined,
      summary,
      now,
    });
    if (plan.asking) {
      w.activeTool.delete(session);
      this.context.setStatus(w, 'needs_input');
      w.asking = plan.asking;
      if (plan.ask) {
        w.info.ask = plan.ask;
        w.info.activity = plan.activity;
        if (w.pty?.id) this.context.persist();
      }
      return;
    }
    w.info.activity = summary;
    if (plan.current) w.currentTool = plan.current;
    if (typeof tool === 'string') w.activeTool.set(session, { tool, input: report.tool_input, startedAt: now });
    w.info.action = toolAction(tool, report.tool_input);
    if (plan.working) this.context.setStatus(w, 'working');
  }
  private toolFinished(w: Worker, session: string, report: Record<string, unknown>) {
    if (terminal.call<boolean>('hook.working', { status: w.info.status, askingSession: w.asking?.session, askingTool: w.asking?.tool, tool: report.tool_name, session, finished: true })) this.context.setStatus(w, 'working');
  }
  private notified(w: Worker, session: string, report: Record<string, unknown>, sub = false) {
    const call = w.lastTool.get(session);
    const permission = report.notification_type === 'permission_prompt' && call && !ASK_TOOLS.has(call.tool) ? permissionAsk(call.tool, call.input, sub) : undefined;
    const plan = terminal.call<{ activity: string; asking: Worker['asking']; ask?: WorkerInfo['ask'] } | null>('hook.notify', {
      notification: report.notification_type,
      message: report.message,
      status: w.info.status,
      activity: w.info.activity,
      question: w.info.ask?.kind === 'question',
      session,
      tool: call?.tool,
      permission,
      line: permission && permissionLine(permission),
    });
    if (!plan) return;
    w.info.activity = plan.activity;
    this.context.setStatus(w, 'needs_input');
    w.asking = plan.asking;
    if (plan.ask) {
      w.info.ask = plan.ask;
      if (w.pty?.id) this.context.persist();
    }
  }
  private noteOutcome(w: Worker, payload: Record<string, unknown>) {
    const action = toolAction(payload.tool_name, payload.tool_input);
    const res = payload.tool_response as Record<string, unknown> | undefined;
    const failed = action === 'test' && outputFailed([payload.error, res?.stdout, res?.stderr].filter((s) => typeof s === 'string').join('\n'));
    const result = terminal.call<{ streak: number; failing: boolean } | null>('hook.outcome', {
      action,
      failed,
      display: w.info.action,
      interrupted: !!payload.is_interrupt,
      threshold: FAILS_TO_DESPAIR,
      streak: w.failStreak,
    });
    if (!result) return;
    w.failStreak = result.streak;
    if (result.failing) void ((w.info.action = 'failing'), this.context.update(w));
  }
  private noteTodos(w: Worker, input: unknown) {
    const state = terminal.call<{ todos: WorkerInfo['todos']; steps: Worker['todoSteps'] } | null>('hook.todos', (input as { todos?: unknown } | undefined)?.todos);
    if (state) void ((w.info.todos = state.todos), (w.todoSteps = state.steps));
    else void (delete w.info.todos, delete w.todoSteps);
  }
  private clearTask(w: Worker, cleared: boolean) {
    void (w.taskEpoch++, (w.info.taskSince = cleared ? Date.now() : undefined), (w.info.task = undefined), delete w.info.todos, delete w.todoSteps, this.context.update(w), this.context.persist());
  }
}
