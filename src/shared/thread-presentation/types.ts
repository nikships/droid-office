import type { ThreadFileChange } from '../thread-diff.js';
import type { ThreadEntry } from '../worker-thread.js';

export type ActivityState = 'working' | 'complete' | 'incomplete' | 'failed' | 'cancelled';
export type ActionKind =
  | 'read'
  | 'list'
  | 'search'
  | 'command'
  | 'edit'
  | 'create'
  | 'web'
  | 'webSearch'
  | 'delegate'
  | 'office'
  | 'skill'
  | 'ask'
  | 'memory'
  | 'script'
  | 'plan'
  | 'taskStop'
  | 'loopCreate'
  | 'loopList'
  | 'loopPause'
  | 'loopResume'
  | 'loopCancel'
  | 'other';

export type ThreadCardKind = 'change' | 'command' | 'delegate' | 'office';

/** Factory's per-tool row icon (a Lucide name on each client). */
export type ThreadToolIcon =
  | 'read'
  | 'search'
  | 'glob'
  | 'list'
  | 'web'
  | 'link'
  | 'terminal'
  | 'edit'
  | 'create'
  | 'delete'
  | 'patch'
  | 'ask'
  | 'plan'
  | 'bot'
  | 'skill'
  | 'spec'
  | 'image'
  | 'memory'
  | 'office'
  | 'whiteboard'
  | 'visit'
  | 'mcp'
  | 'tool';

export interface ThreadMcpOfficeMeta {
  group: 'team' | 'whiteboard' | 'visit' | 'office';
  workerName?: string;
  workerId?: string;
  role?: string;
  model?: string;
  branch?: string;
  prUrl?: string;
  cardId?: string;
  cardTitle?: string;
  urgent?: boolean;
  summary?: string;
}

export interface ThreadMcpMeta {
  /** Raw server name from the tool call (`droid-office`, `droid-office-session`, `linear`, `firecrawl`, ...). */
  server: string;
  /** Human-facing server badge (`Droid Office`, `Linear`, `Firecrawl`, ...). */
  serverLabel: string;
  /** Raw tool name without server prefix. */
  tool: string;
  /** Human-cased tool label (`Team Hire`, `Whiteboard Card`, `Create Issue`, ...). */
  toolLabel: string;
  /** Structured metadata for Droid Office MCP tools. */
  office?: ThreadMcpOfficeMeta;
  /** First meaningful inline argument (query, url, title, worker, path, id). */
  primaryArg?: string;
}

export interface ThreadCommandMeta {
  command: string;
  summary?: string;
}

export interface ThreadDelegationMeta {
  agent: string;
  role?: string;
  summary: string;
  workerId?: string;
  workerName?: string;
  branch?: string;
}

/** A tool call as the engine reads it. The wire carries a ThreadModelAction instead. */
export interface ThreadAction {
  type: 'action';
  entry: ThreadEntry;
  title: string;
  detail?: string;
  category: ActionKind;
  state: ActivityState;
  paths: string[];
  /** A wrapper's diagnostics remain available, but its child's failure is counted only once. */
  causedBy?: string;
}
export interface PlanStep {
  done: boolean;
  active: boolean;
  text: string;
}

export interface ActivePlan {
  steps: PlanStep[];
  done: number;
  total: number;
  current?: string;
  allDone: boolean;
  stale: boolean;
}

/**
 * The Thread presentation model, built by the office and rendered by the web and Android clients.
 * Raise THREAD_MODEL_VERSION when a change would make an older client read the model wrongly (a
 * renamed or retyped field, a new row or block kind); added optional fields don't need it.
 */
export const THREAD_MODEL_VERSION = 1;
export interface ThreadPresentation {
  version: typeof THREAD_MODEL_VERSION;
  rows: ThreadRow[];
}
/** Where an action's arguments are in its entry's input: a key of the JSON object, '.' for a JSON string, or the whole input. */
export interface ThreadArgumentsRef {
  label: string;
  field?: string;
}
export interface ThreadModelAction {
  /** The tool entry's id: its arguments and result are that entry's input and output. */
  id: string;
  title: string;
  detail?: string;
  category: ActionKind;
  state: ActivityState;
  /** The state in words beside the title, empty when it simply finished. */
  status: string;
  causedBy?: string;
  arguments?: ThreadArgumentsRef;
  /** The heading over the output. */
  result: 'Result' | 'Error' | 'Cancelled';
  open: boolean;
  card?: ThreadCardKind;
  changes?: ThreadFileChange[];
  command?: ThreadCommandMeta;
  delegation?: ThreadDelegationMeta;
  mcp?: ThreadMcpMeta;
  /** The row's icon. */
  icon?: ThreadToolIcon;
  /** The row's action words in the tool-label color ("Read", "Grepped for", "Edit 12 lines"); empty for Execute. */
  verb?: string;
  /** The row's detail after the verb: a short path, pattern, URL, file name or the command's summary. */
  subject?: string;
  /** What a failed row says at its end ("Command failed", "Error editing file"). */
  failedLabel?: string;
}
/**
 * A stretch of work as part of its turn (`turn` on an Activity row). Each contiguous stretch folds in
 * place; only a turn's first stretch carries its time and outcome.
 */
