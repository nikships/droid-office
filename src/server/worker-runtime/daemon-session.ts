import { FAILS_TO_DESPAIR, outputFailed, toolAction } from '../../shared/actions.js';
import {
  OFFICE_MCP_SESSION_NAME,
  OFFICE_MCP_USER_NAME,
  type AskUserPromptQuestion,
  type DaemonBackgroundProcess,
  type DaemonContextBreakdown,
  type DaemonContextUsage,
  type DaemonMcpServerAddConfig,
  type DaemonMcpServerInfo,
  type DaemonMcpSummary,
  type DaemonMcpToolInfo,
  type DaemonPromptReplyPayload,
  type DaemonQueuedItem,
  type DaemonQueueState,
  type DaemonRewindFileSnapshot,
  type DaemonRewindInfo,
  type DaemonSetupState,
  type DaemonSkillInfo,
  type DaemonSlashCommandInfo,
  type PickOptionsPromptRow,
  type ThreadInteractivePrompt,
} from '../../shared/daemon.js';
import type { FactoryBlock, FactoryMessage } from '../../shared/factory-sessions.js';
import { isAgentEffort, type AgentEffort, type AskedQuestion, type WorkerAsk, type WorkerInfo, type WorkerStatus } from '../../shared/protocol.js';
import { SYNTHETIC_SCREEN_COLS, SYNTHETIC_SCREEN_ROWS, syntheticScreen, type SyntheticLiveTool } from '../../shared/synthetic-screen.js';
import { liveStatus, workingLabel, type ThreadLive, type ThreadLiveStream, type ThreadLiveTool, type ThreadLiveWorking, type ThreadSessionSettings } from '../../shared/thread-live.js';
import { todoItems, todoProgress, todosFinished } from '../../shared/todos.js';
import { toolRefresh, type ToolRefresh } from '../hook-refresh.js';
import { buildOfficeMcpServers, normalizeMcpServerInfo, summarizeMcpServers, type DaemonSessionListener, type LocalDaemon, type OfficeMcpConnectionConfig, type ProvisionedSession } from '../local-daemon.js';
import type { ScreenFrame } from '../screen-frame.js';

import { permissionAsk, truncate } from './activity.js';
import { clockWork } from './clock-and-banners.js';
import { withWorkerSessionGate, type Worker } from './state.js';

const SCREEN_THROTTLE_MS = 100;
const MAX_RECENT_MESSAGES = 24;
const MAX_TOOL_OUTPUT_LINES = 40;

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function num(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function normalizeWorking(raw: unknown): ThreadLiveWorking {
  switch (raw) {
    case 'idle':
    case 'thinking':
    case 'streaming_assistant_message':
    case 'waiting_for_tool_confirmation':
    case 'executing_tool':
    case 'compacting_conversation':
    case 'authenticating':
      return raw;
    default:
      return 'idle';
  }
}

function toFactoryMessage(raw: unknown): FactoryMessage | undefined {
  const msg = record(raw);
  const roleRaw = str(msg.role);
  const role: FactoryMessage['role'] = roleRaw === 'user' ? 'user' : roleRaw === 'tool' ? 'tool' : 'assistant';
  const content = msg.content;
  const blocks: FactoryBlock[] = [];
  if (typeof content === 'string' && content.trim()) {
    blocks.push({ type: 'text', text: content });
  } else if (Array.isArray(content)) {
    for (const item of content) {
      const b = record(item);
      const t = str(b.type);
      if (t === 'text' && typeof b.text === 'string') {
        blocks.push({ type: 'text', text: b.text });
      } else if (t === 'thinking') {
        const text = str(b.thinking) ?? str(b.text) ?? '';
        if (text) blocks.push({ type: 'thinking', text });
      } else if (t === 'tool_use') {
        const id = str(b.id) ?? '';
        const name = str(b.name) ?? 'Tool';
        blocks.push({ type: 'tool_use', id, name, input: record(b.input) });
      } else if (t === 'tool_result') {
        const id = str(b.tool_use_id) ?? str(b.toolUseId) ?? str(b.id) ?? '';
        let text = '';
        let images = 0;
        if (typeof b.content === 'string') text = b.content;
        else if (Array.isArray(b.content)) {
          const parts: string[] = [];
          for (const sub of b.content) {
            const s = record(sub);
            if (s.type === 'text' && typeof s.text === 'string') parts.push(s.text);
            else if (s.type === 'image') images++;
          }
          text = parts.join('\n');
        }
        blocks.push({ type: 'tool_result', toolUseId: id, text, isError: b.is_error === true || b.isError === true, ...(images ? { images } : {}) });
      } else if (t === 'image') {
        blocks.push({ type: 'image', mediaType: str(record(b.source).media_type) ?? 'image/png' });
      } else if (t === 'document') {
        blocks.push({ type: 'document', name: str(b.name) ?? 'document' });
      }
    }
  }
  if (!blocks.length) return undefined;
  return {
    id: str(msg.id) ?? '',
    createdAt: num(msg.createdAt) ?? Date.now(),
    role,
    blocks,
    ...(msg.isError === true ? { isError: true } : {}),
  };
}

export interface DaemonImageBlock {
  type: 'image';
  source: {
    type: 'base64';
    data: string;
    mediaType: 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp';
  };
}

function extractContentText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  const parts: string[] = [];
  for (const item of content) {
    const obj = record(item);
    if (obj.type === 'text' && typeof obj.text === 'string') parts.push(obj.text);
  }
  return parts.join('\n');
}

function summarizeToolInput(name: string, input: Record<string, unknown>): string | undefined {
  const detail = str(input.command) ?? str(input.file_path) ?? str(input.path) ?? str(input.pattern) ?? str(input.url) ?? str(input.description);
  if (!detail) return undefined;
  return truncate(detail, name === 'Execute' || name === 'Bash' ? 80 : 60);
}

export interface DaemonMcpAuthPushEvent {
  serverName: string;
  authUrl?: string;
  message?: string;
  state?: string;
  outcome?: 'started' | 'success' | 'cancelled' | 'failed';
  error?: string;
}

export interface DaemonSessionRuntimeCallbacks {
  emitUpdate(w: Worker): void;
  setStatus(w: Worker, status: WorkerStatus): void;
  emitScreen(workerId: string, frame: ScreenFrame): void;
  emitThreadLive(workerId: string): void;
  persist(): void;
  syncBranch(w: Worker): Promise<void>;
  onTool?(workerId: string, refresh: ToolRefresh): void;
  onMcpList?(workerId: string, servers: DaemonMcpServerInfo[], summary: DaemonMcpSummary): void;
  onMcpAuth?(workerId: string, event: DaemonMcpAuthPushEvent): void;
  beforeStop?(info: WorkerInfo): string | undefined;
  modelName?(modelId: string): string | undefined;
  toast?(text: string, level: 'info' | 'warn' | 'error', workerId?: string): void;
  mcpConfig(w: Worker): OfficeMcpConnectionConfig | undefined;
  denyTask(): boolean | undefined;
  cwd(info: WorkerInfo): string;
  systemPrompt?(info: WorkerInfo): string | undefined;
}

interface ActiveDaemonTool {
  id: string;
  name: string;
  input: Record<string, unknown>;
  detail?: string;
  startedAt: number;
  phase: 'running' | 'waiting_permission';
  output?: string;
}

export interface DaemonSessionRuntimeOptions {
  worker: Worker;
  daemon: LocalDaemon;
  sessionId: string;
  initial?: ProvisionedSession;
  /** Minimum prior `thread.live` revision so handoff / reattach never regresses client `rev` tracking. */
  initialRev?: number;
  onRev?: (rev: number) => void;
  callbacks: DaemonSessionRuntimeCallbacks;
  now?: () => number;
}

/**
 * Owns one native daemon-hosted worker session: subscribes to `LocalDaemon` notifications and
 * interactive RPC prompts, projects state onto `WorkerInfo`, `ThreadLive`, and a throttled
 * synthetic 3D desk screen, and exposes typed RPC operations.
 */
export class DaemonSessionRuntime {
  readonly worker: Worker;
  private readonly daemon: LocalDaemon;
  private readonly cb: DaemonSessionRuntimeCallbacks;
  private readonly now: () => number;
  private _sessionId: string;

  private rev: number;
  private readonly onRev?: (rev: number) => void;
  private liveRevs = {
    settings: 0,
    messages: 0,
    working: 0,
    stream: 0,
    tools: 0,
    queue: 0,
    bg: 0,
    prompt: 0,
  };
  private working: ThreadLiveWorking = 'idle';
  private transientLabel?: string;
  private phaseSince: number;
  private hasWorked = false;
  /** When the turn it's in started, its waits on the owner included: workingSince restarts after each wait. */
  private turnSince?: number;
  private disposed = false;
  private reattaching = false;
  private sessionGen = 0;
  private readonly resolvedPromptIds = new Set<string>();
  private beforeStopBlocked = false;
  private contextRefreshInFlight = false;
  private contextRefreshPending = false;

  private stream?: ThreadLiveStream;
  private readonly liveTools = new Map<string, ActiveDaemonTool>();
  private context?: DaemonContextUsage;
  private queue: DaemonQueueState = { steering: [], queued: [] };
  private prompt?: ThreadInteractivePrompt;
  private settings: ThreadSessionSettings = {};
  private mcpServers: DaemonMcpServerInfo[] = [];
  private mcpSummary?: DaemonMcpSummary;
  private readonly pendingAuthStates = new Map<string, string>();
  private backgroundProcesses: DaemonBackgroundProcess[] = [];
  private setupState?: DaemonSetupState;
  private recentMessages: FactoryMessage[] = [];

