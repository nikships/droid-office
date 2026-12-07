import type {
  AskUserPromptQuestion,
  DaemonBackgroundProcess,
  DaemonContextUsage,
  DaemonMcpSummary,
  DaemonQueuedItem,
  DaemonQueueState,
  DaemonSetupState,
  PickOptionsPromptRow,
  ThreadInteractivePrompt,
  WorkerRuntime,
} from '../../shared/daemon';
import type { ThreadEntry } from '../../shared/worker-thread';

/**
 * The parts of a `thread.live` message (see the live layer in `src/shared/thread-live.ts`) the Thread's
 * shell reads, checked field by field because an older or newer office may send more or less.
 */
export interface LiveTool {
  id?: string;
  session?: string;
  name: string;
  startedAt: number;
  phase: 'running' | 'waiting_permission';
  output?: string;
  more?: number;
}

export interface LiveSettings {
  model?: string;
  modelName?: string;
  reasoningEffort?: string;
  interactionMode?: string;
}

export interface LiveStream {
  kind: 'thinking' | 'text';
  text: string;
  since: number;
  messageId?: string;
}

export interface LiveView {
  rev: number;
  /** Server clock when computed, for timers: `skew` is this client's clock minus it. */
  at: number;
  skew: number;
  runtime?: WorkerRuntime;
  status: string;
  working: string;
  label?: string;
  turnStartedAt?: number;
  phaseSince?: number;
  after?: string;
  stream?: LiveStream;
  tools: LiveTool[];
  waiting?: { kind: string; toolId?: string };
  settings?: LiveSettings;
  context?: DaemonContextUsage;
  queue?: DaemonQueueState;
  prompt?: ThreadInteractivePrompt;
  mcpSummary?: DaemonMcpSummary;
  setup?: DaemonSetupState;
  backgroundProcesses?: DaemonBackgroundProcess[];
  /** Droid's side chat (/btw) as the terminal shows it, while it is open. */
  side?: { text: string };
}

const str = (v: unknown) => (typeof v === 'string' ? v : undefined);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const bool = (v: unknown) => (typeof v === 'boolean' ? v : undefined);
const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined);
const strArray = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : undefined);

function runtimeOf(v: unknown): WorkerRuntime | undefined {
  if (v === 'daemon' || v === 'pty' || v === 'handing_off_to_pty' || v === 'handing_off_to_daemon') return v;
  return undefined;
}

function settingsOf(raw: unknown): LiveSettings | undefined {
  const s = obj(raw);
  if (!s) return undefined;
  return {
    model: str(s.model),
    modelName: str(s.modelName),
    reasoningEffort: str(s.reasoningEffort),
    interactionMode: str(s.interactionMode),
  };
}

function contextOf(raw: unknown): DaemonContextUsage | undefined {
  const c = obj(raw);
  if (!c) return undefined;
  const usedTokens = num(c.usedTokens);
  const contextBudget = num(c.contextBudget);
  const freeTokens = num(c.freeTokens);
  if (usedTokens === undefined || contextBudget === undefined) return undefined;
  return {
    modelId: str(c.modelId) ?? '',
    usedTokens,
    contextBudget,
    freeTokens: freeTokens ?? Math.max(0, contextBudget - usedTokens),
  };
}

function queueItemsOf(raw: unknown): DaemonQueuedItem[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((entry): DaemonQueuedItem[] => {
    const item = obj(entry);
    const requestId = str(item?.requestId);
    const text = str(item?.text);
    if (!item || !requestId || text === undefined) return [];
    const createdAt = num(item.createdAt);
    return [{ requestId, text, ...(createdAt !== undefined ? { createdAt } : {}) }];
  });
}

function queueOf(raw: unknown): DaemonQueueState | undefined {
  const q = obj(raw);
  if (!q) return undefined;
  return {
    steering: queueItemsOf(q.steering),
    queued: queueItemsOf(q.queued),
  };
}

function mcpSummaryOf(raw: unknown): DaemonMcpSummary | undefined {
  const m = obj(raw);
  if (!m) return undefined;
  const total = num(m.total);
  const connected = num(m.connected);
  const failing = num(m.failing);
  const needsAuth = num(m.needsAuth);
  if (total === undefined || connected === undefined || failing === undefined || needsAuth === undefined) return undefined;
  const connecting = num(m.connecting);
  const disabled = num(m.disabled);
  return {
    total,
    connected,
    failing,
    needsAuth,
    ...(connecting !== undefined ? { connecting } : {}),
    ...(disabled !== undefined ? { disabled } : {}),
  };
}