export interface ThreadTurnFold {
  /** The entry the turn started at (its prompt), or `partial:` + the first entry held when the prompt is out of the window. */
  id: string;
  first: boolean;
  /** The worker is still in this turn. */
  current: boolean;
  outcome?: 'completed' | 'cancelled' | 'failed';
  /** Wall time from the prompt to the turn's last record, waits included; only when the outcome names that prompt and both ends carry a time. */
  durationMs?: number;
  /** The settled summary line: "Worked for 23s", "Stopped after 4s", "Turn failed", or "Work details". */
  label: string;
  /** Actions that stay reachable while the fold is shut: failures, handoffs, PRs and deliverables. */
  pinned: string[];
}
/** A file the turn changed, for "Files edited (N)" beside its answer. */
export interface ThreadTurnEdit {
  path: string;
  /** Its base name, with parent folders only as far as needed to tell it from the turn's other files. */
  name: string;
  /** The successful changes to it, in order, and the Activity rows holding them. */
  changes: { actionId: string; rowId: string }[];
}
/**
 * How an Activity's blocks read as Factory rows, in order. Exploration tools and the thoughts between
 * them fold into one summary row; every other call is its own row, except repeating commands and long
 * runs of subagents, which fold too. A live summary at the tail starts open and closes once it stops.
 */
export type ThreadSegment =
  | { kind: 'explore'; id: string; blockIds: string[]; actionIds: string[]; action: string; details: string; providers?: string[]; live: boolean; open: boolean }
  | { kind: 'thought'; blockId: string }
  | { kind: 'tool'; blockId: string; actionId: string }
  | { kind: 'repeat'; id: string; actionIds: string[]; summaries: string[]; times: number; live: boolean; open: boolean }
  | { kind: 'tasks'; id: string; actionIds: string[]; label: string; settled: number; failed: number; live: boolean; open: boolean }
  | { kind: 'step'; id: string; actionIds: string[]; label: string; count: number; failed: number; live: boolean; open: boolean };
export interface ThreadFailure {
  id: string;
  title: string;
  /** Diagnostic metadata retained for wire compatibility, not a collapsed-row callout. */
  preview: string;
}
/**
 * Three or more tool cards in one Activity fold under one disclosure: the blocks from its first card
 * to its last. It starts open in the latest turn, so its open diffs show, and closed before it.
 */
export interface ThreadToolGroup {
  /** 'group:' + its first block's id. */
  id: string;
  /** The blocks it folds, in order: always consecutive in the Activity's `blocks`. */
  blockIds: string[];
  label: string;
  state: ActivityState;
  live: boolean;
  open: boolean;
  /** Files its finished change cards changed, counted once, and their lines. */
  files: number;
  additions: number;
  deletions: number;
}
export type ThreadBlock =
  | { kind: 'thought'; id: string; preview: string; live: boolean; open: boolean }
  | { kind: 'tools'; id: string; label: string; state: ActivityState; live: boolean; open: boolean; card?: ThreadCardKind; actions: ThreadModelAction[] };
/** `from` and `to` are the seqs of the first and last entry a row stands for, hidden ones included. */
export type ThreadRow =
  | {
      kind: 'message';
      id: string;
      from: number;
      to: number;
      role: 'user' | 'assistant';
      startsTurn: boolean;
      /** On a settled turn's answer: the distinct files the turn changed successfully. */
      edits?: ThreadTurnEdit[];
    }
  | { kind: 'notice'; id: string; from: number; to: number; role: ThreadEntry['role']; text: string; tone: 'quiet' | 'danger' | 'attachment' }
  | {
      kind: 'activity';
      id: string;
      from: number;
      to: number;
      sourceIds: string[];
      label: string;
      state: ActivityState;
      live: boolean;
      open: boolean;
      /** Cancellation and missing-result counts, never tool-failure counts. */
      status?: string;
      /** While live: what the newest foreground call is doing ("Reading thread-status.ts", "Running the unit tests"). */
      running?: string;
      /** While live: how many other foreground calls are running beside it. */
      runningMore?: number;
      turn?: ThreadTurnFold;
      /** On a settled turn's last stretch when the turn has no answer after it: the files it changed. */
      edits?: ThreadTurnEdit[];
      failed: ThreadFailure[];
      blocks: ThreadBlock[];
      /** No longer produced: segments say how blocks group. Kept for older offices' snapshots. */
      groups?: ThreadToolGroup[];
      segments?: ThreadSegment[];
      /** Clustered Script steps in order, present only when the Activity contains top-level Script statements. */
      stepSegments?: ThreadSegment[];
    };