  private lastScreenFrame?: ScreenFrame;
  private lastScreenEmitAt = 0;
  private screenTimer?: NodeJS.Timeout;

  private readonly listener: DaemonSessionListener = {
    onNotification: (n) => this.handleNotification(n),
    onAskUser: (reqId, params) => this.handleAskUser(reqId, params),
    onRequestPermission: (reqId, params) => this.handleRequestPermission(reqId, params),
    onPickOptions: (reqId, params) => this.handlePickOptions(reqId, params),
    onSessionClosed: (reason) => this.handleSessionClosed(reason),
    onDisconnect: () => this.handleDisconnect(),
    onReconnected: () => this.handleReconnected(),
  };

  constructor(opts: DaemonSessionRuntimeOptions) {
    this.worker = opts.worker;
    this.daemon = opts.daemon;
    this._sessionId = opts.sessionId;
    this.rev = Math.max(0, opts.initialRev ?? 0) + 1;
    this.onRev = opts.onRev;
    this.onRev?.(this.rev);
    this.cb = opts.callbacks;
    this.now = opts.now ?? Date.now;
    this.phaseSince = this.now();

    this.daemon.registerSession(this._sessionId, this.listener);
    if (opts.initial) this.applyInitialState(opts.initial);
    this.scheduleScreenEmit(true);
  }

  get sessionId(): string {
    return this._sessionId;
  }

  get currentWorking(): ThreadLiveWorking {
    return this.working;
  }

  isBusy(): boolean {
    return this.working !== 'idle' || this.liveTools.size > 0;
  }

  hasPendingPrompt(): boolean {
    return Boolean(this.prompt);
  }

  pendingPrompt(): ThreadInteractivePrompt | undefined {
    return this.prompt;
  }

  queueSnapshot(): DaemonQueueState {
    return {
      steering: this.queue.steering.map((item) => ({ ...item })),
      queued: this.queue.queued.map((item) => ({ ...item })),
    };
  }

  latestScreen(): ScreenFrame | undefined {
    return this.lastScreenFrame;
  }

  /** Updates worktree setup progress displayed in `ThreadLive.setup` and the 3D synthetic screen. */
  setSetupState(state: DaemonSetupState | undefined): void {
    if (this.disposed) return;
    this.setupState = state ? { running: state.running, lines: [...state.lines], ...(state.error ? { error: state.error } : {}) } : undefined;
    if (state?.running) {
      this.worker.info.activity = 'Setting up worktree…';
    } else if (state?.error) {
      this.worker.info.activity = truncate(`Worktree setup failed: ${state.error}`, 80);
    } else if (this.worker.info.activity?.startsWith('Setting up worktree') || this.worker.info.activity?.startsWith('Worktree setup failed')) {
      this.worker.info.activity = undefined;
    }
    this.bumpLive();
    this.cb.emitUpdate(this.worker);
    this.scheduleScreenEmit(!state?.running);
  }

  /** Builds the complete live state snapshot pushed as `thread.live` for daemon workers. */
  threadLive(): ThreadLive {
    const now = this.now();
    const prompt = this.prompt;
    const tools: ThreadLiveTool[] = [...this.liveTools.values()].map((t) => ({
      id: `tool:${t.id}`,
      name: t.name,
      startedAt: t.startedAt,
      phase: t.phase,
      ...(t.output ? { output: t.output } : {}),
    }));
    let waiting: ThreadLive['waiting'];
    if (prompt) {
      if (prompt.kind === 'ask_user' || prompt.kind === 'pick_options') {
        waiting = { kind: 'question', ...(prompt.toolCallId ? { toolId: `tool:${prompt.toolCallId}` } : {}) };
      } else if (prompt.kind === 'exit_spec_mode') {
        waiting = { kind: 'spec', ...(prompt.toolCallId ? { toolId: `tool:${prompt.toolCallId}` } : {}) };
      } else {
        waiting = { kind: 'permission', ...(prompt.toolCallId ? { toolId: `tool:${prompt.toolCallId}` } : {}) };
      }
    }
    const firstTool = this.liveTools.values().next().value as ActiveDaemonTool | undefined;
    const label = this.transientLabel ?? workingLabel(this.working, firstTool?.name);
    const settings: ThreadSessionSettings | undefined = Object.keys(this.settings).length
      ? {
          ...this.settings,
          ...(this.settings.model && !this.settings.modelName && this.cb.modelName?.(this.settings.model) ? { modelName: this.cb.modelName(this.settings.model) } : {}),
        }
      : undefined;

    return {
      rev: this.rev,
      at: now,
      runtime: this.worker.info.runtime ?? 'daemon',
      status: liveStatus(this.working, Boolean(prompt)),
      working: this.working,
      ...(label ? { label } : {}),
      ...(this.working !== 'idle' && (this.turnSince ?? this.worker.info.workingSince) ? { turnStartedAt: this.turnSince ?? this.worker.info.workingSince } : {}),
      ...(this.working !== 'idle' ? { phaseSince: this.phaseSince } : {}),
      ...(this.stream ? { stream: { ...this.stream } } : {}),
      tools,
      ...(waiting ? { waiting } : {}),
      ...(settings ? { settings } : {}),
      ...(this.context ? { context: { ...this.context } } : {}),
      ...(this.queue.steering.length || this.queue.queued.length ? { queue: this.queueSnapshot() } : {}),
      ...(prompt ? { prompt } : {}),
      ...(this.mcpSummary ? { mcpSummary: { ...this.mcpSummary } } : {}),
      ...(this.setupState && (this.setupState.running || this.setupState.error) ? { setup: { ...this.setupState, lines: [...this.setupState.lines] } } : {}),
      ...(this.backgroundProcesses.length ? { backgroundProcesses: this.backgroundProcesses.map((p) => ({ ...p })) } : {}),
    };
  }

  /** Plain text tail of recent synthetic screen rows for `worker_log` / `tail()` / `leadView`. */
  plainTail(maxLines: number): string {
    const frame = this.lastScreenFrame ?? this.renderSyntheticFrame();
    if (!frame) return '';
    const rows: string[] = [];
    for (let y = 0; y < frame.rows; y++) {
      const runs = frame.lines[y] ?? [];
      const line = runs
        .map((r) => r[0])
        .join('')
        .trimEnd();
      if (line || rows.length) rows.push(line);
    }
    while (rows.length && !rows.at(-1)) rows.pop();
    return rows.slice(-Math.max(1, maxLines)).join('\n');
  }

  /** Detaches listeners and timers without closing the remote daemon session (e.g. Office restart `keep = true`). */
  detach(): void {
    this.disposed = true;
    this.sessionGen++;
    if (this.screenTimer) {
      clearTimeout(this.screenTimer);
      this.screenTimer = undefined;
    }
    this.daemon.unregisterSession(this._sessionId, this.listener);
  }

  /** Closes the session on the daemon and disposes local listeners/timers. */
  async close(opts?: { preserveEmptyDraft?: boolean; strict?: boolean }): Promise<void> {
    const closeOpts = opts?.preserveEmptyDraft !== undefined ? { preserveEmptyDraft: opts.preserveEmptyDraft } : undefined;
    if (opts?.strict) {
      await this.daemon.closeSession(this._sessionId, closeOpts);
      this.detach();
      return;
    }
    this.detach();
    try {
      await this.daemon.closeSession(this._sessionId, closeOpts);
    } catch {
      // session may already be closed or daemon offline
    }
  }

  // ── Typed Session Actions ──────────────────────────────────────────────────────────────────────

  async sendPrompt(text: string, opts?: { queue?: boolean; images?: DaemonImageBlock[]; internalReminder?: boolean }): Promise<void> {
    if (this.disposed) throw new Error('Daemon session is closed');
    const trimmed = text.trim();
    const images = opts?.images?.length ? opts.images : undefined;
    if (!trimmed && !images) throw new Error('Empty prompt');
    const placement: 'end_of_turn' | 'end_of_loop' | undefined = this.isBusy() ? (opts?.queue ? 'end_of_loop' : 'end_of_turn') : undefined;
    if (!opts?.internalReminder) this.beforeStopBlocked = false;
    this.worker.info.lastInputAt = this.now();
    const content = images ? ([...(trimmed ? [{ type: 'text' as const, text: trimmed }] : []), ...images] as Parameters<LocalDaemon['addUserMessage']>[1]['content']) : undefined;
    await this.daemon.addUserMessage(this._sessionId, {
      text: trimmed || 'See the attached images',
      ...(content ? { content } : {}),
      ...(placement ? { queuePlacement: placement } : {}),
    });
    if (!this.isBusy()) {
      this.hasWorked = true;
      this.worker.info.workingSince = this.now();
      this.turnSince = this.worker.info.workingSince;
      clockWork(this.worker.info, 'working');
      this.cb.setStatus(this.worker, 'working');
    }
  }

  async interrupt(): Promise<void> {
    if (this.disposed) throw new Error('Daemon session is closed');
    await this.daemon.interruptSession(this._sessionId);
  }

  async resolveQueue(queueRequestId: string, action: 'steer' | 'queue' | 'delete'): Promise<void> {
    if (this.disposed) throw new Error('Daemon session is closed');
    await this.daemon.resolveQueuedUserMessage(this._sessionId, queueRequestId, action);
  }

