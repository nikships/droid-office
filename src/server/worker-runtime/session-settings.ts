import type { AgentEffort, WorkerInfo } from '../../shared/protocol.js';
import { driveDroidRewind, type RewindDriveResult, type RewindDriveTarget, type RewindRestore } from '../worker-rewind.js';
import { driveDroidSetting, type DroidSetting } from '../worker-settings.js';
import { readLiveScreen } from '../../shared/thread-live.js';
import { isAsleep } from '../../shared/status.js';
import { validateWorkerEffort, validateWorkerModel } from '../agents.js';
import { screenRows, type Worker } from './state.js';

interface SessionSettingsDependencies {
  readonly driveSetting: (id: string, want: DroidSetting) => Promise<string | undefined>;
  readonly choose: (id: string, model: string | undefined, effort: AgentEffort | undefined) => string | undefined;
  readonly emitUpdate: (w: Worker) => void;
  readonly modelGate: (model: string | undefined) => string | undefined;
  readonly persist: (onShutdown?: boolean) => void;
  readonly workers: Map<string, Worker>;
}

export function createSessionSettings(ctx: SessionSettingsDependencies) {
  const settingDrives = new Set<string>();
  /** Changes a session setting through Droid's own keys and /model picker, one at a time per worker. */
  async function setting(id: string, want: DroidSetting): Promise<string | undefined> {
    const w = ctx.workers.get(id);
    if (!w) return 'No such worker';
    if (w.handoffLock) return `${w.info.name} is switching runtimes. Try again in a moment.`;
    if (w.info.kind !== 'agent' || w.info.cloud || w.info.remote) return `${w.info.name} has no local Droid session to change`;
    if (w.daemonSession) {
      try {
        if (want.setting === 'effort') {
          await w.daemonSession.updateSettings({ reasoningEffort: want.value as AgentEffort });
          return undefined;
        }
        await w.daemonSession.updateSettings({ ...(want.effort ? { reasoningEffort: want.effort as AgentEffort } : {}) });
        return undefined;
      } catch (err) {
        return err instanceof Error ? err.message : String(err);
      }
    }
    if (!w.pty || !w.term) return `${w.info.name} is not running`;
    if (w.rewind) return `${w.info.name} is rewinding its conversation`;
    if (w.info.status === 'starting') return `${w.info.name} is still starting up: try again in a few seconds`;
    if (w.info.status === 'needs_input') return `${w.info.name} is waiting on an answer in its terminal. Answer it first.`;
    if (settingDrives.has(id)) return `${w.info.name} is already changing a setting`;
    settingDrives.add(id);
    try {
      return await driveDroidSetting({ write: (data) => w.pty?.write(data), rows: () => (w.term ? screenRows(w.term) : undefined) }, want);
    } finally {
      settingDrives.delete(id);
    }
  }

  /**
   * Moves an agent to another model the way the owner would: Droid's /model picker in a running
   * session, or the model it launches on next for a session that is asleep. Either way the model is
   * saved for later launches, since a resume pins the saved model again.
   */
  async function switchModel(id: string, model: { id: string; name: string }, effort?: AgentEffort): Promise<{ applied: 'now' | 'next_launch' } | { error: string }> {
    const w = ctx.workers.get(id);
    if (!w) return { error: 'No such worker' };
    if (w.handoffLock) return { error: `${w.info.name} is switching runtimes. Try again in a moment.` };
    if (w.info.kind !== 'agent' || w.info.cloud || w.info.remote) return { error: `${w.info.name} has no local Droid session to change` };
    const invalid = validateWorkerModel('agent', model.id) ?? validateWorkerEffort('agent', effort) ?? ctx.modelGate(model.id);
    if (invalid) return { error: invalid };
    if (w.daemonSession) {
      try {
        await w.daemonSession.updateSettings({ modelId: model.id, ...(effort !== undefined ? { reasoningEffort: effort } : {}) });
        return { applied: 'now' };
      } catch (err) {
        return { error: err instanceof Error ? err.message : String(err) };
      }
    }
    if (isAsleep(w.info.status) || !w.pty) {
      const error = ctx.choose(id, model.id, effort);
      return error ? { error } : { applied: 'next_launch' };
    }
    const error = await ctx.driveSetting(id, { setting: 'model', name: model.name, ...(effort ? { effort } : {}) });
    if (error) return { error };
    w.info.model = model.id;
    w.info.effort = effort;
    // The session's settings file, which refreshDroidModel reads, catches up at the next hook.
    w.info.activeModel = model.id;
    w.info.activeEffort = effort;
    ctx.emitUpdate(w);
    ctx.persist();
    return { applied: 'now' };
  }

  /** Closes Droid's side chat (/btw) with Esc, only while the terminal shows it: Esc elsewhere would stop the turn. */
  function closeSideChat(id: string): string | undefined {
    const w = ctx.workers.get(id);
    if (w?.handoffLock) return `${w.info.name} is switching runtimes. Try again in a moment.`;
    if (!w?.pty || !w.term) return 'Worker is not running';
    // Their key presses would land in the side chat instead of the dialog they drive.
    if (w.rewind || settingDrives.has(id)) return `${w.info.name} is busy in its terminal. Try again in a moment.`;
    if (!readLiveScreen(screenRows(w.term)).side) return undefined;
    w.pty.write('\x1b');
    return undefined;
  }

  return { setting, switchModel, closeSideChat, changing: (id: string) => settingDrives.has(id) };
}

/** Drives Droid's rewind picker while holding this worker's one-rewind-at-a-time guard. */
export async function rewindSession(w: Worker | undefined, entryId: string, sessionId: string, target: RewindDriveTarget, restore: RewindRestore, changing: () => boolean, update: (info: WorkerInfo) => void): Promise<RewindDriveResult> {
  if (!w) return { ok: false, error: 'No such worker' };
  if (w.handoffLock) return { ok: false, error: `${w.info.name} is switching runtimes. Try again in a moment.` };
  if (w.info.kind !== 'agent' || w.info.cloud || w.info.remote) return { ok: false, error: `${w.info.name} has no local conversation to rewind` };
  if (w.rewind) return { ok: false, error: `${w.info.name} is already rewinding its conversation` };
  if (w.info.status === 'working' || w.info.status === 'starting' || w.info.status === 'needs_input') return { ok: false, error: `${w.info.name} is busy. Wait for its turn and any question to finish before rewinding.` };
  if (w.info.sessionId !== sessionId) return { ok: false, error: `${w.info.name}'s conversation changed. Read the Thread again before rewinding.` };
  if (!w.pty || !w.term) return { ok: false, error: `${w.info.name} is not running` };
  if (changing()) return { ok: false, error: `${w.info.name} is changing a setting. Try again in a moment.` };
  w.rewind = { entryId, since: Date.now() };
  w.rewindFork = { from: sessionId, until: Date.now() + 30_000 };
  let completed = false;
  try {
    update(w.info);
    const result = await driveDroidRewind({ write: (data) => w.pty?.write(data), rows: () => (w.term ? screenRows(w.term) : undefined) }, target, restore);
    completed = result.ok;
    return result;
  } finally {
    if (!completed) w.rewindFork = undefined;
    else if (w.rewindFork) w.rewindFork.until = Date.now() + 30_000;
    w.rewind = undefined;
    update(w.info);
  }
}
