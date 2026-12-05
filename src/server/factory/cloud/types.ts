import type { FactoryComputer, FactoryComputersState } from '../../../shared/factory-computers.js';
import type { FactoryEnvironmentsState } from '../../../shared/factory-environments.js';
import type { PromptId, PromptVars } from '../../../shared/prompts.js';
import type { CloudWorkers } from '../../cloud-workers.js';
import type { CloudStreamOptions } from '../cloud-stream.js';
import type { NewSessionOptions } from '../new-session.js';

/** One floor's cloud workers, as the feature reaches them. */
export interface CloudFloor {
  id: string;
  name: string;
  cloud: CloudWorkers;
  /** Takes pictures that were pasted into a prompt off the floor's staging area. */
  unstage(ids: readonly string[]): void;
  /** The floor's repository (`owner/name`), to start a session from an Environment in its clone. */
  repo?: string;
  /** The floor branch new work starts from: the owner's selected one, else the repository default. */
  branch?(): string | undefined;
}

export interface CloudOptions {
  /** Server-only credential for passive remote daemon streaming. REST remains the write path. */
  key?: () => string | undefined;
  streamClient?: CloudStreamOptions['client'];
  /** A display name already held in the server's model catalogue; never starts a lookup. */
  modelName?(id: string): string | undefined;
  floors(): Iterable<CloudFloor>;
  /** The office's `--agent-args`, for the autonomy its workers run at (see officeAutonomy). */
  agentArgs: readonly string[];
  /** The computers slice, to check a computer is there and can take a session. */
  computers(): FactoryComputersState | undefined;
  /** The Environments slice, for a hire on one. */
  environments?(): FactoryEnvironmentsState | undefined;
  /** A computer the office started for a worker, or deleted as it went home: the computers slice hears now. */
  computerMade?(c: FactoryComputer): void;
  computerDeleted?(id: string): void;
  /** A toast for everyone on one floor. */
  toast(floorId: string, text: string, level?: 'info' | 'warn' | 'error'): void;
  now?: () => number;
  /** How a write to a just-made session tries again after a 404 (new-session.ts); for tests. */
  retry?: Omit<NewSessionOptions, 'now'>;
  /** A worker's session was deleted as it went home: the Sessions feature drops it (SessionsFeature.forget). */
  sessionDeleted?(sessionId: string): void;
  /** How often and how long a hire waits for a computer started from an Environment; for tests. */
  instanceWait?: { everyMs: number; maxMs: number };
  /** One of the office's prompts as rewritten in Settings (server/prompts.ts); the default without it. */
  prompt?(id: PromptId, vars: PromptVars): string;
  /** Wakes watched Thread subscribers on live stream deltas and REST message/status updates. */
  onThreadChange?(workerId: string): void;
}

export type Session = { status?: unknown; messageCount?: unknown; updatedAt?: unknown; title?: unknown; sessionSettings?: { model?: unknown; reasoningEffort?: unknown } };

export interface CloudMessageContext {
  /** Who sent it (the page's player name). */
  who: string;
  /** The sender's connection. */
  client: string;
  /** Just to the sender. */
  warn(text: string): void;
  done?(error?: string, workerId?: string): void;
  /** Hand an issue to it (a card dropped on its desk): assigned on the forge. */
  takeIssue?(issue: number): void;
}