  async updateSettings(next: { modelId?: string; reasoningEffort?: AgentEffort; interactionMode?: 'auto' | 'spec' }): Promise<void> {
    if (this.disposed) throw new Error('Daemon session is closed');
    await this.daemon.updateSessionSettings(this._sessionId, next);
    if (next.modelId !== undefined) {
      this.settings.model = next.modelId;
      this.settings.modelName = this.cb.modelName?.(next.modelId) ?? this.settings.modelName;
      this.worker.info.model = next.modelId;
      this.worker.info.activeModel = next.modelId;
    }
    if (next.reasoningEffort !== undefined) {
      this.settings.reasoningEffort = next.reasoningEffort;
      this.worker.info.effort = next.reasoningEffort;
      this.worker.info.activeEffort = next.reasoningEffort;
    }
    if (next.interactionMode !== undefined) {
      this.settings.interactionMode = next.interactionMode;
    }
    this.bumpLive();
    this.cb.emitUpdate(this.worker);
    this.cb.persist();
    this.scheduleScreenEmit(true);
    if (next.modelId !== undefined) this.refreshContextUsage();
  }

  async replyPrompt(promptRequestId: string, kind: 'ask_user' | 'permission' | 'pick_options', payload: DaemonPromptReplyPayload): Promise<void> {
    if (this.disposed) throw new Error('Daemon session is closed');
    const current = this.prompt;
    if (!current || current.requestId !== promptRequestId) {
      throw new Error('That prompt is no longer waiting for a reply.');
    }
    if (kind === 'ask_user' && payload.kind === 'ask_user') {
      await this.daemon.sendAskUserResponse(promptRequestId, this._sessionId, payload);
    } else if (kind === 'permission' && payload.kind === 'permission') {
      await this.daemon.sendPermissionResponse(promptRequestId, this._sessionId, payload);
    } else if (kind === 'pick_options' && payload.kind === 'pick_options') {
      await this.daemon.sendPickOptionsResponse(promptRequestId, this._sessionId, payload);
    } else {
      throw new Error('Prompt reply kind did not match payload kind.');
    }
    this.resolvedPromptIds.add(promptRequestId);
    this.liveRevs.prompt++;
    this.clearPrompt();
    if (this.worker.info.status === 'needs_input') {
      this.liveRevs.working++;
      clockWork(this.worker.info, 'working');
      this.cb.setStatus(this.worker, 'working');
    }
    this.bumpLive();
    this.scheduleScreenEmit(true);
  }

  /** Serializes session-mutating operations (rewind validation+execution, compaction, session switching) per worker. */
  withSessionGate<T>(fn: () => Promise<T>): Promise<T> {
    return withWorkerSessionGate(this.worker, fn);
  }

  async getContextBreakdown(): Promise<DaemonContextBreakdown> {
    if (this.disposed) throw new Error('Daemon session is closed');
    const breakdown = await this.daemon.getContextBreakdown(this._sessionId);
    this.applyContextBreakdown(breakdown);
    return breakdown;
  }

  /** Starts a fresh daemon session in place (`/clear`, `/new`), keeping the active model and effort. */
  async clearSession(): Promise<{ newSessionId: string }> {
    if (this.disposed) throw new Error('Daemon session is closed');
    if (this.worker.handoffLock) throw new Error('Runtime switch in progress');
    if (this.isBusy() || this.worker.info.status === 'working' || this.worker.info.status === 'needs_input') {
      throw new Error(`Cannot clear while ${this.worker.info.name} is busy. Stop the current turn first.`);
    }
    return withWorkerSessionGate(this.worker, async () => {
      if (this.disposed) throw new Error('Daemon session is closed');
      if (this.worker.handoffLock) throw new Error('Runtime switch in progress');
      if (this.worker.daemonSession && this.worker.daemonSession !== this) throw new Error('Daemon session was replaced');
      if (this.isBusy() || this.worker.info.status === 'working' || this.worker.info.status === 'needs_input') {
        throw new Error(`Cannot clear while ${this.worker.info.name} is busy. Stop the current turn first.`);
      }
      const prevSessionId = this._sessionId;
      const modelId = this.settings.model ?? this.worker.info.activeModel ?? this.worker.info.model;
      const rawEffort = this.settings.reasoningEffort ?? this.worker.info.activeEffort ?? this.worker.info.effort;
      const reasoningEffort = isAgentEffort(rawEffort) ? rawEffort : undefined;
      const created = await this.daemon.initializeSession({
        cwd: this.cb.cwd(this.worker.info),
        ...(modelId ? { modelId } : {}),
        ...(reasoningEffort ? { reasoningEffort } : {}),
        workerSystemPrompt: this.cb.systemPrompt?.(this.worker.info),
        mcp: this.cb.mcpConfig(this.worker),
        denyTask: this.cb.denyTask() ?? true,
      });
      if (this.disposed || this.worker.handoffLock || (this.worker.daemonSession && this.worker.daemonSession !== this)) {
        await this.daemon.closeSession(created.sessionId).catch(() => {});
        throw new Error('Daemon session changed before clear finished');
      }
      this.sessionGen++;
      this.resolvedPromptIds.clear();
      this.beforeStopBlocked = false;
      this.hasWorked = false;
      this.turnSince = undefined;
      this.working = 'idle';
      this.phaseSince = this.now();
      this.daemon.registerSession(created.sessionId, this.listener);
      this.daemon.unregisterSession(prevSessionId, this.listener);
      this._sessionId = created.sessionId;
      this.worker.info.sessionId = created.sessionId;
      this.worker.transcript = undefined;
      this.worker.activeTool.delete(prevSessionId);
      this.worker.lastTool.delete(prevSessionId);
      this.worker.currentTool = undefined;
      this.worker.completedTool = undefined;
      this.worker.failStreak = 0;
      this.stream = undefined;
      this.liveTools.clear();
      this.queue = { steering: [], queued: [] };
      this.worker.queued = 0;
      this.backgroundProcesses = [];
      this.recentMessages = [];
      this.context = undefined;
      this.clearPrompt();
      this.worker.taskEpoch++;
      this.worker.info.taskSince = this.now();
      this.worker.info.task = undefined;
      this.worker.info.title = undefined;
      this.worker.info.activity = undefined;
      this.worker.info.action = undefined;
      this.worker.info.prompt = undefined;
      this.worker.info.workingSince = undefined;
      delete this.worker.info.todos;
      delete this.worker.todoSteps;
      this.settings = {
        ...(modelId ? { model: modelId, ...(this.cb.modelName?.(modelId) ? { modelName: this.cb.modelName(modelId) } : {}) } : {}),
        ...(reasoningEffort ? { reasoningEffort } : {}),
      };
      this.applyInitialState(created);
      clockWork(this.worker.info, 'idle');
      this.cb.setStatus(this.worker, 'idle');
      await this.daemon.closeSession(prevSessionId).catch(() => {});
      this.cb.emitUpdate(this.worker);
      this.cb.persist();
      this.bumpLive();
      this.scheduleScreenEmit(true);
      this.refreshMcpSummary();
      this.refreshContextUsage();
      return { newSessionId: created.sessionId };
    });
  }

  async compact(customInstructions?: string): Promise<{ newSessionId?: string; removedCount?: number }> {
    if (this.disposed) throw new Error('Daemon session is closed');
    if (this.worker.handoffLock) throw new Error('Runtime switch in progress');
    const expectedSessionId = this._sessionId;
    return withWorkerSessionGate(this.worker, async () => {
      if (this.disposed) throw new Error('Daemon session is closed');
      if (this.worker.handoffLock) throw new Error('Runtime switch in progress');
      if (this.worker.daemonSession && this.worker.daemonSession !== this) throw new Error('Daemon session was replaced');
      if (this._sessionId !== expectedSessionId) throw new Error('The active conversation changed before compaction could run.');
      const res = await this.daemon.compactSession(expectedSessionId, customInstructions);
      if (res.newSessionId && res.newSessionId !== this._sessionId) {
        await this.switchToSessionUnlocked(res.newSessionId);
      }
      return res;
    });
  }

  async getRewindInfo(messageId: string): Promise<DaemonRewindInfo> {
    if (this.disposed) throw new Error('Daemon session is closed');
    return this.daemon.getRewindInfo(this._sessionId, messageId);
  }

  async executeRewind(opts: { messageId: string; filesToRestore: DaemonRewindFileSnapshot[]; filesToDelete: { filePath: string }[]; forkTitle: string; expectedSessionId?: string }): Promise<{
    newSessionId?: string;
    restoredCount?: number;
    deletedCount?: number;
    failedRestoreCount?: number;
    failedDeleteCount?: number;
  }> {
    if (this.disposed) throw new Error('Daemon session is closed');
    if (this.worker.handoffLock) throw new Error('Runtime switch in progress');
    const expectedSessionId = opts.expectedSessionId ?? this._sessionId;
    return withWorkerSessionGate(this.worker, async () => {
      if (this.disposed) throw new Error('Daemon session is closed');
      if (this.worker.handoffLock) throw new Error('Runtime switch in progress');
      if (this.worker.daemonSession && this.worker.daemonSession !== this) throw new Error('Daemon session was replaced');
      if (this._sessionId !== expectedSessionId) throw new Error('The active conversation changed before rewind could run.');
      const res = await this.daemon.executeRewind(expectedSessionId, {
        messageId: opts.messageId,
        filesToRestore: opts.filesToRestore,
        filesToDelete: opts.filesToDelete,
        forkTitle: opts.forkTitle,
      });
      if (res.newSessionId && res.newSessionId !== this._sessionId) {
        await this.switchToSessionUnlocked(res.newSessionId);
      }
      return res;
    });
  }

