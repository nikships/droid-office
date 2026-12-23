import { AGENT_EFFORTS, type WorkerInfo } from '../../shared/protocol.js';
import { TEAM_EMBLEMS, settleTeams } from '../../shared/team.js';
import { DESK_BY_ID } from '../../shared/layout.js';
import { Engine } from '../rust-engine.js';
import { newWorker, type Worker } from './state.js';
type RecoveryContext = { deskless: boolean; cols: number; rows: number; color: string; buildingKnown(id: string): boolean; heldDesk(id: string): boolean };
type SaveState = { closing: boolean; stopping: boolean; onShutdown: boolean };
type Recovered = { info: WorkerInfo; hookToken?: string; runtime: Partial<Worker> };
export class WorkerStateStore {
  private readonly engine: Engine;
  constructor(
    dataDir: string,
    private context: RecoveryContext,
  ) {
    const { deskless, cols, rows, color } = context;
    this.engine = new Engine('workers', { kind: 'store', dataDir, deskless, cols, rows, color, desks: [...DESK_BY_ID.keys()], efforts: AGENT_EFFORTS, emblems: TEAM_EMBLEMS });
  }
  save(workers: Iterable<Worker>, state: SaveState) {
    // Live terminals, callbacks and timers never cross the engine boundary.
    const records = Array.from(workers, ({ info, hookToken, pty, bootBlocked, stopAt, interrupted, worktreeOwnership, launchPrompt, hiredSession, pendingFork, outbox, setupPlan, settingUp, limitPauseHitAt, limitPauseRestoreEffort }) => ({
      info,
      hookToken,
      ptyId: pty?.id,
      attached: !!pty,
      bootBlocked,
      stopAt,
      interrupted,
      worktreeOwnership,
      launchPrompt,
      hiredSession,
      pendingFork,
      outbox,
      pendingSetup: !!setupPlan,
      settingUp,
      limitPauseHitAt,
      limitPauseRestoreEffort,
    }));
    this.engine.call('save', { ...state, workers: records });
  }
  restore(workers: Map<string, Worker>) {
    const seats = this.engine.call<{ id: string; deskId: string }[] | null>('load');
    if (!seats) return;
    const held = [...workers.values()].map((w) => w.info.deskId);
    const known: string[] = [];
    for (const { id, deskId } of seats) {
      if (this.context.buildingKnown(id)) known.push(id);
      else if (!this.context.deskless && DESK_BY_ID.has(deskId) && this.context.heldDesk(deskId)) held.push(deskId);
    }
    const restored = this.engine.call<Recovered[]>('restore', { held, known, now: Date.now() });
    for (const { info, hookToken, runtime } of restored) workers.set(info.id, Object.assign(newWorker(info, hookToken), runtime));
    for (const w of workers.values()) {
      if (!w.info.lead || (!workers.has(w.info.lead) && this.context.buildingKnown(w.info.lead))) continue;
      const lead = workers.get(w.info.lead)?.info;
      if (!lead || lead.lead) delete w.info.lead;
    }
    const teams = settleTeams([...workers.values()].map((w) => w.info));
    for (const w of workers.values()) {
      const badge = teams.get(w.info.id);
      if (badge) w.info.team = badge;
      else delete w.info.team;
    }
  }
}
