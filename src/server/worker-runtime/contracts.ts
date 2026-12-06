import type { DaemonMcpServerInfo, DaemonMcpSummary } from '../../shared/daemon.js';
import type { WorkerInfo } from '../../shared/protocol.js';
import type { GuestNamed } from '../../shared/guest-policy.js';
import type { ToolRefresh } from '../hook-refresh.js';
import type { ScreenFrame } from '../screen-frame.js';
import type { DaemonMcpAuthPushEvent } from './daemon-session.js';

/** Widescreen default PTY dimensions matching the 3D laptop's 106:63 display at 0.6:1.25 cell aspect. */
export const DEFAULT_COLS = 136;
export const DEFAULT_ROWS = 39;

/** Workers' names, and their colors. */
export const NAMES = [
  'Pixel',
  'Byte',
  'Nibble',
  'Sprocket',
  'Widget',
  'Gizmo',
  'Bolt',
  'Cosmo',
  'Dot',
  'Echo',
  'Fizz',
  'Glitch',
  'Hopper',
  'Jinx',
  'Kilo',
  'Lumen',
  'Mochi',
  'Noodle',
  'Orbit',
  'Pip',
  'Quark',
  'Rivet',
  'Sparky',
  'Tofu',
  'Uno',
  'Volt',
  'Waffle',
  'Zippy',
];
export const COLORS = ['#ff8a5b', '#5bc0eb', '#9bc53d', '#fde74c', '#c3423f', '#b388eb', '#f7aef8', '#72ddf7', '#ffb400', '#00a6a6'];

/** The most other repositories one worker can take on (see WorkerInfo.repos). */
export const MAX_REPOS = 8;

/**
 * What a worker whose terminal didn't make it through a restart (the machine rebooted, the terminal
 * host was replaced or died) is resumed with when it was in the middle of something, so it carries on
 * by itself instead of waiting at every desk for someone to type "continue".
 */
export const CARRY_ON_PROMPT = 'Droid Office notice: restart recovery\nYour turn was interrupted by an office restart. Continue your existing task. If waiting on an answer or permission, ask again.';

export interface HookEnv {
  url: string;
  token: string;
}

/** Another floor's repository for a worker to work in too (see WorkerInfo.repos). */
export interface RepoSource {
  floor: string;
  /** The floor's name, for messages. */
  name: string;
  /** owner/name on the forge, when known. */
  repo?: string;
  /** Its checkout. */
  dir: string;
}

/** A pull request 'worker.pr' opened, or found already open, for a worker's branch. */
export interface OpenedPr {
  /** For a worker across repositories: which of its repositories (the folder in its workspace). */
  repo?: string;
  number: number;
  url: string;
  /** The branch already had it. */
  existed: boolean;
  /** The worktree still has uncommitted changes, which aren't in it. */
  dirty: boolean;
}

export interface WorkerEvents {
  update(info: WorkerInfo): void;
  /** `repos` and `kind`: the other repositories it worked in and what it was, which it no longer says once it has left. */
  remove(workerId: string, shot?: boolean, repos?: WorkerInfo['repos'], kind?: WorkerInfo['kind']): void;
  data(workerId: string, data: string, connectionIds: string[]): void;
  /** Ordered with `data` right after the office mirror resizes, before any post-resize PTY output. */
  resize?(workerId: string, cols: number, rows: number, targets: string[]): void;
  screen(workerId: string, frame: ScreenFrame): unknown;
  /** `workerId` names the worker it is about, when one is (a shot worker's dismissal), and `about` workers its text names that may have left. */
  toast(text: string, level: 'info' | 'warn' | 'error', workerId?: string, about?: readonly GuestNamed[]): void;
  /** The office moved the project's checkout onto `branch` (see Worktrees.freshen). */
  checkout?(branch: string): void;
  /** A worker's tool call finished that may have changed what the office shows (see hook-refresh.ts). */
  tool?(workerId: string, refresh: ToolRefresh): void;
  /** A daemon worker's live Thread state changed. */
  threadLive?(workerId: string): void;
  /** A daemon worker's MCP server list/summary updated live. */
  daemonMcpList?(workerId: string, servers: DaemonMcpServerInfo[], summary: DaemonMcpSummary): void;
  /** A daemon worker emitted an MCP OAuth event (`mcp_auth_required` / `mcp_auth_completed`). */
  daemonMcpAuth?(workerId: string, event: DaemonMcpAuthPushEvent): void;
}

export interface WorkerHolds {
  desk(deskId: string): boolean;
  names(): Iterable<string>;
  liveDeskElsewhere?(deskId: string): { worker: WorkerInfo; floorName: string } | undefined;
  liveNamesElsewhere?(): Iterable<string>;
  allNamesElsewhere?(): Iterable<string>;
}
