import { AsyncLocalStorage } from 'node:async_hooks';
import { randomBytes } from 'node:crypto';
import type { WorkerAsk, WorkerInfo, WorkerStatus } from '../../shared/protocol.js';
import { stripKittyPlaceholders } from '../../shared/kitty.js';
import type { TerminalCheckpoint } from '../../shared/terminal-snapshot.js';
import type { ActiveToolCall, SentPendingMessage } from '../worker-queue.js';
import type { WorktreeOwnership } from '../worktrees.js';
import type { WorkerToolSpan } from '../worker-status.js';
import type { Pty } from '../ptys.js';
import type { ServerTerminal } from '../screen.js';
import type { DroidScreen } from '../droid-screen.js';
import type { TodoItem } from '../../shared/todos.js';
import type { DaemonSessionRuntime } from './daemon-session.js';
import type { WorktreeSetupRunner } from './worktree-setup-runner.js';

export interface Worker {
  info: WorkerInfo;
  pty?: Pty;
  term?: ServerTerminal;
  /** Native local `droid daemon` session when `info.runtime === 'daemon'`. */
  daemonSession?: DaemonSessionRuntime;
  /** Managed worktree setup child process for daemon-first workers. */
  setupRunner?: WorktreeSetupRunner;
  /** True while a live `daemon <-> pty` handoff is in flight. */
  handoffLock?: boolean;
  /** Monotonic counter bumped on halt/forget/kill/shutdown to fence async handoff continuations. */
  lifecycleGen?: number;
  /** Durable ownership fence set when a hosted PTY's host socket drops or spawn ack times out without confirmed process exit. */
  ptyExitUnconfirmed?: boolean;
  /** Serialization tail for session-mutating daemon ops (rewind, compact, session switch). */
  sessionOpTail?: Promise<void>;
  /** True while a serialized session mutation (rewind, compact, session switch) holds the gate. */
  sessionOpActive?: boolean;
  /** The screen so far, for a browser opening the terminal (see screen.ts). */
  snapshot?: () => TerminalCheckpoint;
  screenDirty: boolean;
  lastLines: string[];
  leftNeedsInputAt: number;
  keyframeAt: number;
  needsKeyframe: boolean;
  termSeq: number;
  screenParse?: { term: ServerTerminal; seq: number; state: DroidScreen | undefined };
  hookToken: string;
  /** Droid never reported SessionStart: it's stuck on a login or hooks screen. */
  bootBlocked?: boolean;
  /** The first message for this run of its droid, typed in once droid can take it (see launch), and when the run started. */
  launchPrompt?: {
    text: string;
    at: number;
    imageBlocks?: {
      type: 'image';
      source: { type: 'base64'; data: string; mediaType: 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp' };
    }[];
  };
  /**
   * Sessions of the subagents its droid started with the Task tool. Their hooks come with this
   * worker's token but their own session id, and their SessionStart and Stop are theirs, not its.
   */
  subSessions: Set<string>;
  /** The latest tool each session started (PreToolUse), and its input, to know which call a permission prompt is about. */
  lastTool: Map<string, { tool: string; input: unknown }>;
  /** Full bounded TodoWrite plan steps alongside WorkerInfo.todos. */
  todoSteps?: TodoItem[];
  /** Currently executing PreToolUse span, and the latest completed tool span. */
  currentTool?: WorkerToolSpan;
  completedTool?: WorkerToolSpan;
  /** Currently running tool calls per session (set on PreToolUse, cleared on PostToolUse/Stop). */
  activeTool: Map<string, ActiveToolCall>;
  /** Who raised its needs_input from a hook: the session asking, and the tool it asks about. */
  asking?: { session: string; tool?: string };
  /** When its last hook came in, and its terminal last printed something (see reconcile). */
  hookAt: number;
  outputAt: number;
  /** When its own session's Stop came, with no hook since: a finish waiting out STOP_GRACE_MS. */
  stopAt?: number;
  /** The version of the hook command its droid runs (see HOOK_VERSION), as its last hook said. */
  hookVersion: number;
  /** Its session's conversation file, as its hooks name it (transcript_path). */
  transcript?: string;
  /** Office notices for its next UserPromptSubmit, PostToolUse or Stop (see notice). */
  outbox: string[];
  /** When the owner (or a visit) last pressed Escape or Ctrl+C in its terminal: a Stop right after is a cancel, never blocked. */
  cancelAt?: number;
  /** Notices left in its outbox when it came to rest wait for the owner to stop typing (see flushOutbox). */
  outboxTimer?: NodeJS.Timeout;
  /** Messages queued with Ctrl+Enter during this turn: each runs after the turn's Stop, as a turn with no UserPromptSubmit. */
  queued: number;
  /** Full texts of messages queued with Ctrl+Enter through the office during this turn. */
  sentQueue: SentPendingMessage[];
  sentQueueSeq: number;
  /** Bracketed-paste prompts whose 120ms submit keystroke has not fired yet. */
  inFlight: Set<{ timer: NodeJS.Timeout; text: string; submit: string; queued: boolean }>;
  /** What its screen has shown since when (see droid-screen.ts). */
  screenSeen?: { state: DroidScreen; since: number };
  /** Test runs and builds that have failed in a row (see FAILS_TO_DESPAIR). */
  failStreak: number;
  /** Bumped by /clear: a new conversation, so a new task. */
  taskEpoch: number;
  /** Its terminal in the host as of the last save, and how it was doing, to pick back up after a restart. */
  saved?: { ptyId: string; status: WorkerStatus; acked: boolean; waitingSince?: number; ask?: WorkerAsk; launchPrompt?: { text: string; at: number }; outbox?: string[] };
  /** Its process went away mid-turn with the office or the terminal host: its next start carries on (CARRY_ON_PROMPT). */
  interrupted?: boolean;
  /** Output since its scrollback was last saved to disk. */
  unsaved?: boolean;
  /** Its lost worktree is being put back (see rebuild): the folder coming back mustn't wake it before that's done. */
  rebuilding?: boolean;
  /** Branches present at hire time, per repository; never included in gun dismissal. */
  worktreeOwnership?: Record<string, WorktreeOwnership>;
  /** The plan its first terminal runs before the agent, to make its new worktree ready (see worktree-setup.ts). */
  setupPlan?: string;
  /** Its terminal is running that plan; when it finished, so the agent gets its own time to start after it. */
  settingUp?: boolean;
  /** True when the daemon-first worktree setup failed and is waiting for Retry Setup (never auto-bypassed by wakeAll). */
  setupFailed?: boolean;
  setupDoneAt?: number;
  /** An SSH worker is staging its remote launch files but has no PTY yet. */
  sshPreparing?: boolean;
  /** A local Droid worker is provisioning its 0-turn session on the scratch daemon before TUI resume. */
  provisioning?: boolean;
  /** Monotonic counter fencing stale async daemon provisioning completions after halt/forget/kill/restart. */
  provisionAttempt?: number;
  /** Until SessionStart gives the twin its own id, restarts must fork, never resume the source. */
  pendingFork?: { sessionId: string; prompt?: string };
  /** The rewind the office is driving in this terminal (worker.rewind). */
  rewind?: { entryId: string; since: number };
  /** A completed rewind whose asynchronous SessionStart hook has not arrived yet. */
  rewindFork?: { from: string; until: number };
  /** Monotonic counter fenced across DaemonSessionRuntime and ThreadLiveTracker so `thread.live.rev` never regresses on runtime handoff. */
  liveRev: number;
  /** Latest grid size sent to a hosted PTY while waiting for its ordered `resized` ack. */
  requestedSize?: { cols: number; rows: number };
}

export const PTY_EXIT_UNCONFIRMED_ERROR = 'Previous terminal host disconnected; waiting for confirmed exit or reconnection before switching runtimes.';

const activeSessionGates = new AsyncLocalStorage<Set<Worker>>();

/**
 * Serializes session-mutating operations (rewind validation+execution, compaction, session switching)
 * per worker. Re-entrant within the same async call chain via AsyncLocalStorage so nested helpers
 * (e.g. rewind -> switchToSession) run under the outer lock without deadlocking.
 */
export async function withWorkerSessionGate<T>(w: Worker, fn: () => Promise<T>): Promise<T> {
  const held = activeSessionGates.getStore();
  if (held?.has(w)) return fn();
  const prev = w.sessionOpTail ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tail = prev.then(() => current);
  w.sessionOpTail = tail;
  await prev;
  w.sessionOpActive = true;
  const nextHeld = new Set(held);
  nextHeld.add(w);
  try {
    return await activeSessionGates.run(nextHeld, fn);
  } finally {
    w.sessionOpActive = false;
    release();
    if (w.sessionOpTail === tail) w.sessionOpTail = undefined;
  }
}

/** Cut off if it stopped now. A turn that already sent its Stop has finished, even before its screen confirms it. */
export function midTurn({ info, bootBlocked, stopAt }: Pick<Worker, 'info' | 'bootBlocked' | 'stopAt'>): boolean {
  return info.kind === 'agent' && stopAt === undefined && (info.status === 'working' || (info.status === 'needs_input' && !bootBlocked));
}

/** The rows a terminal shows now, its scrollback left out. */
export function screenRows(term: ServerTerminal): string[] {
  const core = term.core;
  const cols = core.getCols();
  const rows: string[] = [];
  for (let y = 0; y < core.getRows(); y++) {
    let text = '';
    for (let x = 0; x < cols; x++) {
      const cell = core.getCell(y, x);
      if (cell.width === 0 || cell.spacerHead) continue;
      text += cell.chars ?? (cell.char ? String.fromCodePoint(cell.char) : ' ');
    }
    rows.push(stripKittyPlaceholders(text).trimEnd());
  }
  return rows;
}

export function newWorker(info: WorkerInfo, hookToken = randomBytes(16).toString('hex')): Worker {
  return {
    info,
    liveRev: 0,
    screenDirty: true,
    lastLines: [],
    leftNeedsInputAt: 0,
    keyframeAt: 0,
    needsKeyframe: false,
    termSeq: 0,
    hookToken,
    failStreak: 0,
    taskEpoch: 0,
    subSessions: new Set(),
    lastTool: new Map(),
    activeTool: new Map(),
    hookAt: 0,
    outputAt: 0,
    hookVersion: 0,
    outbox: [],
    queued: 0,
    sentQueue: [],
    sentQueueSeq: 0,
    inFlight: new Set(),
  };
}
