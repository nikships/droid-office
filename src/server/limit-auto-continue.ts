import { Engine } from './rust-engine.js';
import type { Menu } from '../shared/asks.js';
import { factoryModelTier, type FactoryModelTier } from '../shared/factory-limits.js';
import type { FactoryState } from '../shared/factory.js';
import {
  DEFAULT_LIMIT_AUTO_CONTINUE,
  canResumeTier,
  captureLimitSnapshot,
  earliestExhaustedReset,
  hasActiveFactoryLimits,
  parseUsageLimitScreen,
  type LimitAutoContinueSettings,
  type LimitAutoContinueState,
  type LimitSnapshot,
  type WorkerLimitPause,
} from '../shared/limit-auto-continue.js';
import type { AgentEffort, WorkerInfo } from '../shared/protocol.js';
import { durationWords } from '../shared/subscriptions.js';
import { modelOnScreen, readLiveScreen } from '../shared/thread-live.js';
export class LimitAutoContinuePreferences {
  private engine: Engine;
  constructor(
    dataDir: string,
    private onState: (state: LimitAutoContinueState) => void,
  ) {
    this.engine = new Engine('mission', { kind: 'preferences', dataDir, defaults: DEFAULT_LIMIT_AUTO_CONTINUE });
  }
  get settings(): LimitAutoContinueSettings {
    const { on, droidCoreFallback, resumeOn } = this.state();
    return { on, droidCoreFallback, resumeOn };
  }
  state(): LimitAutoContinueState {
    return this.engine.call('get');
  }
  set(next: LimitAutoContinueSettings, by: string) {
    this.onState(this.engine.call('set', { ...next, by, at: Date.now() }));
  }
}
export type LimitManagedWorker = {
  info: WorkerInfo;
  hasActiveTool: boolean;
  screenRows?: readonly string[];
  menu?: Menu;
  limitPauseHitAt?: number;
  limitPauseRestoreEffort?: AgentEffort;
};
export type LimitWorkerManager = {
  listSnapshots(): LimitManagedWorker[];
  canResume?(id: string): boolean;
  cancelTurn(id: string): boolean;
  prompt(id: string, text: string, images?: readonly string[], queue?: boolean): string | undefined;
  resume(id: string, prompt?: string): string | undefined;
  switchModel(id: string, model: { id: string; name: string }, effort?: AgentEffort): Promise<{ applied: 'now' | 'next_launch' } | { error: string }>;
  write(id: string, data: string): boolean;
  answerMenu(id: string, menu: Menu, choice: number): Promise<string | undefined>;
  setLimitPause(id: string, pause: WorkerLimitPause | undefined, activity?: string, meta?: { hitAt?: number; restoreEffort?: AgentEffort }): void;
};
type Pause = {
  ticket: number;
  reason: WorkerLimitPause['reason'];
  hitTier: FactoryModelTier;
  pausedModel: string;
  coreModel: string;
  restoreModel?: string;
  restoreEffort?: AgentEffort;
  hitAt: number;
  parsedResetAt?: number;
  snapshot?: LimitSnapshot;
};
type InspectEffect = { clear?: boolean; cancel?: boolean; escape?: boolean; answer?: number; pause?: Pause; entered?: boolean };
type Evaluation = { clear?: boolean; show?: boolean; tier?: FactoryModelTier; target?: { id: string; effort?: AgentEffort } };
type ManagerEntry = { floorId: string | null; manager: LimitWorkerManager };
const local = (info: WorkerInfo) => info.kind === 'agent' && !info.cloud && !info.remote;
export type LimitCoordinatorOptions = {
  settings(): LimitAutoContinueSettings;
  factory(): FactoryState;
  recheckLimits(force?: boolean): Promise<void>;
  defaultModel(): string | undefined;
  modelName(id: string): Promise<string | undefined>;
  modelIdByName(name: string): string | undefined;
  isCustomModel(id: string): boolean;
  toast(floorId: string | null, text: string, level?: 'info' | 'warn' | 'error', workerId?: string): void;
  now?: () => number;
};
export class LimitAutoContinueCoordinator {
  private managers = new Map<string, { floorId: string | null; manager: LimitWorkerManager }>();
  private engine = new Engine('mission', { kind: 'limits' });
  private resetTimer?: ReturnType<typeof setTimeout>;
  private resetTimerTarget?: number;
  private stopped = false;
  private now: () => number;
  constructor(private opts: LimitCoordinatorOptions) {
    this.now = opts.now ?? Date.now;
  }
  attachManager(key: string, floorId: string | null, manager: LimitWorkerManager) {
    this.managers.set(key, { floorId, manager });
    this.observeManager(key);
  }
  detachManager(key: string) {
    this.managers.delete(key);
    this.engine.call('detach', { key });
    this.scheduleResetTimer();
  }
  stop() {
    this.stopped = true;
    clearTimeout(this.resetTimer);
    this.resetTimer = undefined;
    this.resetTimerTarget = undefined;
  }
  hasPausedWorkers(): boolean {
    return this.opts.settings().on && this.engine.call<boolean>('paused');
  }

