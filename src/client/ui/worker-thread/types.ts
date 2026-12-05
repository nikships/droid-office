import type { ClientMsg, WorkerInfo } from '../../../shared/protocol';
import type { ThreadRow } from '../../../shared/thread-presentation';
import type { ThreadQueue } from '../../../shared/thread-queue';
import type { ThreadEntry } from '../../../shared/worker-thread';
import type { ThreadHistory } from '../../thread-history';
import type { LiveTool, LiveView } from '../thread-live-view';
import type { WorkspacePathRef } from '../thread-markdown';
import type { SHARED_THREAD_LEVELS, ThreadViewPrefs } from '../thread-view-prefs';

export interface WorkerThread {
  element: HTMLElement;
  entries(): readonly ThreadEntry[];
  update(worker: WorkerInfo, connected: boolean): void;
  activate(active: boolean): void;
  /** Takes pictures dropped on `zone` too, marking `mark` while they're over it. */
  dropZone(zone: HTMLElement, mark?: HTMLElement): void;
  dispose(): void;
}

export interface ThreadOptions {
  worker: WorkerInfo;
  question: HTMLElement;
  queueKey: string;
  draft: string;
  onDraft(text: string): void;
  send(msg: ClientMsg): Promise<string | undefined>;
  /** Opens the worker's terminal. A cloud worker has none. */
  raw?(): void;
  /** The window around the thread already shows a cloud worker's `cloud.error`. */
  cloudErrorShown?: boolean;
  /** The worker's terminal as text, one string per row, or undefined before it has drawn one. */
  screen?(): readonly string[] | undefined;
  onEntries?(): void;
  /** Current floor only; return no workers once the mounted floor is no longer current. */
  team?(): readonly WorkerInfo[];
  /** Open this child's Thread view, without starting or resuming a worker. */
  openWorker?(id: string): void;
  /** Puts a file from a worker's workspace on the floor's Whiteboard. */
  sendToWhiteboard?(workerId: string, path: string): void;
  /** The floor the worker is on: its pictures and workspace files are fetched from there. */
  floor?: string;
  /** Shown in place of an empty conversation while it returns a node. With no session yet, nothing is read. */
  intro?(): HTMLElement | undefined;
  /** Why the worker can't take a message now, shown in place of the composer with `blockedAction` beside it. */
  blocked?(): string | undefined;
  blockedAction?: HTMLElement;
  /** Stop asks the office to stop the turn (`worker.interrupt`) instead of typing Esc into the terminal. */
  interrupt?: boolean;
  /** A prompt starts the worker from rest: the composer stays open while it's asleep, with no Resume. */
  promptWakes?: boolean;
  /** Watch only: no composer, queue, model settings, Stop, Resume, rewind or picture drops; the conversation still updates live. */
  readOnly?: boolean;
  /** The page shows no terminal (a share link): no Raw TTY to fall back on, and slash commands that open one of Droid's dialogs are refused. */
  noTerminal?: boolean;
  /** Share links use a browser-local preset instead of the owner's Thread settings. */
  sharedView?: boolean;
}

export interface ThreadRenderOptions {
  author?: WorkerInfo;
  expanded?: Set<string>;
  toggles?: Map<string, boolean>;
  diffs?: Set<string>;
  isLastRow?: boolean;
  turnEnd?: boolean;
}

export interface PendingRead {
  request: string;
  before?: number;
  at: number;
}

export interface ThreadContext {
  opts: ThreadOptions;
  cloud: boolean;
  readOnly: boolean;
  orFallback: string;
  history: ThreadHistory;
  liveTools: Map<string, LiveTool>;
  worker: () => WorkerInfo;
  connected: () => boolean;
  active: () => boolean;
  disposed: () => boolean;
  received: () => boolean;
  error: () => string;
  setError: (next: string) => void;
  told: () => string;
  setTold: (next: string) => void;
  pending: () => PendingRead | undefined;
  liveView: () => LiveView | undefined;
  sharedLevel: () => (typeof SHARED_THREAD_LEVELS)[number] | undefined;
  viewPrefs: () => ThreadViewPrefs;
  viewRowKey: () => string;
  resolveFloorDir: () => string | undefined;
  canOpenFiles: (author: WorkerInfo) => boolean;
  onOpenPathFor: (author: WorkerInfo) => ((ref: WorkspacePathRef) => void) | undefined;
  introNow: () => HTMLElement | undefined;
}

export const RECONCILE_INTERVAL_MS = 15_000;
export const STARTUP_RETRY_MS = 1_500;
export const EARLIER_SCROLL_PX = 120;

/**
 * A digest of the fields a row renders from, cached per entry. The office re-sends a page's entries as
 * new objects every poll, and an entry a session rewrote in place keeps its id, so the paint key needs
 * the contents; digesting each new entry once keeps a long run's outputs off every paint.
 */
const digests = new WeakMap<ThreadEntry, string>();

export function entryDigest(entry: ThreadEntry | undefined): string {
  if (!entry) return '';
  let digest = digests.get(entry);
  if (digest === undefined) {
    let hash = 2166136261;
    for (const field of [entry.text, entry.input, entry.output, entry.images?.map((image) => image.id).join()]) {
      if (field === undefined) continue;
      for (let at = 0; at < field.length; at++) hash = Math.imul(hash ^ field.charCodeAt(at), 16777619);
    }
    digest = `${hash}:${entry.error ? 1 : 0}`;
    digests.set(entry, digest);
  }
  return digest;
}

/** What a row renders from, for its paint key. */
export const rowContent = (row: ThreadRow, loaded: ReadonlyMap<string, ThreadEntry>) =>
  (row.kind === 'activity' ? row.blocks.flatMap((block) => (block.kind === 'thought' ? [block.id] : block.actions.map((item) => item.id))) : [row.id]).map((id) => entryDigest(loaded.get(id)));

export const hasDelegateCard = (row: ThreadRow) => row.kind === 'activity' && row.blocks.some((b) => b.kind === 'tools' && b.card === 'delegate');

export const localQueues = new Map<string, ThreadQueue>();
