import type { WorkerInfo } from '../shared/protocol';
import { NEW_SESSION_GRACE_MS } from '../shared/factory-sessions';
import { isAsleep, isBusy } from '../shared/status';
const localThread = (worker: WorkerInfo): boolean => worker.kind === 'agent' && !worker.cloud && !worker.lost;
export const threadStarting = (worker: WorkerInfo): boolean => localThread(worker) && worker.status === 'starting';
export const threadSnapshotError = (worker: WorkerInfo, error?: string, firstReadGrace = false): string =>
  localThread(worker) && !isAsleep(worker.status) && (threadStarting(worker) || firstReadGrace) && error === 'The local conversation file is not available yet.' ? '' : (error ?? '');
/** The prompt a new worker was hired with, to show until its transcript begins. */
export const openingPrompt = (worker: WorkerInfo, now: number): string | undefined =>
  worker.kind === 'agent' && !worker.lost && !worker.cloud?.error && !worker.forkedFrom && !isAsleep(worker.status) && now - worker.createdAt < NEW_SESSION_GRACE_MS ? worker.prompt?.trim() || undefined : undefined;
export const cloudStarting = (worker: WorkerInfo, now: number): boolean =>
  !worker.cloud || worker.cloud.error || isAsleep(worker.status) ? false : isBusy(worker.status) || (!!worker.prompt && now - worker.createdAt < NEW_SESSION_GRACE_MS);
