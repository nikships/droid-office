import { existsSync, watch as fsWatch, type FSWatcher } from 'node:fs';
import path from 'node:path';
import { Engine } from './rust-engine.js';
import type { ServerMsg } from '../shared/protocol.js';
import type { ThreadPage, ThreadSession, WorkerThreadReader } from './worker-thread.js';
export type ThreadPushMsg = Extract<ServerMsg, { t: 'thread.snapshot' }>;
export type ThreadDeltaMsg = Extract<ServerMsg, { t: 'thread.delta' }>;
export type ThreadLivePushMsg = Extract<ServerMsg, { t: 'thread.live' }>;
export type ThreadWatchMsg = ThreadPushMsg | ThreadDeltaMsg | ThreadLivePushMsg;
const watchKey = (workerId: string, child?: string) => (child ? `${workerId}\0${child}` : workerId);
export type WatchedThreadTarget = { kind: 'local' | 'cloud'; floorId: string | null; busy: boolean; local?: ThreadSession; cloudSessionId?: string };
export type ThreadWatchOptions = {
  workerThreads: Pick<WorkerThreadReader, 'read' | 'sessionPaths' | 'sessionPathsSync' | 'childSession'>;
  resolveWorker(workerId: string): WatchedThreadTarget | undefined;
  readCloud?(workerId: string): Promise<ThreadPage> | undefined;
  unwatch?(workerId: string): void;
  send(clientId: string, msg: ThreadWatchMsg): void;
  live?(workerId: string, entries: ThreadPushMsg['entries'], session?: ThreadSession): Promise<ThreadLivePushMsg['live'] | undefined>;
  localCoalesceMs?: number;
  cloudCoalesceMs?: number;
  maxWatchesPerClient?: number;
};
type WorkerWatch = {
  workerId: string;
  child?: string;
  kind?: 'local' | 'cloud';
  sessionKey?: string;
  targetFileName?: string;
  filePath?: string;
  fileWatcher?: FSWatcher;
  dirPath?: string;
  dirWatcher?: FSWatcher;
  timer?: NodeJS.Timeout;
  missingTimer?: NodeJS.Timeout;
  missingDelay?: number;
  reading: boolean;
  again: boolean;
  closed: boolean;
};
const revisions = new Engine('watch');
const MISSING_POLL_MIN_MS = 250;
const MISSING_POLL_MAX_MS = 5000;
function sessionKeyOf(target: WatchedThreadTarget): string {
  if (target.kind === 'cloud') return `cloud:${target.cloudSessionId ?? ''}`;
  const s = target.local;
  return !s ? 'local:none' : `local:${s.sessionId}\0${s.cwd}\0${s.since ?? 0}\0${s.transcript ?? ''}`;
}
export function threadPageDigest(page: ThreadPage, busy: boolean): string {
  return (busy ? '1:' : '0:') + revisions.call<string>('rev', page);
}
type Delivery = { clients: string[]; message: ThreadPushMsg | ThreadDeltaMsg };
export class ThreadWatchHub {
  private byWorker = new Map<string, WorkerWatch>();
  private readonly service: Engine;
  private readonly localCoalesceMs: number;
  private readonly cloudCoalesceMs: number;
  private stopped = false;
  constructor(private readonly opts: ThreadWatchOptions) {
    void ((this.localCoalesceMs = opts.localCoalesceMs ?? 60), (this.cloudCoalesceMs = opts.cloudCoalesceMs ?? 50), (this.service = new Engine('watch', { max: opts.maxWatchesPerClient })));
  }
  watch(clientId: string, workerId: string, on: boolean, child?: string, opts?: { have?: string }): boolean {
    if (this.stopped || !clientId || !workerId) return false;
    const key = watchKey(workerId, child);
    if (!on) return this.removeSubscription(clientId, key), true;
    const target = this.opts.resolveWorker(workerId);
    if (!target) return this.removeSubscription(clientId, workerId), false;
    this.release(this.service.call<string[]>('subscribe', { id: clientId, key, have: opts?.have }));
    let entry = this.byWorker.get(key);
    if (!entry) void ((entry = { workerId, ...(child ? { child } : {}), reading: false, again: false, closed: false }), this.byWorker.set(key, entry));
    if (!child) this.refreshBinding(entry, target, false);
    return this.schedule(entry, 0), true;
  }
  seed(workerId: string, page: ThreadPage, busy: boolean, child?: string, clientId?: string): void {
    this.service.call('seed', { key: watchKey(workerId, child), id: clientId, page, busy });
  }
  prepareReadReply(clientId: string, workerId: string, request: string, page: ThreadPage, busy: boolean, opts?: { before?: number; child?: string; have?: string }): ThreadPushMsg | ThreadDeltaMsg {
    const before = opts?.before;
    const child = opts?.child;
    const reply = { t: 'thread.snapshot' as const, workerId, request, ...(before !== undefined ? { before } : {}), ...(child ? { child } : {}) };
    return this.service.call('read', { key: watchKey(workerId, child), id: clientId, page, reply, have: opts?.have, busy });
  }
  notifyWorker(workerId: string): void {
    if (this.stopped) return;
    const target = this.opts.resolveWorker(workerId);
    if (!target) {
      this.unwatchWorker(workerId);
      return;
    }
    for (const entry of this.byWorker.values()) {
      if (entry.workerId !== workerId || entry.closed) continue;
      if (!entry.child) this.refreshBinding(entry, target, true);
      this.schedule(entry, target.kind === 'cloud' ? this.cloudCoalesceMs : this.localCoalesceMs);
    }
  }
  screenChanged(workerId: string): void {
    if (this.stopped) return;
    for (const entry of this.byWorker.values()) if (entry.workerId === workerId && !entry.child) this.schedule(entry, Math.max(100, this.localCoalesceMs));
  }
  unwatchClient(clientId: string, keepOrchestrator = false): void {
    this.release(this.service.call<string[]>('client', { id: clientId, keep: keepOrchestrator }));
  }
  unwatchWorker(workerId: string): void {
    this.release(this.service.call<string[]>('worker', { key: workerId }));
  }
  watchedCount(clientId?: string): number {
    return this.service.call('count', { id: clientId });
  }
  close(): void {
    this.stopped = true;
    for (const entry of this.byWorker.values()) this.teardown(entry);
    void (this.byWorker.clear(), this.service.call('close'));
  }
  private removeSubscription(clientId: string, key: string): void {
    if (this.service.call<boolean>('unsubscribe', { id: clientId, key })) this.release([key]);
  }
  private release(keys: string[]): void {
    for (const key of keys) {
      const entry = this.byWorker.get(key);
      if (entry) void (this.teardown(entry), this.byWorker.delete(key));
    }
  }
  private async targetFor(entry: WorkerWatch): Promise<WatchedThreadTarget | undefined> {
    const target = this.opts.resolveWorker(entry.workerId);
    if (!target || !entry.child || target.kind !== 'local' || !target.local) return target;
    const child = await this.opts.workerThreads.childSession(target.local, entry.child);
    return { ...target, local: child };
  }
  private refreshBinding(entry: WorkerWatch, target: WatchedThreadTarget, wakeOnRebind: boolean): void {
    const key = sessionKeyOf(target);
    const changedSession = entry.sessionKey !== undefined && entry.sessionKey !== key;
    if (changedSession) void (this.closeWatchers(entry), this.resetEntryState(entry));
    void ((entry.kind = target.kind), (entry.sessionKey = key));
    if (target.kind !== 'local' || !target.local) {
      this.closeWatchers(entry);
      return;
    }
    entry.targetFileName = `${target.local.sessionId}.jsonl`;
    const syncPaths = this.opts.workerThreads.sessionPathsSync(target.local);
    if (syncPaths) this.applyPaths(entry, syncPaths);
    const expectedKey = key;
    void this.opts.workerThreads.sessionPaths(target.local).then((resolved) => {
      if (entry.closed || entry.sessionKey !== expectedKey || !resolved) return;
      const hadFile = entry.filePath !== undefined;
      const rebound = this.applyPaths(entry, resolved);
      if (rebound && (wakeOnRebind || (!hadFile && entry.filePath))) this.schedule(entry, this.localCoalesceMs);
    });
  }
  private applyPaths(entry: WorkerWatch, paths: { file?: string; dir: string; root: string }): boolean {
    let changed = false;
    const wantDir = [paths.dir, paths.root, path.dirname(paths.root)].find((p) => existsSync(p));
    if (entry.dirPath !== wantDir) {
      this.closeDirWatcher(entry);
      if (wantDir) {
        try {
          const w = fsWatch(wantDir, (_event, filename) => {
            if (entry.closed) return;
            const name = typeof filename === 'string' ? filename : undefined;
            if (wantDir === paths.dir && name && entry.targetFileName && name !== entry.targetFileName) return;
            this.schedule(entry, this.localCoalesceMs);
          });
          void (w.on('error', () => void (this.closeDirWatcher(entry), this.schedule(entry, this.localCoalesceMs))), w.unref?.(), (entry.dirWatcher = w), (entry.dirPath = wantDir), (changed = true));
        } catch {
          // Directory disappeared mid-bind; next notification or parent wake retries.
        }
      }
    }
    const wantFile = paths.file && existsSync(paths.file) ? paths.file : undefined;
    if (entry.filePath !== wantFile) {
      this.closeFileWatcher(entry);
      if (wantFile) {
        try {
          const w = fsWatch(wantFile, (event) => {
            if (entry.closed) return;
            if (event === 'rename') this.closeFileWatcher(entry);
            this.schedule(entry, this.localCoalesceMs);
          });
          void (w.on('error', () => void (this.closeFileWatcher(entry), this.schedule(entry, this.localCoalesceMs))), w.unref?.(), (entry.fileWatcher = w), (entry.filePath = wantFile), (changed = true));
        } catch {
          // File disappeared mid-bind; directory watcher will catch recreation.
        }
      }
    }
    if (entry.filePath) this.clearMissing(entry);
    else this.pollMissing(entry);
    return changed;
  }
  private pollMissing(entry: WorkerWatch): void {
    if (entry.missingTimer || entry.closed || this.stopped) return;
    const delay = Math.min((entry.missingDelay ?? MISSING_POLL_MIN_MS / 2) * 2, MISSING_POLL_MAX_MS);
    void ((entry.missingDelay = delay), (entry.missingTimer = setTimeout(() => void ((entry.missingTimer = undefined), this.schedule(entry, 0)), delay)), entry.missingTimer.unref?.());
  }
  private clearMissing(entry: WorkerWatch): void {
    if (entry.missingTimer) clearTimeout(entry.missingTimer);
    void ((entry.missingTimer = undefined), (entry.missingDelay = undefined));
  }
  private schedule(entry: WorkerWatch, delayMs: number): void {
    if (this.stopped || entry.closed) return;
    if (entry.timer) return;
    void ((entry.timer = setTimeout(() => void ((entry.timer = undefined), void this.flush(entry)), delayMs)), entry.timer.unref?.());
  }
  private async flush(entry: WorkerWatch): Promise<void> {
    if (this.stopped || entry.closed) return;
    if (entry.reading) {
      entry.again = true;
      return;
    }
    entry.reading = true;
    let nextDelay = this.localCoalesceMs;
    try {
      const target = await this.targetFor(entry);
      if (this.stopped || entry.closed) return;
      if (!target) {
        this.unwatchWorker(entry.workerId);
        return;
      }
      nextDelay = target.kind === 'cloud' ? this.cloudCoalesceMs : this.localCoalesceMs;
      const busy = target.busy;
      const key = sessionKeyOf(target);
      if (entry.sessionKey !== key) void (this.closeWatchers(entry), this.resetEntryState(entry), (entry.sessionKey = key), (entry.kind = target.kind));
      if (target.kind === 'local') {
        if (!target.local) {
          this.closeWatchers(entry);
          return;
        }
        entry.targetFileName = `${target.local.sessionId}.jsonl`;
        const paths = await this.opts.workerThreads.sessionPaths(target.local);
        if (this.stopped || entry.closed) return;
        if (paths) this.applyPaths(entry, paths);
        const page = await this.opts.workerThreads.read(target.local, undefined, busy);
        if (this.stopped || entry.closed) return;
        const after = await this.targetFor(entry);
        if (this.stopped || entry.closed) return;
        if (!after || sessionKeyOf(after) !== key || after.busy !== busy) {
          entry.again = true;
          return;
        }
        if (page.error && !this.service.call<boolean>('seen', { key: watchKey(entry.workerId, entry.child) })) return;
        await this.pushLive(entry, page, target.local);
        if (!entry.closed && entry.sessionKey === key) this.push(entry, page);
        return;
      }
      const page = await this.opts.readCloud?.(entry.workerId);
      if (!page || this.stopped || entry.closed) return;
      const after = this.opts.resolveWorker(entry.workerId);
      if (after?.kind !== 'cloud') return;
      if (sessionKeyOf(after) !== key || after.busy !== busy) {
        entry.again = true;
        return;
      }
      if (target.cloudSessionId && !page.error && page.sessionId !== target.cloudSessionId) return;
      await this.pushLive(entry, page.error ? { ...page, sessionId: target.cloudSessionId } : page);
      if (entry.closed || entry.sessionKey !== key) return;
      if (page.error && !this.service.call<boolean>('seen', { key: watchKey(entry.workerId, entry.child) })) return;
      this.push(entry, page);
    } finally {
      entry.reading = false;
      if (entry.again && !this.stopped && !entry.closed) void ((entry.again = false), this.schedule(entry, nextDelay));
    }
  }
  private resetEntryState(entry: WorkerWatch): void {
    this.service.call('reset', { key: watchKey(entry.workerId, entry.child) });
  }
  private async pushLive(entry: WorkerWatch, page: ThreadPage, session?: ThreadSession): Promise<void> {
    if (entry.child || !this.opts.live) return;
    const key = entry.sessionKey;
    const live = await this.opts.live(entry.workerId, page.entries, session);
    if (!live || this.stopped || entry.closed || entry.sessionKey !== key) return;
    const msg: ThreadLivePushMsg = { t: 'thread.live', workerId: entry.workerId, ...(page.sessionId ? { sessionId: page.sessionId } : {}), live };
    for (const clientId of this.service.call<string[]>('live', { key: watchKey(entry.workerId, entry.child), rev: live.rev })) this.opts.send(clientId, msg);
  }
  private push(entry: WorkerWatch, page: ThreadPage): void {
    const reply = { t: 'thread.snapshot', workerId: entry.workerId, request: 'push', push: true, ...(entry.child ? { child: entry.child } : {}) };
    const groups = this.service.call<Delivery[]>('push', { key: watchKey(entry.workerId, entry.child), reply, page });
    for (const group of groups) for (const id of group.clients) this.opts.send(id, group.message);
  }
  private closeFileWatcher(entry: WorkerWatch): void {
    if (entry.fileWatcher) {
      try {
        entry.fileWatcher.close();
      } catch {
        // already closed
      }
      entry.fileWatcher = undefined;
    }
    entry.filePath = undefined;
  }
  private closeDirWatcher(entry: WorkerWatch): void {
    if (entry.dirWatcher) {
      try {
        entry.dirWatcher.close();
      } catch {
        // already closed
      }
      entry.dirWatcher = undefined;
    }
    entry.dirPath = undefined;
  }
  private closeWatchers(entry: WorkerWatch): void {
    void (this.closeFileWatcher(entry), this.closeDirWatcher(entry), this.clearMissing(entry));
  }
  private teardown(entry: WorkerWatch): void {
    entry.closed = true;
    if (!entry.child) this.opts.unwatch?.(entry.workerId);
    if (entry.timer) void (clearTimeout(entry.timer), (entry.timer = undefined));
    this.closeWatchers(entry);
  }
}