  async listMcpServers(): Promise<{ servers: DaemonMcpServerInfo[]; summary: DaemonMcpSummary }> {
    if (this.disposed) throw new Error('Daemon session is closed');
    const res = await this.daemon.listMcpServers(this._sessionId);
    const normalized = this.normalizeSessionMcpServers(res.servers);
    this.mcpServers = normalized.servers;
    this.mcpSummary = normalized.summary;
    for (const s of normalized.servers) {
      if (s.pendingAuthState) this.pendingAuthStates.set(s.name, s.pendingAuthState);
    }
    this.bumpLive();
    return normalized;
  }

  async toggleMcpServer(serverName: string, enabled: boolean): Promise<{ servers: DaemonMcpServerInfo[]; summary: DaemonMcpSummary }> {
    if (this.disposed) throw new Error('Daemon session is closed');
    await this.daemon.toggleMcpServer(this._sessionId, serverName, enabled);
    return this.listMcpServers();
  }

  async listMcpTools(serverName?: string): Promise<DaemonMcpToolInfo[]> {
    if (this.disposed) throw new Error('Daemon session is closed');
    return this.daemon.listMcpTools(this._sessionId, serverName);
  }

  async toggleMcpTool(serverName: string, toolName: string, enabled: boolean): Promise<void> {
    if (this.disposed) throw new Error('Daemon session is closed');
    await this.daemon.toggleMcpTool(this._sessionId, serverName, toolName, enabled);
  }

  async mcpAuth(serverName: string, action: 'start' | 'submit_code' | 'cancel' | 'clear', code?: string): Promise<DaemonMcpAuthPushEvent> {
    if (this.disposed) throw new Error('Daemon session is closed');
    if (action === 'start') {
      const res = await this.daemon.authenticateMcpServer(this._sessionId, serverName);
      if (res.state) this.pendingAuthStates.set(serverName, res.state);
      return { serverName, ...res };
    }
    if (action === 'submit_code') {
      const trimmed = code?.trim();
      if (!trimmed) throw new Error('Authorization code is required.');
      let state = this.pendingAuthStates.get(serverName);
      if (!state) {
        const listed = await this.listMcpServers();
        state = listed.servers.find((s) => s.name === serverName)?.pendingAuthState;
      }
      if (!state) throw new Error(`No pending OAuth state for MCP server "${serverName}". Start authentication again.`);
      await this.daemon.submitMcpAuthCode(this._sessionId, serverName, trimmed, state);
      this.pendingAuthStates.delete(serverName);
      return { serverName, outcome: 'success' };
    }
    if (action === 'cancel') {
      await this.daemon.cancelMcpAuth(this._sessionId, serverName);
      this.pendingAuthStates.delete(serverName);
      return { serverName, outcome: 'cancelled' };
    }
    await this.daemon.clearMcpAuth(this._sessionId, serverName);
    this.pendingAuthStates.delete(serverName);
    return { serverName, outcome: 'success' };
  }

  async mcpManage(action: 'add' | 'remove', serverName: string, config?: DaemonMcpServerAddConfig): Promise<{ servers: DaemonMcpServerInfo[]; summary: DaemonMcpSummary }> {
    if (this.disposed) throw new Error('Daemon session is closed');
    if (action === 'add') {
      if (!config) throw new Error('MCP server config is required.');
      await this.daemon.addMcpServer(this._sessionId, serverName, config);
    } else {
      await this.daemon.removeMcpServer(this._sessionId, serverName);
    }
    return this.listMcpServers();
  }

  async listSkills(): Promise<{ skills: DaemonSkillInfo[]; projectAvailable?: boolean }> {
    if (this.disposed) throw new Error('Daemon session is closed');
    return this.daemon.listSkills(this._sessionId);
  }

  async toggleSkill(skillName: string, disabled: boolean): Promise<{ skills: DaemonSkillInfo[]; projectAvailable?: boolean }> {
    if (this.disposed) throw new Error('Daemon session is closed');
    await this.daemon.setSkillDisabled(this._sessionId, skillName, disabled);
    return this.listSkills();
  }

  async listCommands(): Promise<DaemonSlashCommandInfo[]> {
    if (this.disposed) throw new Error('Daemon session is closed');
    return this.daemon.listCommands(this._sessionId);
  }

  async killBackgroundProcess(processId: string): Promise<void> {
    if (this.disposed) throw new Error('Daemon session is closed');
    await this.daemon.killBackgroundProcess(this._sessionId, processId);
  }

  /** Refreshes MCP summary asynchronously right after session start/attach. */
  refreshMcpSummary(): void {
    void this.listMcpServers().catch(() => {
      // ignore if daemon doesn't support or session closed early
    });
  }

  /**
   * Refreshes authoritative context window usage (`usedTokens`, `contextBudget`, `freeTokens`)
   * from `getContextBreakdown`, coalescing overlapping refreshes.
   */
  refreshContextUsage(): void {
    if (this.disposed) return;
    if (this.contextRefreshInFlight) {
      this.contextRefreshPending = true;
      return;
    }
    this.contextRefreshInFlight = true;
    const gen = this.sessionGen;
    void this.daemon
      .getContextBreakdown(this._sessionId)
      .then((breakdown) => {
        if (this.disposed || this.sessionGen !== gen) return;
        this.applyContextBreakdown(breakdown);
      })
      .catch(() => {
        // ignore if daemon doesn't support or session closed early
      })
      .finally(() => {
        this.contextRefreshInFlight = false;
        if (this.contextRefreshPending && !this.disposed) {
          this.contextRefreshPending = false;
          this.refreshContextUsage();
        }
      });
  }

  private applyContextBreakdown(breakdown: DaemonContextBreakdown): void {
    if (this.disposed || typeof breakdown.contextBudget !== 'number' || !Number.isFinite(breakdown.contextBudget) || breakdown.contextBudget <= 0) {
      return;
    }
    const usedTokens = typeof breakdown.usedTokens === 'number' && Number.isFinite(breakdown.usedTokens) ? breakdown.usedTokens : 0;
    const freeTokens = typeof breakdown.freeTokens === 'number' && Number.isFinite(breakdown.freeTokens) ? breakdown.freeTokens : Math.max(0, breakdown.contextBudget - usedTokens);
    const next: DaemonContextUsage = {
      modelId: breakdown.modelId || this.settings.model || this.worker.info.activeModel || this.worker.info.model || '',
      usedTokens,
      contextBudget: breakdown.contextBudget,
      freeTokens,
    };
    const prev = this.context;
    if (prev && prev.modelId === next.modelId && prev.usedTokens === next.usedTokens && prev.contextBudget === next.contextBudget && prev.freeTokens === next.freeTokens) {
      return;
    }
    this.context = next;
    this.bumpLive();
  }

  /**
   * Deduplicates the PTY-only `~/.factory/mcp.json` `droid-office` entry (which always fails in the
   * shared daemon because per-worker `DROID_OFFICE_HOOK_TOKEN` is unset) and ensures the session-injected
   * `droid-office-session` built-in server is represented when Office MCP is enabled for this worker.
   */
  private normalizeSessionMcpServers(rawServers: readonly DaemonMcpServerInfo[]): { servers: DaemonMcpServerInfo[]; summary: DaemonMcpSummary } {
    const officeInjected = Boolean(buildOfficeMcpServers(this.cb.mcpConfig(this.worker)));
    const hasSessionOffice = rawServers.some((s) => s.builtIn || s.name.trim().toLowerCase() === OFFICE_MCP_SESSION_NAME);
    const suppressUserOffice = officeInjected || hasSessionOffice;
    const servers: DaemonMcpServerInfo[] = [];
    for (const s of rawServers) {
      const lower = s.name.trim().toLowerCase();
      if (suppressUserOffice && !s.builtIn && (lower === OFFICE_MCP_USER_NAME || lower === 'droid_office')) {
        continue;
      }
      if (lower === OFFICE_MCP_SESSION_NAME) {
        servers.push({ ...s, builtIn: true, displayName: s.displayName ?? 'Droid Office' });
      } else {
        servers.push(s);
      }
    }
    if (officeInjected && !hasSessionOffice) {
      const prevBuiltIn = this.mcpServers.find((s) => s.name === OFFICE_MCP_SESSION_NAME);
      servers.unshift({
        name: OFFICE_MCP_SESSION_NAME,
        displayName: 'Droid Office',
        status: 'connected',
        serverType: 'http',
        builtIn: true,
        source: 'session',
        ...(prevBuiltIn?.toolCount !== undefined ? { toolCount: prevBuiltIn.toolCount } : {}),
      });
    }
    return { servers, summary: summarizeMcpServers(servers) };
  }

  // ── Inbound Notification & RPC Handling ────────────────────────────────────────────────────────