function setupOf(raw: unknown): DaemonSetupState | undefined {
  const s = obj(raw);
  if (!s) return undefined;
  const running = bool(s.running);
  if (running === undefined) return undefined;
  const lines = strArray(s.lines) ?? [];
  const error = str(s.error);
  return { running, lines, ...(error ? { error } : {}) };
}

function backgroundProcessesOf(raw: unknown): DaemonBackgroundProcess[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const list = raw.flatMap((entry): DaemonBackgroundProcess[] => {
    const p = obj(entry);
    const id = str(p?.id);
    const command = str(p?.command);
    const startedAt = num(p?.startedAt);
    if (!p || !id || !command || startedAt === undefined) return [];
    const pid = num(p.pid);
    return [{ id, command, startedAt, ...(pid !== undefined ? { pid } : {}) }];
  });
  return list.length ? list : undefined;
}

function promptOf(raw: unknown): ThreadInteractivePrompt | undefined {
  const p = obj(raw);
  if (!p) return undefined;
  const kind = str(p.kind);
  const requestId = str(p.requestId);
  if (!kind || !requestId) return undefined;
  const toolCallId = str(p.toolCallId);
  if (kind === 'ask_user') {
    const questions: AskUserPromptQuestion[] = Array.isArray(p.questions)
      ? p.questions.flatMap((entry, fallbackIdx): AskUserPromptQuestion[] => {
          const q = obj(entry);
          const question = str(q?.question);
          if (!q || !question) return [];
          const options = strArray(q.options) ?? [];
          const optionDescriptions = strArray(q.optionDescriptions);
          const topic = str(q.topic);
          const multiSelect = bool(q.multiSelect);
          return [
            {
              index: num(q.index) ?? fallbackIdx,
              question,
              options,
              ...(topic ? { topic } : {}),
              ...(optionDescriptions ? { optionDescriptions } : {}),
              ...(multiSelect !== undefined ? { multiSelect } : {}),
            },
          ];
        })
      : [];
    if (!questions.length) return undefined;
    const context = str(p.context);
    const blocking = bool(p.blocking);
    return {
      kind: 'ask_user',
      requestId,
      ...(toolCallId ? { toolCallId } : {}),
      ...(context ? { context } : {}),
      ...(blocking !== undefined ? { blocking } : {}),
      questions,
    };
  }
  if (kind === 'exit_spec_mode') {
    const plan = str(p.plan) ?? '';
    const title = str(p.title);
    const planPath = str(p.planPath);
    return {
      kind: 'exit_spec_mode',
      requestId,
      ...(toolCallId ? { toolCallId } : {}),
      ...(title ? { title } : {}),
      plan,
      ...(planPath ? { planPath } : {}),
    };
  }
  if (kind === 'pick_options') {
    const title = str(p.title) ?? 'Select an option';
    const rows: PickOptionsPromptRow[] = Array.isArray(p.rows)
      ? p.rows.flatMap((entry): PickOptionsPromptRow[] => {
          const r = obj(entry);
          const id = str(r?.id);
          const label = str(r?.label);
          if (!r || !id || !label) return [];
          const detail = str(r.detail);
          return [{ id, label, ...(detail ? { detail } : {}) }];
        })
      : [];
    const hint = str(p.hint);
    const emptyText = str(p.emptyText);
    const initialSearch = str(p.initialSearch);
    return {
      kind: 'pick_options',
      requestId,
      ...(toolCallId ? { toolCallId } : {}),
      title,
      ...(hint ? { hint } : {}),
      ...(emptyText ? { emptyText } : {}),
      rows,
      multi: bool(p.multi) ?? false,
      preselectedIds: strArray(p.preselectedIds) ?? [],
      ...(initialSearch ? { initialSearch } : {}),
    };
  }
  if (kind === 'tool_permission') {
    const toolName = str(p.toolName) ?? 'Tool';
    const confirmationType = str(p.confirmationType);
    const summary = str(p.summary);
    const command = str(p.command);
    const filePath = str(p.filePath);
    const options = strArray(p.options);
    return {
      kind: 'tool_permission',
      requestId,
      ...(toolCallId ? { toolCallId } : {}),
      toolName,
      ...(confirmationType ? { confirmationType } : {}),
      ...(summary ? { summary } : {}),
      ...(command ? { command } : {}),
      ...(filePath ? { filePath } : {}),
      ...(options ? { options } : {}),
    };
  }
  return undefined;
}

