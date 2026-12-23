import { policy } from './policy.js';
import { Engine } from '../rust-engine.js';
import path from 'node:path';
import type { AgentEffort, WorkerAsk, WorkerInfo, WorkerStatus } from '../../shared/protocol.js';
import type { WorkerLimitPause } from '../../shared/limit-auto-continue.js';
import { withImages } from '../../shared/drops.js';
import { type Worktrees, describeWork, type WorktreeCleanup, type WorktreeRef } from '../worktrees.js';
import { withoutReminders } from '../../shared/prompts.js';
import type { PtyHost, Adopted } from '../ptys.js';
import type { ScrollbackStore } from '../history.js';
import type { DropStore } from '../drops.js';
import { midTurn, type Worker } from './state.js';
import type { WorkerDelivery } from './delivery.js';
import { type WorkerHookSpool, SPOOL_RECHECK_MS } from './hook-transport.js';
import { truncate } from './activity.js';
import { ensureCardFolder } from '../whiteboard/card-files.js';
import { CARRY_ON_PROMPT, type WorkerEvents } from './contracts.js';
import { lostMessage, clockWork } from './clock-and-banners.js';
const runtime = new Engine('terminal');
type LifecycleDependencies = {
  readonly adopt: (
    w: Worker,
    adopted: Adopted,
    saved: {
      ptyId: string;
      status: WorkerStatus;
      acked: boolean;
      waitingSince?: number | undefined;
      ask?: WorkerAsk | undefined;
      launchPrompt?: { text: string; at: number } | undefined;
      outbox?: string[] | undefined;
      limitPause?: WorkerLimitPause | undefined;
      limitPauseHitAt?: number | undefined;
      limitPauseRestoreEffort?: AgentEffort | undefined;
    },
  ) => void;
  readonly asleep: (info: WorkerInfo) => boolean | undefined;
  readonly briefed: (w: Worker, prompt: string | undefined) => string | undefined;
  readonly buildingIdentity: (id: string) => WorkerInfo | undefined;
  readonly checkLost: (w: Worker, recheck?: boolean) => boolean;
  readonly clearRepos: (
    info: WorkerInfo,
    cleanup: WorktreeCleanup | undefined,
    landed?: string | undefined,
    landedRepos?: Record<string, string | undefined> | undefined,
  ) => Promise<{ note?: string | undefined; error?: string | undefined }>;
  readonly closing: () => boolean;
  readonly cwd: (info: WorkerInfo) => string;
  readonly current: (wt: { path: string; branch: string; base: string; from?: string | undefined; made?: string | undefined }) => Promise<{ path: string; branch: string; base: string; from?: string | undefined; made?: string | undefined }>;
  readonly dataDir: string;
  readonly delivery: WorkerDelivery;
  readonly dir: string;
  readonly drops: DropStore;
  readonly emitUpdate: (w: Worker) => void;
  readonly events: WorkerEvents;
  readonly host: PtyHost;
  readonly launch: (w: Worker, prompt: string | undefined, resumeSessionId: string | undefined) => void;
  readonly modelGate: (model: string | undefined) => string | undefined;
  readonly notePrompt: (w: Worker, prompt: string) => void;
  readonly persist: (onShutdown?: boolean) => void;
  readonly prompt: (id: string, text: string, images?: readonly string[] | undefined, queue?: boolean) => string | undefined;
  readonly replaySpools: () => void;
  readonly scrollback: ScrollbackStore;
  readonly spool: WorkerHookSpool;
  readonly removeTerminal: (id: string) => void;
  readonly syncBranches: () => Promise<void>;
  readonly trees: Worktrees;
  readonly treesOf: (info: WorkerInfo, landed?: string | undefined, landedRepos?: Record<string, string | undefined> | undefined) => { name: string; dir: string; trees: Worktrees; ref: WorktreeRef; landed?: string | undefined }[];
  readonly workers: Map<string, Worker>;
};
export function createLifecycle(ctx: LifecycleDependencies) {
  let spoolTimer: NodeJS.Timeout | undefined;
  async function start() {
    if (ctx.closing()) return;
    await ctx.host.connect();
    if (ctx.closing()) return;
    await Promise.all(
      [...ctx.workers.values()].map(async (w) => {
        if (w.info.remote) return;
        const saved = w.saved;
        w.saved = undefined;
        const adopted = saved && (await ctx.host.attach(saved.ptyId));
        if (adopted)
          if (ctx.workers.get(w.info.id) !== w || ctx.closing()) adopted.pty.kill();
          else {
            if (w.info.kind === 'agent' && !w.info.ssh) ensureCardFolder(ctx.cwd(w.info), w.info.id);
            void (ctx.adopt(w, adopted, saved), ctx.spool.replay(w), ctx.delivery.flushOutbox(w));
          }
        // A process that didn't make it: its spooled hooks are about a turn that's over.
        else runtime.call('live.runtime.cleanup', { dir: ctx.dataDir, id: w.info.id, strict: true });
      }),
    );
    void ((spoolTimer = setTimeout(() => ctx.replaySpools(), SPOOL_RECHECK_MS)), spoolTimer.unref());
    ctx.host.killUnclaimed();
    for (const w of ctx.workers.values()) ctx.checkLost(w);
    void (wakeAll(), void ctx.syncBranches());
  }
  function resume(id: string, prompt?: string, images?: readonly string[]): string | undefined {
    if (ctx.buildingIdentity(id)) return prompt ? ctx.prompt(id, prompt) : 'A building agent is not started from a floor';
    const w = ctx.workers.get(id);
    if (!w) return 'No such worker';
    const plan = policy.call<{ error?: string; brief: boolean; carry: boolean }>('resume', {
      kind: w.info.kind,
      ssh: !!w.info.ssh,
      attached: !!w.pty,
      preparing: w.sshPreparing,
      provisioning: w.provisioning,
      session: w.info.sessionId,
      interrupted: w.interrupted,
      prompt: !!prompt,
      pictures: !!images?.length,
    });
    if (plan.error) return plan.error;
    const modelError = w.info.kind === 'agent' ? ctx.modelGate(w.info.activeModel ?? w.info.model) : undefined;
    if (modelError) return modelError;
    if (ctx.checkLost(w, true)) return lostMessage(w.info);
    void (delete w.info.limitPause, delete w.limitPauseHitAt, delete w.limitPauseRestoreEffort);
    void (clockWork(w.info, 'starting'), (w.info.status = 'starting'), (w.info.exitCode = undefined));
    const text = images?.length ? withImages(prompt ?? '', ctx.drops.adopt(id, images)) : prompt;
    const first = plan.brief ? ctx.briefed(w, text) : text;
    const shown = (prompt && withoutReminders(prompt)) || (text ? 'See the attached images' : undefined);
    if (shown) void ((w.info.activity = truncate(shown, 80)), ctx.notePrompt(w, shown));
    return (w.interrupted = false), ctx.launch(w, plan.carry ? CARRY_ON_PROMPT : first, w.info.sessionId), undefined;
  }
  // Invalidating the process identity precedes kill: synchronous onExit must
  // never resume a worker which has already been detached from its floor.
  function detach(w: Worker, retire: boolean) {
    const proc = w.pty;
    const patch = runtime.call<Partial<Worker> | null>('live.runtime.stop', { retire, attached: !!proc, provisioning: w.provisioning, attempt: w.provisionAttempt });
    if (!patch) return false;
    if (retire) void (ctx.workers.delete(w.info.id), ctx.removeTerminal(w.info.id));
    Object.assign(w, patch);
    w.pty = undefined;
    for (const entry of w.inFlight) clearTimeout(entry.timer);
    w.inFlight.clear();
    clearTimeout(w.outboxTimer);
    w.outboxTimer = undefined;
    if (!retire) {
      w.launchPrompt = undefined;
      w.activeTool.clear();
    }
    try {
      proc?.kill();
    } catch {
      /* already gone */
    }
    return true;
  }
  function halt(id: string): boolean {
    const w = ctx.workers.get(id);
    if (!w || !detach(w, false)) return false;
    return clockWork(w.info, 'exited'), (w.info.status = 'exited'), (w.info.acked = true), (w.currentTool = undefined), (w.completedTool = undefined), delete w.info.ask, ctx.emitUpdate(w), ctx.persist(), true;
  }
  function retire(w: Worker, forgetOnly: boolean) {
    const { id, kind, repos, model, effort } = w.info;
    detach(w, true);
    w.term?.dispose();
    ctx.scrollback.remove(id);
    ctx.drops.remove(id);
    if (forgetOnly || kind === 'agent') runtime.call('live.runtime.cleanup', { dir: ctx.dataDir, id, plan: !!w.setupPlan, overlay: !forgetOnly, settings: model !== undefined || effort !== undefined, strict: forgetOnly });
    ctx.events.remove(id, repos, kind);
  }
  function forget(id: string): boolean {
    const w = ctx.workers.get(id);
    if (!w) return false;
    retire(w, true);
    ctx.persist();
    return true;
  }
  function wakeAll() {
    for (const w of ctx.workers.values()) if (policy.call<boolean>('wake', { attached: !!w.pty, preparing: w.sshPreparing, provisioning: w.provisioning, remote: w.info.remote }) && !ctx.asleep(w.info)) resume(w.info.id);
  }
  async function dismissTeam(id: string, pruneWorktree: boolean, keepBranch: boolean): Promise<{ note?: string; error?: string }> {
    const w = ctx.workers.get(id);
    if (!w) return { error: 'Worker is no longer on this floor' };
    if (!pruneWorktree) return kill(id, 'keep');
    const check = (snapshot: unknown) => runtime.call<{ error: string } | null>('live.runtime.prune', snapshot);
    let refusal = check({ worktree: !!w.info.worktree });
    if (refusal) return refusal;
    const trees = ctx.treesOf(w.info);
    for (const t of trees) {
      const abs = t.ref.path && path.resolve(t.dir, t.ref.path);
      refusal = check({ owned: !!abs && ctx.trees.owns(abs) });
      if (refusal) return refusal;
      refusal = check({ state: await t.trees.inspect(t.ref) });
      if (refusal) return refusal;
    }
    refusal = check({ current: ctx.workers.get(id) === w });
    if (refusal) return refusal;
    // A busy worker is stopped first; removeClean re-checks after it stops, and git refuses to remove a worktree it changed meanwhile.
    await kill(id, 'keep');
    const results = [];
    for (const t of trees) results.push(await t.trees.removeClean(t.ref, keepBranch, ctx.dir, w.worktreeOwnership?.[t.dir]));
    return runtime.call('live.runtime.dispose', { results });
  }
  async function kill(id: string, cleanup?: WorktreeCleanup, landed?: string, landedRepos?: Record<string, string | undefined>): Promise<{ note?: string; error?: string }> {
    const w = ctx.workers.get(id);
    if (!w) return {};
    retire(w, false);
    for (const sub of ctx.workers.values()) {
      if (sub.info.lead !== id) continue;
      void (delete sub.info.lead, ctx.emitUpdate(sub));
    }
    ctx.persist();
    if (!w.info.worktree) return {};
    const wt = await ctx.current(w.info.worktree);
    const request = { name: w.info.name, branch: wt.branch, repos: !!w.info.repos?.length, cleanup };
    type Decision = { note: string } | { action: 'inspect' | 'repos' } | { action: 'remove'; cleanup: 'all' | 'worktree' };
    let plan = runtime.call<Decision>('live.runtime.dispose', request);
    if ('action' in plan && plan.action === 'inspect') {
      const work = describeWork(await ctx.trees.inspect(wt, landed));
      plan = runtime.call('live.runtime.dispose', { ...request, inspected: true, work });
    }
    if ('note' in plan) return plan;
    if (plan.action === 'repos') return ctx.clearRepos(w.info, cleanup, landed, landedRepos);
    if (plan.action !== 'remove') return { error: 'Could not determine worktree cleanup policy' };
    const sent = await ctx.trees.sendHome(wt, plan.cleanup);
    return runtime.call('live.runtime.dispose', { ...request, sent });
  }
  return { start, resume, halt, forget, wakeAll, dismissTeam, kill, stopRecoveryTimer: () => clearTimeout(spoolTimer) };
}
export function stopWorkerTerminals(workers: Iterable<Worker>, keep: boolean, saveScrollback: (w: Worker) => void) {
  for (const w of workers) {
    for (const entry of w.inFlight) clearTimeout(entry.timer);
    void (w.inFlight.clear(), clearTimeout(w.outboxTimer));
    const stop = runtime.call<{ save: boolean; kill: boolean; interrupt: boolean }>('live.runtime.shutdown', { keep, persistent: !!w.pty?.id, midTurn: midTurn(w), unsaved: w.unsaved });
    if (stop.save) saveScrollback(w);
    if (!stop.kill) continue;
    if (stop.interrupt) w.interrupted = true;
    try {
      w.pty?.kill();
    } catch {
      // ignore
    }
  }
}
export function startWorkerTimers(workers: ReadonlyMap<string, Worker>, terminal: { flushScreens(): void; saveScrollback(w: Worker): void }, watchFolder: (w: Worker) => void, reconcile: () => void) {
  const scheduler = new Engine('terminal');
  const { interval } = scheduler.call<{ interval: number }>('live.runtime.init');
  const timer = setInterval(() => {
    const { due } = scheduler.call<{ due: ('screen' | 'watch' | 'status' | 'save')[] }>('live.runtime.tick');
    for (const task of due) {
      if (task === 'screen') terminal.flushScreens();
      else if (task === 'status') reconcile();
      else if (task === 'watch') {
        for (const w of workers.values()) watchFolder(w);
      } else for (const w of workers.values()) if (w.unsaved) terminal.saveScrollback(w);
    }
  }, interval);
  return () => clearInterval(timer);
}