  private applyInitialState(initial: ProvisionedSession, opts?: { reconcileSince?: DaemonSessionRuntime['liveRevs'] }): void {
    const since = opts?.reconcileSince;
    const unchanged = (key: keyof DaemonSessionRuntime['liveRevs']) => !since || this.liveRevs[key] === since[key];

    if (unchanged('settings')) {
      this.applySettingsObject(initial.settings);
    }
    const sess = record(initial.session);
    const title = str(sess.title);
    if (title && !this.worker.info.title) this.worker.info.title = title;
    const rawMessages = Array.isArray(initial.messages) ? initial.messages : Array.isArray(sess.messages) ? sess.messages : undefined;
    if (rawMessages && unchanged('messages')) {
      const converted = rawMessages.map(toFactoryMessage).filter((m): m is FactoryMessage => Boolean(m));
      this.recentMessages = converted.slice(-MAX_RECENT_MESSAGES);
    }

    if (unchanged('queue') && initial.queuedMessagesSnapshot !== undefined) {
      this.applyQueuedMessagesList(initial.queuedMessagesSnapshot);
    }
    if (unchanged('bg') && initial.backgroundProcesses !== undefined) {
      this.applyBackgroundProcessesList(initial.backgroundProcesses.processes ?? []);
    }

    const sawLiveIdle = Boolean(since && this.liveRevs.working !== since.working && this.working === 'idle');
    const canHydrateSnapshotPrompt = unchanged('prompt') && !sawLiveIdle && (unchanged('working') || this.working === 'waiting_for_tool_confirmation');
    let hydratedPrompt = false;
    if (canHydrateSnapshotPrompt) {
      this.clearPrompt();
      const askReq = Array.isArray(initial.pendingAskUserRequests) ? initial.pendingAskUserRequests[0] : undefined;
      const permReq = Array.isArray(initial.pendingPermissions) ? initial.pendingPermissions[0] : undefined;
      const pickReq = Array.isArray(initial.pendingPickOptionsRequests) ? initial.pendingPickOptionsRequests[0] : undefined;
      const askObj = record(askReq);
      const permObj = record(permReq);
      const pickObj = record(pickReq);
      const askId = str(askObj.requestId);
      const permId = str(permObj.requestId);
      const pickId = str(pickObj.requestId);
      if (askId && !this.resolvedPromptIds.has(askId)) {
        this.hasWorked = true;
        if (unchanged('stream')) this.stream = undefined;
        this.handleAskUser(askId, askObj);
        hydratedPrompt = true;
      } else if (permId && !this.resolvedPromptIds.has(permId)) {
        this.hasWorked = true;
        if (unchanged('stream')) this.stream = undefined;
        this.handleRequestPermission(permId, permObj);
        hydratedPrompt = true;
      } else if (pickId && !this.resolvedPromptIds.has(pickId)) {
        this.hasWorked = true;
        if (unchanged('stream')) this.stream = undefined;
        this.handlePickOptions(pickId, pickObj);
        hydratedPrompt = true;
      }
    } else if (sawLiveIdle && unchanged('prompt')) {
      this.clearPrompt();
    }

    if (unchanged('working') && !hydratedPrompt) {
      const rawWorking = initial.workingState ?? sess.workingState;
      const workingState = rawWorking !== undefined ? normalizeWorking(rawWorking) : 'idle';
      this.working = workingState;
      if (workingState === 'idle') {
        if (unchanged('stream')) this.stream = undefined;
        if (unchanged('tools')) {
          this.liveTools.clear();
          this.worker.activeTool.delete(this._sessionId);
          this.worker.currentTool = undefined;
        }
        if (!this.prompt) this.turnSince = undefined;
        if (!this.prompt && (this.worker.info.status === 'working' || this.worker.info.status === 'needs_input')) {
          const target: WorkerStatus = this.hasWorked ? 'done' : 'idle';
          clockWork(this.worker.info, target);
          this.cb.setStatus(this.worker, target);
        }
      } else {
        this.hasWorked = true;
        this.phaseSince = this.now();
        this.turnSince ??= this.now();
        if (!this.prompt) {
          const target: WorkerStatus = workingState === 'waiting_for_tool_confirmation' ? 'needs_input' : 'working';
          clockWork(this.worker.info, target);
          this.cb.setStatus(this.worker, target);
        }
      }
    }
  }

  private applyQueuedMessagesList(rawList: unknown[]): void {
    const steering: DaemonQueuedItem[] = [];
    const queued: DaemonQueuedItem[] = [];
    for (const item of rawList) {
      const obj = record(item);
      const requestId = str(obj.requestId) ?? str(obj.id);
      const text = str(obj.text) ?? '';
      if (!requestId) continue;
      const entry: DaemonQueuedItem = {
        requestId,
        text,
        ...(num(obj.createdAt) !== undefined ? { createdAt: num(obj.createdAt) } : {}),
      };
      const placement = str(obj.queuePlacement) ?? str(obj.placement);
      if (placement === 'end_of_loop') queued.push(entry);
      else steering.push(entry);
    }
    this.queue = { steering, queued };
    this.worker.queued = queued.length;
  }

  private applyBackgroundProcessesList(list: unknown[]): void {
    this.backgroundProcesses = list
      .map((p) => {
        const obj = record(p);
        const id = str(obj.id) ?? str(obj.processId);
        const command = str(obj.command);
        if (!id || !command) return undefined;
        return {
          id,
          command,
          startedAt: num(obj.startedAtMs) ?? num(obj.startedAt) ?? this.now(),
          ...(num(obj.pid) !== undefined ? { pid: num(obj.pid) } : {}),
        };
      })
      .filter((x): x is DaemonBackgroundProcess => Boolean(x));
  }

  private applySettingsObject(raw: Record<string, unknown>): void {
    const model = str(raw.modelId) ?? str(raw.model);
    if (model) {
      this.settings.model = model;
      this.settings.modelName = this.cb.modelName?.(model) ?? this.settings.modelName;
      this.worker.info.activeModel = model;
    }
    const effort = str(raw.reasoningEffort);
    if (effort) {
      this.settings.reasoningEffort = effort;
      if (isAgentEffort(effort)) this.worker.info.activeEffort = effort;
    }
    const mode = str(raw.interactionMode);
    if (mode) this.settings.interactionMode = mode;
    const autonomyLevel = str(raw.autonomyLevel);
    if (autonomyLevel) this.settings.autonomyLevel = autonomyLevel;
    const autonomyMode = str(raw.autonomyMode);
    if (autonomyMode) this.settings.autonomyMode = autonomyMode;
  }

  private switchToSession(newSessionId: string): Promise<void> {
    if (!newSessionId) return Promise.resolve();
    return withWorkerSessionGate(this.worker, () => this.switchToSessionUnlocked(newSessionId));
  }

  private async switchToSessionUnlocked(newSessionId: string): Promise<void> {
    const prevSessionId = this._sessionId;
    if (!newSessionId || newSessionId === prevSessionId || this.disposed || this.worker.handoffLock) return;
    if (this.worker.daemonSession && this.worker.daemonSession !== this) return;
    const loaded = await this.daemon.loadSession({
      sessionId: newSessionId,
      cwd: this.cb.cwd(this.worker.info),
      mcp: this.cb.mcpConfig(this.worker),
      denyTask: this.cb.denyTask() ?? true,
    });
    if (this.disposed || this.worker.handoffLock || (this.worker.daemonSession && this.worker.daemonSession !== this)) {
      await this.daemon.closeSession(newSessionId).catch(() => {});
      return;
    }
    this.sessionGen++;
    this.resolvedPromptIds.clear();
    this.daemon.registerSession(newSessionId, this.listener);
    this.daemon.unregisterSession(prevSessionId, this.listener);
    this._sessionId = newSessionId;
    this.worker.info.sessionId = newSessionId;
    this.worker.activeTool.delete(prevSessionId);
    this.stream = undefined;
    this.liveTools.clear();
    this.queue = { steering: [], queued: [] };
    this.worker.queued = 0;
    this.clearPrompt();
    this.applyInitialState(loaded);
    await this.daemon.closeSession(prevSessionId).catch(() => {});
    this.cb.emitUpdate(this.worker);
    this.cb.persist();
    this.bumpLive();
    this.scheduleScreenEmit(true);
    this.refreshMcpSummary();
    this.refreshContextUsage();
  }