/**
 * The live view in [msg] for [workerId] and [sessionId], or undefined when it is not one, is for another
 * worker or session, or is not newer than [previous] (each message replaces the last one wholesale).
 */
export function liveFrom(msg: unknown, workerId: string, sessionId: string | undefined, previous: LiveView | undefined, now = Date.now(), opts?: { forceRev?: boolean }): LiveView | undefined {
  const m = obj(msg);
  if (m?.t !== 'thread.live' || m.workerId !== workerId) return undefined;
  if (m.sessionId !== sessionId) return undefined;
  const live = obj(m.live);
  const rev = num(live?.rev);
  const at = num(live?.at);
  const status = str(live?.status);
  if (!live || rev === undefined || at === undefined || !status) return undefined;
  const runtime = runtimeOf(live.runtime);
  const runtimeChanged = Boolean(previous?.runtime && runtime && previous.runtime !== runtime);
  if (previous && !opts?.forceRev && !runtimeChanged && rev <= previous.rev) return undefined;
  const streamRaw = obj(live.stream);
  const streamText = str(streamRaw?.text);
  const streamKind = streamRaw?.kind === 'thinking' ? 'thinking' : streamRaw?.kind === 'text' ? 'text' : undefined;
  const streamMessageId = str(streamRaw?.messageId);
  // Older PTY offices sent scraped plaintext here. Render `text` stream when running in native daemon mode or carrying a canonical messageId.
  const stream: LiveStream | undefined =
    streamKind && streamText !== undefined && (streamKind === 'thinking' || runtime === 'daemon' || !!streamMessageId)
      ? { kind: streamKind, text: streamText, since: num(streamRaw?.since) ?? at, ...(streamMessageId ? { messageId: streamMessageId } : {}) }
      : undefined;
  const waiting = obj(live.waiting);
  const sideText = str(obj(live.side)?.text);
  const context = contextOf(live.context);
  const queue = queueOf(live.queue);
  const prompt = promptOf(live.prompt);
  const mcpSummary = mcpSummaryOf(live.mcpSummary);
  const setup = setupOf(live.setup);
  const backgroundProcesses = backgroundProcessesOf(live.backgroundProcesses);
  const tools = Array.isArray(live.tools)
    ? live.tools.flatMap((raw): LiveTool[] => {
        const t = obj(raw);
        const name = str(t?.name);
        const startedAt = num(t?.startedAt);
        if (!t || !name || startedAt === undefined) return [];
        const session = str(t.session);
        return [{ id: str(t.id), ...(session ? { session } : {}), name, startedAt, phase: t.phase === 'waiting_permission' ? 'waiting_permission' : 'running', output: str(t.output), more: num(t.more) }];
      })
    : [];
  return {
    rev,
    at,
    skew: now - at,
    ...(runtime ? { runtime } : {}),
    status,
    working: str(live.working) ?? 'idle',
    label: str(live.label),
    turnStartedAt: num(live.turnStartedAt),
    phaseSince: num(live.phaseSince),
    after: str(live.after),
    ...(stream ? { stream } : {}),
    tools,
    ...(waiting ? { waiting: { kind: str(waiting.kind) ?? 'other', toolId: str(waiting.toolId) } } : {}),
    settings: settingsOf(live.settings),
    ...(context ? { context } : {}),
    ...(queue ? { queue } : {}),
    ...(prompt ? { prompt } : {}),
    ...(mcpSummary ? { mcpSummary } : {}),
    ...(setup ? { setup } : {}),
    ...(backgroundProcesses ? { backgroundProcesses } : {}),
    ...(sideText !== undefined ? { side: { text: sideText } } : {}),
  };
}

/** Epoch ms an entry was written, once the office sends it. */
export const entryAt = (entry: ThreadEntry | undefined): number | undefined => num((entry as { at?: unknown } | undefined)?.at);

/** How long the model thought before a thinking entry landed, once the office sends it. */
export const entryTook = (entry: ThreadEntry | undefined): number | undefined => num((entry as { tookMs?: unknown } | undefined)?.tookMs);
