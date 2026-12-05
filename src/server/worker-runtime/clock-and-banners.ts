import type { WorkerInfo, WorkerStatus } from '../../shared/protocol.js';
import { workspaceOf } from '../worktrees.js';

export const LAUNCH_PROMPT_FALLBACK_MS = 15_000;
/** How long a new terminal waits for SessionStart (after its worktree setup, if any) before it looks stuck on a login. */
export const BOOT_BLOCKED_MS = 12_000;
/** A worker's activity while its terminal looks stuck before SessionStart, with no menu on its screen to answer. */
export const BOOT_BLOCKED = 'Waiting on Droid setup or hooks — open the terminal';

export const RESTORED_NOTE = '\x1b[2m──── the office restarted · earlier output above ────\x1b[0m\r\n';

export function offlineBanner(info: WorkerInfo): string {
  const hint = info.kind === 'shell' ? ' Press R to restart it.' : info.sessionId ? ' Press R to resume the session.' : '';
  return `\x1b[2m${info.name} is not running.${hint}\x1b[0m\r\n`;
}

export function clamp(v: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, v));
}

/** How long a worker has spent working (ms), the stretch it's in now included. */
export function workedMs(info: WorkerInfo, now = Date.now()): number | undefined {
  const ms = (info.workedMs ?? 0) + (info.workingSince === undefined ? 0 : Math.max(0, now - info.workingSince));
  return ms > 0 ? ms : undefined;
}

/** What starting a worker whose worktree was deleted (see WorkerInfo.lost) says instead. */
export function lostMessage(info: WorkerInfo): string {
  return `${info.name}'s worktree ${workspaceOf(info)} was deleted outside droid-office — rebuild it or send ${info.name} home from its desk`;
}

/** Keeps count of how long a worker has worked (WorkerInfo.workedMs) as it goes from its status into `next`. */
export function clockWork(info: WorkerInfo, next: WorkerStatus, now = Date.now()) {
  if (next === 'working') {
    info.workingSince ??= now;
    return;
  }
  if (info.workingSince === undefined) return;
  info.workedMs = workedMs(info, now);
  info.workingSince = undefined;
}