  private handleNotification(n: Record<string, unknown>): void {
    if (this.disposed) return;
    const type = str(n.type);
    if (!type) return;
    this.worker.hookAt = this.now();

    switch (type) {
      case 'droid_working_state_changed': {
        this.liveRevs.working++;
        const next = normalizeWorking(n.newState ?? n.workingState ?? n.state);
        const prev = this.working;
        this.working = next;
        this.transientLabel = undefined;
        if (next !== prev) this.phaseSince = this.now();
        if (next === 'idle') {
          this.stream = undefined;
          if (!this.prompt) {
            this.turnSince = undefined;
            const target: WorkerStatus = this.hasWorked ? 'done' : 'idle';
            clockWork(this.worker.info, target);
            this.cb.setStatus(this.worker, target);
          }
          this.bumpLive();
          this.scheduleScreenEmit(true);
        } else if (next === 'waiting_for_tool_confirmation') {
          clockWork(this.worker.info, 'needs_input');
          this.cb.setStatus(this.worker, 'needs_input');
          this.bumpLive();
          this.scheduleScreenEmit(true);
        } else {
          this.hasWorked = true;
          if (next === 'compacting_conversation') {
            this.worker.info.activity = 'Compacting conversation…';
          }
          if (!this.worker.info.workingSince) this.worker.info.workingSince = this.now();
          this.turnSince ??= this.worker.info.workingSince;
          clockWork(this.worker.info, 'working');
          this.cb.setStatus(this.worker, 'working');
          this.bumpLive();
          this.scheduleScreenEmit(false);
        }
        break;
      }

      case 'assistant_text_delta': {
        const delta = typeof n.textDelta === 'string' ? n.textDelta : typeof n.delta === 'string' ? n.delta : '';
        if (!delta) break;
        this.transientLabel = undefined;
        this.liveRevs.stream++;
        const messageId = str(n.messageId);
        if (this.stream?.kind === 'text' && (!messageId || !this.stream.messageId || this.stream.messageId === messageId)) {
          this.stream.text += delta;
        } else {
          this.stream = { kind: 'text', text: delta, since: this.now(), ...(messageId ? { messageId } : {}) };
        }
        this.worker.outputAt = this.now();
        this.bumpLive();
        this.scheduleScreenEmit(false);
        break;
      }

      case 'assistant_text_complete': {
        this.liveRevs.stream++;
        const messageId = str(n.messageId);
        if (this.stream?.kind === 'text' && (!messageId || this.stream.messageId === messageId)) {
          const finalText = typeof n.text === 'string' ? n.text : undefined;
          if (finalText !== undefined) this.stream.text = finalText;
        }
        this.bumpLive();
        this.scheduleScreenEmit(false);
        break;
      }

      case 'assistant_message_retracted': {
        this.liveRevs.stream++;
        const messageId = str(n.messageId);
        if (this.stream && (!messageId || this.stream.messageId === messageId)) {
          this.stream = undefined;
          this.bumpLive();
          this.scheduleScreenEmit(true);
        }
        break;
      }

      case 'thinking_text_delta': {
        const delta = typeof n.textDelta === 'string' ? n.textDelta : typeof n.delta === 'string' ? n.delta : '';
        if (!delta) break;
        this.transientLabel = undefined;
        this.liveRevs.stream++;
        const messageId = str(n.messageId);
        if (this.stream?.kind === 'thinking' && (!messageId || !this.stream.messageId || this.stream.messageId === messageId)) {
          this.stream.text += delta;
        } else {
          this.stream = { kind: 'thinking', text: delta, since: this.now(), ...(messageId ? { messageId } : {}) };
        }
        this.worker.outputAt = this.now();
        this.bumpLive();
        this.scheduleScreenEmit(false);
        break;
      }

      case 'thinking_text_complete': {
        this.liveRevs.stream++;
        if (this.stream?.kind === 'thinking') {
          this.stream = undefined;
          this.bumpLive();
          this.scheduleScreenEmit(false);
        }
        break;
      }

      case 'create_message': {
        this.liveRevs.messages++;
        this.liveRevs.stream++;
        const rawMsg = record(n.message);
        const msgId = str(rawMsg.id);
        if (this.stream && (!msgId || !this.stream.messageId || this.stream.messageId === msgId)) {
          this.stream = undefined;
        }
        const converted = toFactoryMessage(rawMsg);
        if (converted) {
          this.recentMessages.push(converted);
          if (this.recentMessages.length > MAX_RECENT_MESSAGES) {
            this.recentMessages.splice(0, this.recentMessages.length - MAX_RECENT_MESSAGES);
          }
          for (const block of converted.blocks) {
            if (block.type === 'tool_use' && block.name === 'TodoWrite') {
              this.applyTodoUpdate(block.input);
            }
          }
        }
        this.worker.outputAt = this.now();
        this.bumpLive();
        this.scheduleScreenEmit(false);
        break;
      }

      case 'tool_call': {
        this.liveRevs.tools++;
        const toolUse = record(n.toolUse);
        const toolCallId = str(toolUse.id) ?? str(n.toolUseId) ?? str(n.toolCallId) ?? str(n.id) ?? `${this.now()}`;
        const name = str(toolUse.name) ?? str(n.toolName) ?? str(n.name) ?? 'Tool';
        const input = toolUse.input !== undefined ? record(toolUse.input) : record(n.input ?? n.toolInput ?? n.parameters);
        const detail = summarizeToolInput(name, input);
        const startedAt = this.now();
        this.liveTools.set(toolCallId, { id: toolCallId, name, input, detail, startedAt, phase: 'running' });
        this.worker.currentTool = { name, summary: detail ?? name, at: startedAt };
        this.worker.activeTool.set(this._sessionId, { tool: name, input, startedAt });
        this.worker.lastTool.set(this._sessionId, { tool: name, input });
        this.worker.info.action = toolAction(name, input);
        this.worker.info.activity = truncate(detail ? `${name}: ${detail}` : name, 80);
        if (name === 'TodoWrite') this.applyTodoUpdate(input);
        this.cb.emitUpdate(this.worker);
        this.bumpLive();
        this.scheduleScreenEmit(false);
        break;
      }

      case 'tool_progress_update': {
        this.liveRevs.tools++;
        const toolCallId = str(n.toolUseId) ?? str(n.toolCallId) ?? str(n.id);
        const tool = (toolCallId ? this.liveTools.get(toolCallId) : undefined) ?? [...this.liveTools.values()].at(-1);
        if (!tool) break;
        const update = record(n.update);
        const chunk = str(n.output) ?? str(update.output) ?? str(update.stdout) ?? str(update.text) ?? str(n.text);
        if (chunk) {
          const combined = tool.output ? `${tool.output}\n${chunk}` : chunk;
          tool.output = combined.split('\n').slice(-MAX_TOOL_OUTPUT_LINES).join('\n');
          this.worker.outputAt = this.now();
          this.bumpLive();
          this.scheduleScreenEmit(false);
        }
        break;
      }

      case 'tool_result': {
        this.liveRevs.tools++;
        const toolCallId = str(n.toolUseId) ?? str(n.toolCallId) ?? str(n.id);
        const finished = toolCallId ? this.liveTools.get(toolCallId) : undefined;
        if (toolCallId) this.liveTools.delete(toolCallId);
        const name = finished?.name ?? str(n.toolName) ?? 'Tool';
        const input = finished?.input ?? {};
        const isError = n.isError === true || n.is_error === true;
        const outputText = extractContentText(n.content) || extractContentText(n.result);
        if (this.worker.currentTool && (!finished || this.worker.currentTool.name === finished.name)) {
          this.worker.completedTool = { ...this.worker.currentTool, at: this.now() };
          this.worker.currentTool = undefined;
        }
        if (this.liveTools.size === 0) {
          this.worker.activeTool.delete(this._sessionId);
        }
        if (isError || (outputText && outputFailed(outputText))) {
          if (++this.worker.failStreak >= FAILS_TO_DESPAIR) this.worker.info.action = 'failing';
        } else {
          this.worker.failStreak = 0;
        }
        const refresh = toolRefresh(name, input);
        if (refresh) {
          this.cb.onTool?.(this.worker.info.id, refresh);
          if (refresh.branch) void this.cb.syncBranch(this.worker);
        }
        this.cb.emitUpdate(this.worker);
        this.bumpLive();
        this.scheduleScreenEmit(false);
        break;
      }

      case 'session_token_usage_changed': {
        const usage = record(n.tokenUsage ?? n.usage ?? n);
        const lastCall = record(n.lastCallTokenUsage);
        const lastCallUsed =
          num(lastCall.inputTokens) !== undefined || num(lastCall.cacheReadTokens) !== undefined || num(lastCall.cacheCreationTokens) !== undefined
            ? (num(lastCall.inputTokens) ?? 0) + (num(lastCall.outputTokens) ?? 0) + (num(lastCall.cacheReadTokens) ?? 0) + (num(lastCall.cacheCreationTokens) ?? 0)
            : undefined;
        const summed = num(usage.inputTokens) !== undefined ? (num(usage.inputTokens) ?? 0) + (num(usage.outputTokens) ?? 0) + (num(usage.cacheReadTokens) ?? 0) + (num(usage.cacheCreationTokens) ?? 0) : undefined;
        const explicitBudget = num(usage.contextBudget) ?? num(usage.contextWindow) ?? num(usage.maxTokens) ?? num(n.contextBudget) ?? num(n.contextWindow);
        const usedTokens = num(usage.usedTokens) ?? num(usage.totalTokens) ?? lastCallUsed ?? summed;
        const contextBudget = explicitBudget ?? this.context?.contextBudget;
        if (usedTokens !== undefined && contextBudget !== undefined && contextBudget > 0) {
          this.context = {
            modelId: str(usage.modelId) ?? this.settings.model ?? this.worker.info.activeModel ?? this.worker.info.model ?? '',
            usedTokens,
            contextBudget,
            freeTokens: num(usage.freeTokens) ?? Math.max(0, contextBudget - usedTokens),
          };
          this.bumpLive();
        }
        // Real SDK `session_token_usage_changed` omits `contextBudget`; sync exact breakdown from daemon.
        if (explicitBudget === undefined) {
          this.refreshContextUsage();
        }
        break;
      }

      case 'queued_messages_changed': {
        this.liveRevs.queue++;
        const rawList = Array.isArray(n.queuedMessages) ? n.queuedMessages : Array.isArray(n.messages) ? n.messages : [];
        this.applyQueuedMessagesList(rawList);
        this.bumpLive();
        break;
      }

      case 'queued_messages_discarded': {
        this.liveRevs.queue++;
        this.queue = { steering: [], queued: [] };
        this.worker.queued = 0;
        this.bumpLive();
        break;
      }

      case 'queued_message_handed_back': {
        this.liveRevs.queue++;
        const reqId = str(n.requestId);
        if (reqId) {
          this.queue = {
            steering: this.queue.steering.filter((q) => q.requestId !== reqId),
            queued: this.queue.queued.filter((q) => q.requestId !== reqId),
          };
          this.worker.queued = this.queue.queued.length;
          this.bumpLive();
        }
        break;
      }

      case 'settings_updated': {
        this.liveRevs.settings++;
        const prevModel = this.settings.model;
        const nextSettings = record(n.settings ?? n);
        this.applySettingsObject(nextSettings);
        this.cb.emitUpdate(this.worker);
        this.bumpLive();
        this.scheduleScreenEmit(false);
        if (this.settings.model && this.settings.model !== prevModel) this.refreshContextUsage();
        break;
      }

      case 'session_title_updated': {
        const title = str(n.title);
        if (title && title !== this.worker.info.title) {
          this.worker.info.title = title;
          this.cb.emitUpdate(this.worker);
          this.cb.persist();
        }
        break;
      }

      case 'session_compacted': {
        const newId = str(n.newSessionId);
        if (newId && newId !== this._sessionId) {
          void this.switchToSession(newId).catch(() => {});
          break;
        }
        this.stream = undefined;
        this.bumpLive();
        this.scheduleScreenEmit(true);
        this.refreshContextUsage();
        break;
      }

      case 'mcp_status_changed': {
        const rawList = Array.isArray(n.servers) ? n.servers : [];
        if (rawList.length) {
          const parsed = rawList.map((s) => normalizeMcpServerInfo(s)).filter((x): x is DaemonMcpServerInfo => Boolean(x));
          const normalized = this.normalizeSessionMcpServers(parsed);
          this.mcpServers = normalized.servers;
          this.mcpSummary = normalized.summary;
          for (const s of this.mcpServers) {
            if (s.pendingAuthState) this.pendingAuthStates.set(s.name, s.pendingAuthState);
          }
          this.bumpLive();
          this.cb.onMcpList?.(this.worker.info.id, this.mcpServers, this.mcpSummary);
        } else {
          this.refreshMcpSummary();
        }
        break;
      }

      case 'mcp_auth_required': {
        const serverName = str(n.serverName);
        if (!serverName) break;
        const authUrl = str(n.authUrl) ?? str(n.url);
        const message = str(n.message);
        const state = str(n.state);
        if (state) this.pendingAuthStates.set(serverName, state);
        this.cb.onMcpAuth?.(this.worker.info.id, {
          serverName,
          ...(authUrl ? { authUrl } : {}),
          ...(message ? { message } : {}),
          ...(state ? { state } : {}),
          outcome: 'started',
        });
        this.refreshMcpSummary();
        break;
      }

      case 'mcp_auth_completed': {
        const serverName = str(n.serverName);
        if (!serverName) break;
        this.pendingAuthStates.delete(serverName);
        const error = str(n.error);
        const success = n.success !== false && !error;
        this.cb.onMcpAuth?.(this.worker.info.id, {
          serverName,
          outcome: success ? 'success' : 'failed',
          ...(error ? { error } : {}),
        });
        this.refreshMcpSummary();
        break;
      }

      case 'background_processes_changed': {
        this.liveRevs.bg++;
        const list = Array.isArray(n.processes) ? n.processes : Array.isArray(n.backgroundProcesses) ? n.backgroundProcesses : [];
        this.applyBackgroundProcessesList(list);
        this.bumpLive();
        break;
      }

      case 'permission_resolved':
      case 'ask_user_resolved': {
        this.liveRevs.prompt++;
        const reqId = str(n.requestId);
        if (reqId) this.resolvedPromptIds.add(reqId);
        const callId = str(n.toolCallId);
        if (this.prompt && (!reqId || this.prompt.requestId === reqId) && (!callId || this.prompt.toolCallId === callId)) {
          this.clearPrompt();
          this.bumpLive();
          this.scheduleScreenEmit(true);
        }
        break;
      }

      case 'agent_turn_completed': {
        this.liveRevs.working++;
        this.liveRevs.stream++;
        this.liveRevs.tools++;
        this.stream = undefined;
        this.transientLabel = undefined;
        this.liveTools.clear();
        this.worker.activeTool.delete(this._sessionId);
        this.worker.currentTool = undefined;
        this.working = 'idle';
        this.turnSince = undefined;
        this.phaseSince = this.now();
        if (this.worker.info.todos && todosFinished(this.worker.info.todos)) {
          delete this.worker.info.todos;
          delete this.worker.todoSteps;
        }
        // Flush any office notices held in outbox or team beforeStop reminders.
        if (this.worker.outbox.length) {
          const notes = this.worker.outbox.splice(0, this.worker.outbox.length);
          this.cb.persist();
          void this.sendPrompt(notes.join('\n\n')).catch(() => {});
          break;
        }
        if (!this.beforeStopBlocked) {
          const reminder = this.cb.beforeStop?.(this.worker.info);
          if (reminder) {
            this.beforeStopBlocked = true;
            void this.sendPrompt(reminder, { internalReminder: true }).catch(() => {
              this.beforeStopBlocked = false;
            });
            break;
          }
        }
        this.beforeStopBlocked = false;
        if (!this.prompt) {
          clockWork(this.worker.info, 'done');
          this.cb.setStatus(this.worker, 'done');
        }
        this.bumpLive();
        this.scheduleScreenEmit(true);
        this.refreshContextUsage();
        void this.cb.syncBranch(this.worker);
        break;
      }

      case 'llm_retry': {
        const msg = str(n.message) ?? str(n.reason) ?? 'Retrying model request…';
        this.transientLabel = truncate(msg, 80);
        this.worker.info.activity = this.transientLabel;
        this.cb.emitUpdate(this.worker);
        this.bumpLive();
        break;
      }

      case 'error': {
        const msg = str(n.message) ?? str(n.error) ?? 'Daemon session error';
        this.transientLabel = truncate(msg, 80);
        this.worker.info.activity = this.transientLabel;
        this.cb.emitUpdate(this.worker);
        this.bumpLive();
        this.scheduleScreenEmit(true);
        break;
      }
    }
  }