  private model(id: string | undefined) {
    if (!id) return;
    const custom = this.opts.isCustomModel(id);
    return { id, custom, tier: custom ? undefined : factoryModelTier({ id }) };
  }
  private observation(key: string, info: WorkerInfo) {
    return {
      key,
      id: info.id,
      status: info.status,
      model: this.model(info.model),
      active: this.model(info.activeModel),
      defaultModel: this.model(this.opts.defaultModel()),
      effort: info.effort,
      activeEffort: info.activeEffort,
      now: this.now(),
    };
  }
  private transition(action: string, key: string, id: string, data: object = {}) {
    const effect = this.engine.call<InspectEffect | null>(action, { ...data, key, id });
    if (effect?.clear) this.managers.get(key)?.manager.setLimitPause(id, undefined);
    if (effect?.clear || action === 'turn') this.scheduleResetTimer();
  }
  onTurnStart(key: string, info: WorkerInfo) {
    if (!this.stopped && local(info)) this.transition('turn', key, info.id, this.observation(key, info));
  }
  onTurnProgress(key: string, info: WorkerInfo) {
    if (!this.stopped && local(info)) this.transition('progress', key, info.id, this.observation(key, info));
  }
  onManualInput(key: string, info: WorkerInfo) {
    this.transition('manual', key, info.id, { status: info.status });
  }
  onManualModelSwitch(key: string, info: WorkerInfo, modelId: string, effort?: AgentEffort) {
    this.transition('model', key, info.id, { ...this.observation(key, info), chosen: this.model(modelId), choiceEffort: effort });
  }
  onWorkerRemoved(id: string) {
    this.engine.call('remove', { id });
    this.scheduleResetTimer();
  }
  onWorkerHalted(key: string, id: string) {
    this.transition('halt', key, id);
  }
  onSettingsChanged() {
    if (this.stopped) return;
    for (const [key, { manager }] of this.managers) {
      for (const { info } of manager.listSnapshots()) {
        const pause = this.engine.call<Pause | null>('pause', { key, id: info.id });
        if (pause) this.publish(manager, info, pause);
      }
      this.observeManager(key);
    }
    if (this.hasPausedWorkers()) void this.opts.recheckLimits(true);
    this.evaluateAll();
  }
  onLimitsUpdated() {
    this.evaluateAll();
  }
  observeManager(key: string) {
    const entry = this.managers.get(key);
    if (this.stopped || !entry) return;
    const ids: string[] = [];
    for (const snap of entry.manager.listSnapshots()) {
      if (!local(snap.info)) continue;
      ids.push(snap.info.id);
      this.inspectWorker(key, entry, snap);
    }
    this.engine.call('retain', { key, ids });
    this.evaluateAll();
  }
  private screenModelId(rows: readonly string[] | undefined) {
    const shown = rows?.length ? readLiveScreen(rows).model : undefined;
    return shown ? this.opts.modelIdByName(modelOnScreen(shown).name) : undefined;
  }
  private resets(factory: FactoryState, now: number) {
    return { standard: earliestExhaustedReset(factory, 'standard', now), core: earliestExhaustedReset(factory, 'core', now) };
  }
  private inspectWorker(key: string, { floorId, manager }: ManagerEntry, snap: LimitManagedWorker) {
    const { info, menu } = snap;
    const observed = this.observation(key, info);
    const { now, id } = observed;
    const settings = this.opts.settings();
    const hit = snap.hasActiveTool ? undefined : parseUsageLimitScreen(snap.screenRows);
    const factory = this.opts.factory();
    const effect = this.engine.call<InspectEffect | null>('inspect', {
      ...observed,
      settings,
      enabled: manager.canResume?.(id),
      screen: this.model(this.screenModelId(snap.screenRows)),
      hit,
      menu: !!menu,
      choice: menu?.choices.find((c) => /switch to droid core/i.test(c.label))?.number,
      pause: info.limitPause,
      restore: this.model(info.limitPause?.restoreModel),
      savedEffort: snap.limitPauseRestoreEffort,
      savedAt: snap.limitPauseHitAt,
      snapshot: hit || info.limitPause || settings.droidCoreFallback === 'block' ? captureLimitSnapshot(factory, now) : undefined,
      ...(hit?.kind === 'standard_menu' ? this.resets(factory, now) : {}),
    });
    if (!effect) return;
    if (effect.clear) manager.setLimitPause(id, undefined);
    if (effect.escape || (effect.cancel && !manager.cancelTurn(id))) manager.write(id, '\x1b');
    const paused = effect.pause;
    if (!paused) return;
    if (effect.answer !== undefined && menu) {
      const answered = (error?: string) => {
        if (this.stopped) return;
        const current = this.engine.call<Pause | null>('answered', { key, id, ticket: paused.ticket, error: !!error });
        if (!current) return;
        this.publish(manager, info, current);
        if (this.opts.factory().connection.connected) void this.opts.recheckLimits(true);
        this.evaluateAll();
      };
      void manager.answerMenu(id, menu, effect.answer).then(answered, () => answered('Menu unavailable'));
      return;
    }
    this.publish(manager, info, paused, effect.entered ? { floorId } : undefined);
    if (effect.entered) void this.opts.recheckLimits(true);
    this.scheduleResetTimer();
  }
  private publish(manager: LimitWorkerManager, info: WorkerInfo, paused: Pause, notice?: { floorId: string | null }) {
    const settings = this.opts.settings();
    const now = this.now();
    const resetsAt = earliestExhaustedReset(this.opts.factory(), paused.hitTier, now) ?? paused.parsedResetAt;
    const tierLabel = paused.hitTier === 'core' ? 'Droid Core' : 'Standard';
    const blocked = paused.reason === 'core_blocked';
    const resetText = resetsAt && resetsAt > now ? ` (resets in ${durationWords(resetsAt - now)})` : '';
    const activity = blocked ? (settings.on ? 'Blocked Droid Core fallback · waiting for Standard' : 'Blocked Droid Core fallback') : settings.on ? `Waiting for ${tierLabel} limit${resetText}` : `Hit ${tierLabel} usage limit${resetText}`;
    manager.setLimitPause(info.id, { tier: paused.hitTier, reason: paused.reason, autoContinue: settings.on, ...(resetsAt != null ? { resetsAt } : {}), ...(paused.restoreModel ? { restoreModel: paused.restoreModel } : {}) }, activity, {
      hitAt: paused.hitAt,
      restoreEffort: paused.restoreEffort ?? undefined,
    });
    if (!notice) return;
    if (blocked) {
      const msg = settings.on ? `⏸️ Blocked ${info.name} from dropping down to Droid Core; waiting for Standard limits to restore` : `⏸️ Blocked ${info.name} from dropping down to Droid Core`;
      this.opts.toast(notice.floorId, msg, 'warn', info.id);
    } else if (settings.on) {
      const hint = resetsAt ? ` (resets in ${durationWords(Math.max(60_000, resetsAt - now))})` : '';
      this.opts.toast(notice.floorId, `⏳ ${info.name} hit ${tierLabel} usage limit${hint}; waiting to auto-continue`, 'warn', info.id);
    }
  }