  private handleAskUser(requestId: string, params: Record<string, unknown>): void {
    if (this.disposed) return;
    this.liveRevs.prompt++;
    this.liveRevs.working++;
    const rawQuestions = Array.isArray(params.questions) ? params.questions : [];
    const questions: AskUserPromptQuestion[] = rawQuestions.map((q, idx) => {
      const obj = record(q);
      const rawOptions = Array.isArray(obj.options) ? obj.options : [];
      const options: string[] = [];
      const optionDescriptions: string[] = [];
      let hasDesc = false;
      for (const opt of rawOptions) {
        if (typeof opt === 'string') {
          options.push(opt);
          optionDescriptions.push('');
        } else {
          const o = record(opt);
          const label = str(o.label) ?? str(o.text) ?? '';
          if (label) {
            options.push(label);
            const desc = str(o.description) ?? '';
            if (desc) hasDesc = true;
            optionDescriptions.push(desc);
          }
        }
      }
      return {
        index: num(obj.index) ?? idx,
        ...((str(obj.topic) ?? str(obj.header)) ? { topic: str(obj.topic) ?? str(obj.header) } : {}),
        question: str(obj.question) ?? 'Question',
        options,
        ...(hasDesc ? { optionDescriptions } : {}),
        ...(typeof obj.multiSelect === 'boolean' ? { multiSelect: obj.multiSelect } : {}),
      };
    });

    const toolCallId = str(params.toolCallId);
    this.prompt = {
      kind: 'ask_user',
      requestId,
      ...(toolCallId ? { toolCallId } : {}),
      ...(str(params.context) ? { context: str(params.context) } : {}),
      ...(typeof params.blocking === 'boolean' ? { blocking: params.blocking } : {}),
      questions,
    };

    const askQuestions: AskedQuestion[] = questions.map((q) => ({
      question: q.question,
      ...(q.topic ? { topic: q.topic } : {}),
      options: q.options,
      multiSelect: Boolean(q.multiSelect),
    }));
    this.worker.info.ask = { kind: 'question', questions: askQuestions };
    this.worker.info.activity = questions[0]?.question ? truncate(`Asks: ${questions[0].question}`, 80) : 'Waiting for answer';
    this.working = 'waiting_for_tool_confirmation';
    this.phaseSince = this.now();
    clockWork(this.worker.info, 'needs_input');
    this.cb.setStatus(this.worker, 'needs_input');
    this.bumpLive();
    this.scheduleScreenEmit(true);
  }

  private handleRequestPermission(requestId: string, params: Record<string, unknown>): void {
    if (this.disposed) return;
    this.liveRevs.prompt++;
    this.liveRevs.working++;
    const toolUses = Array.isArray(params.toolUses) ? params.toolUses : [];
    const first = record(toolUses[0]);
    const toolUse = record(first.toolUse);
    const details = record(first.confirmationDetails ?? first.details);
    const toolCallId = str(toolUse.id);
    const toolName = str(toolUse.name) ?? 'Tool';
    const input = record(toolUse.input);
    const confType = str(details.type) ?? str(first.confirmationType);

    if (toolCallId) {
      const existing = this.liveTools.get(toolCallId);
      if (existing) existing.phase = 'waiting_permission';
    }

    if (confType === 'exit_spec_mode' || toolName === 'ExitSpecMode') {
      const plan = str(details.plan) ?? str(input.plan) ?? '';
      const title = str(details.title) ?? str(input.title);
      const planPath = str(details.planPath) ?? str(input.planPath);
      this.prompt = {
        kind: 'exit_spec_mode',
        requestId,
        ...(toolCallId ? { toolCallId } : {}),
        ...(title ? { title } : {}),
        plan,
        ...(planPath ? { planPath } : {}),
      };
      this.worker.info.ask = {
        kind: 'permission',
        tool: 'ExitSpecMode',
        summary: title ?? 'Review and approve implementation plan',
      };
      this.worker.info.activity = title ? truncate(`Plan ready: ${title}`, 80) : 'Plan ready for approval';
    } else {
      const command = str(details.command) ?? str(input.command);
      const filePath = str(details.filePath) ?? str(details.path) ?? str(input.file_path) ?? str(input.path);
      const summary = str(details.summary) ?? str(details.description) ?? str(details.title) ?? str(input.summary) ?? str(input.description);
      const optionSource = Array.isArray(details.options) ? details.options : Array.isArray(params.options) ? params.options : undefined;
      const rawOptions = optionSource?.map((x) => (typeof x === 'string' ? x : (str(record(x).label) ?? str(record(x).value)))).filter((x): x is string => Boolean(x));
      this.prompt = {
        kind: 'tool_permission',
        requestId,
        ...(toolCallId ? { toolCallId } : {}),
        toolName,
        ...(confType ? { confirmationType: confType } : {}),
        ...(summary ? { summary } : {}),
        ...(command ? { command } : {}),
        ...(filePath ? { filePath } : {}),
        ...(rawOptions?.length ? { options: rawOptions } : {}),
      };
      const ask: WorkerAsk = permissionAsk(toolName, { ...input, ...(command ? { command } : {}), ...(filePath ? { file_path: filePath } : {}), ...(summary ? { summary } : {}) }, false);
      this.worker.info.ask = ask;
      this.worker.info.activity = truncate(`Permission needed: ${toolName}`, 80);
    }

    this.working = 'waiting_for_tool_confirmation';
    this.phaseSince = this.now();
    clockWork(this.worker.info, 'needs_input');
    this.cb.setStatus(this.worker, 'needs_input');
    this.bumpLive();
    this.scheduleScreenEmit(true);
  }

  private handlePickOptions(requestId: string, params: Record<string, unknown>): void {
    if (this.disposed) return;
    this.liveRevs.prompt++;
    this.liveRevs.working++;
    const rawRows = Array.isArray(params.rows) ? params.rows : [];
    const rows: PickOptionsPromptRow[] = rawRows
      .map((r) => {
        const obj = record(r);
        const id = str(obj.id);
        const label = str(obj.label);
        if (!id || !label) return undefined;
        return { id, label, ...(str(obj.detail) ? { detail: str(obj.detail) } : {}) };
      })
      .filter((x): x is PickOptionsPromptRow => Boolean(x));
    const title = str(params.title) ?? 'Choose an option';
    const multi = params.multi === true;
    const preselectedIds = Array.isArray(params.preselectedIds) ? params.preselectedIds.filter((x): x is string => typeof x === 'string') : [];
    const toolCallId = str(params.toolCallId);

    this.prompt = {
      kind: 'pick_options',
      requestId,
      ...(toolCallId ? { toolCallId } : {}),
      title,
      ...(str(params.hint) ? { hint: str(params.hint) } : {}),
      ...(str(params.emptyText) ? { emptyText: str(params.emptyText) } : {}),
      rows,
      multi,
      preselectedIds,
      ...(str(params.initialSearch) ? { initialSearch: str(params.initialSearch) } : {}),
    };

    this.worker.info.ask = {
      kind: 'question',
      questions: [{ question: title, options: rows.map((r) => r.label), multiSelect: multi }],
    };
    this.worker.info.activity = truncate(title, 80);
    this.working = 'waiting_for_tool_confirmation';
    this.phaseSince = this.now();
    clockWork(this.worker.info, 'needs_input');
    this.cb.setStatus(this.worker, 'needs_input');
    this.bumpLive();
    this.scheduleScreenEmit(true);
  }

  private clearPrompt(): void {
    const prevToolId = this.prompt?.toolCallId;
    this.prompt = undefined;
    delete this.worker.info.ask;
    if (prevToolId) {
      const tool = this.liveTools.get(prevToolId);
      if (tool && tool.phase === 'waiting_permission') tool.phase = 'running';
    }
  }

  private applyTodoUpdate(input: Record<string, unknown>): void {
    const progress = todoProgress(input);
    const steps = todoItems(input);
    if (progress) {
      this.worker.info.todos = progress;
      this.worker.todoSteps = steps;
    } else {
      delete this.worker.info.todos;
      delete this.worker.todoSteps;
    }
  }

  private handleDisconnect(): void {
    if (this.disposed) return;
    this.worker.info.activity = 'Reconnecting to daemon…';
    this.cb.emitUpdate(this.worker);
    this.bumpLive();
  }

  private handleReconnected(): void {
    if (this.disposed || this.reattaching) return;
    this.reattaching = true;
    const targetSessionId = this._sessionId;
    const startGen = this.sessionGen;
    void this.withSessionGate(async () => {
      if (this.disposed || this.sessionGen !== startGen || this._sessionId !== targetSessionId) {
        this.reattaching = false;
        return;
      }
      const beforeLoad = { ...this.liveRevs };
      try {
        const loaded = await this.daemon.loadSession({
          sessionId: targetSessionId,
          cwd: this.cb.cwd(this.worker.info),
          mcp: this.cb.mcpConfig(this.worker),
          denyTask: this.cb.denyTask() ?? true,
        });
        this.reattaching = false;
        if (this.disposed || this.sessionGen !== startGen || this._sessionId !== targetSessionId) {
          if (targetSessionId !== this._sessionId) {
            void this.daemon.closeSession(targetSessionId).catch(() => {});
          }
          return;
        }
        this.applyInitialState(loaded, { reconcileSince: beforeLoad });
        if (this.worker.info.activity === 'Reconnecting to daemon…') this.worker.info.activity = undefined;
        this.cb.emitUpdate(this.worker);
        this.bumpLive();
        this.scheduleScreenEmit(true);
        this.refreshMcpSummary();
        this.refreshContextUsage();
      } catch (err: unknown) {
        this.reattaching = false;
        if (this.disposed || this.sessionGen !== startGen || this._sessionId !== targetSessionId) return;
        const message = err instanceof Error ? err.message : String(err);
        this.worker.info.activity = truncate(`Reconnect failed: ${message}`, 80);
        this.cb.emitUpdate(this.worker);
      }
    });
  }

  private handleSessionClosed(reason: string): void {
    if (this.disposed) return;
    this.detach();
    if (this.worker.daemonSession === this) this.worker.daemonSession = undefined;
    this.working = 'idle';
    this.turnSince = undefined;
    this.stream = undefined;
    this.liveTools.clear();
    this.worker.activeTool.delete(this._sessionId);
    this.worker.currentTool = undefined;
    this.clearPrompt();
    clockWork(this.worker.info, 'exited');
    this.worker.info.status = 'exited';
    this.worker.info.activity = `Daemon session ended (${reason})`;
    this.cb.emitUpdate(this.worker);
    this.cb.persist();
    this.bumpLive();
  }

  // ── Live Broadcast & Throttled Synthetic 3D Screen ─────────────────────────────────────────────

  private bumpLive(): void {
    this.rev++;
    this.onRev?.(this.rev);
    this.cb.emitThreadLive(this.worker.info.id);
  }

  private renderSyntheticFrame(): ScreenFrame | undefined {
    const modelLabel = this.settings.modelName ?? (this.settings.model ? (this.cb.modelName?.(this.settings.model) ?? this.settings.model) : undefined);
    const liveTools: SyntheticLiveTool[] = [...this.liveTools.values()].map((t) => ({
      name: t.name,
      ...(t.detail ? { detail: t.detail } : {}),
      ...(t.output ? { output: t.output } : {}),
      phase: t.phase,
    }));
    const firstTool = this.liveTools.values().next().value as ActiveDaemonTool | undefined;
    const raw = syntheticScreen(this.recentMessages, {
      cols: SYNTHETIC_SCREEN_COLS,
      rows: SYNTHETIC_SCREEN_ROWS,
      ...(modelLabel ? { model: modelLabel } : {}),
      ...(this.settings.interactionMode ? { interactionMode: this.settings.interactionMode } : {}),
      ...(workingLabel(this.working, firstTool?.name) ? { statusLabel: workingLabel(this.working, firstTool?.name) } : {}),
      ...(this.stream ? { stream: { kind: this.stream.kind, text: this.stream.text } } : {}),
      ...(liveTools.length ? { liveTools } : {}),
      ...(this.setupState && (this.setupState.running || this.setupState.error) ? { setup: this.setupState } : {}),
    });
    if (!raw) return undefined;
    return { ...raw, full: true };
  }

  private emitScreenNow(): void {
    if (this.disposed) return;
    if (this.screenTimer) {
      clearTimeout(this.screenTimer);
      this.screenTimer = undefined;
    }
    const frame = this.renderSyntheticFrame();
    if (!frame) return;
    this.lastScreenFrame = frame;
    this.lastScreenEmitAt = this.now();
    this.cb.emitScreen(this.worker.info.id, frame);
  }

  private scheduleScreenEmit(immediate: boolean): void {
    if (this.disposed) return;
    const elapsed = this.now() - this.lastScreenEmitAt;
    if (immediate || elapsed >= SCREEN_THROTTLE_MS) {
      this.emitScreenNow();
      return;
    }
    if (this.screenTimer) return;
    const wait = Math.max(1, SCREEN_THROTTLE_MS - elapsed);
    this.screenTimer = setTimeout(() => {
      this.screenTimer = undefined;
      this.emitScreenNow();
    }, wait);
    this.screenTimer.unref();
  }
}