  private readiness(key: string, manager: LimitWorkerManager, snap: LimitManagedWorker, paused: Pause) {
    const { info } = snap;
    const now = this.now();
    const factory = this.opts.factory();
    const available = (tier: FactoryModelTier, modelId: string) =>
      canResumeTier({ tier, modelId, factory, hitAt: paused.hitAt, parsedResetAt: paused.hitTier === tier ? (paused.parsedResetAt ?? undefined) : undefined, snapshot: paused.snapshot ?? undefined, now });
    return {
      key,
      id: info.id,
      now,
      ticket: paused.ticket,
      status: info.status,
      enabled: manager.canResume?.(info.id),
      settings: this.opts.settings(),
      asking: !!info.ask,
      current: this.model(this.screenModelId(snap.screenRows) ?? info.activeModel ?? info.model),
      active: hasActiveFactoryLimits(factory),
      standard: available('standard', paused.restoreModel ?? paused.pausedModel),
      core: available('core', paused.coreModel),
    };
  }
  private evaluateAll() {
    if (this.stopped) return;
    for (const [key, entry] of this.managers) {
      for (const snap of entry.manager.listSnapshots()) {
        const { info } = snap;
        const paused = this.engine.call<Pause | null>('pause', { key, id: info.id });
        if (!paused) continue;
        const effect = this.engine.call<Evaluation | null>('evaluate', this.readiness(key, entry.manager, snap, paused));
        if (effect?.clear) entry.manager.setLimitPause(info.id, undefined);
        if (effect?.show) this.publish(entry.manager, info, paused);
        if (effect?.tier) void this.resumeWorker(key, entry, snap, paused, effect.tier, effect.target);
      }
    }
    this.scheduleResetTimer();
  }
  private async resumeWorker(key: string, { manager, floorId }: ManagerEntry, snap: LimitManagedWorker, paused: Pause, tier: FactoryModelTier, target?: Evaluation['target']) {
    const { info } = snap;
    const ref = { key, id: info.id, ticket: paused.ticket };
    const failed = () => this.engine.call<boolean | null>('failed', { ...ref, now: this.now() });
    let switchedToName: string | undefined;
    try {
      if (target) {
        const name = (await this.opts.modelName(target.id)) ?? target.id;
        if (this.stopped || !this.opts.settings().on || !this.engine.call<boolean>('valid', ref)) {
          this.engine.call('cancel', ref);
          return;
        }
        const switched = await manager.switchModel(info.id, { id: target.id, name }, target.effort);
        if ('error' in switched) {
          if (failed() && !this.stopped) this.opts.toast(floorId, `⚠️ Could not switch ${info.name}${tier === 'standard' ? ' back' : ''} to ${name} before continuing: ${switched.error}`, 'warn', info.id);
          return;
        }
        switchedToName = name;
      }
      if (this.stopped || !this.engine.call<boolean>('valid', ref)) return;
      const effect = this.engine.call<{ clear?: boolean; send?: 'resume' | 'prompt' } | null>('confirm', { ...this.readiness(key, manager, snap, paused), tier, switched: !!target, target: target?.id });
      if (!effect) return;
      manager.setLimitPause(info.id, undefined);
      if (!effect.send) return;
      const error = manager[effect.send](info.id, 'continue');
      const retry = this.engine.call<Pause | null>('sent', { ...ref, error: !!error, now: this.now() });
      if (error) {
        if (retry) this.publish(manager, info, retry);
        this.opts.toast(floorId, `⚠️ Could not auto-continue ${info.name}: ${error}`, 'warn', info.id);
        return;
      }
      const tierLabel = tier === 'core' ? 'Droid Core' : 'Standard';
      const notice = switchedToName
        ? `▶️ ${tierLabel} limits restored — switched ${info.name}${tier === 'standard' ? ' back' : ''} to ${switchedToName} and sent “continue”`
        : `▶️ ${tierLabel} limits restored — sent “continue” to ${info.name}`;
      this.opts.toast(floorId, notice, 'info', info.id);
    } catch {
      failed();
    } finally {
      this.scheduleResetTimer();
    }
  }
  private scheduleResetTimer() {
    if (this.stopped) return;
    const now = this.now();
    const plan = this.engine.call<{ fireAt: number; delay: number } | null>('timer', { settings: this.opts.settings(), now, ...this.resets(this.opts.factory(), now) });
    if (plan && this.resetTimerTarget !== undefined && Math.abs(this.resetTimerTarget - plan.fireAt) < 1000) return;
    clearTimeout(this.resetTimer);
    this.resetTimerTarget = plan?.fireAt;
    if (!plan) {
      this.resetTimer = undefined;
      return;
    }
    this.resetTimer = setTimeout(() => {
      this.resetTimer = undefined;
      this.resetTimerTarget = undefined;
      if (!this.stopped) void this.opts.recheckLimits(true).finally(() => this.evaluateAll());
    }, plan.delay);
    this.resetTimer.unref?.();
  }
}
