import type { FactoryState } from '../../shared/factory.js';
import { Engine } from '../rust-engine.js';
import { emptyLimits, factoryModelTier, factoryOverageWords, type FactoryLimitsState, type FactoryModelTier, type FactoryModelAvailability } from '../../shared/factory-limits.js';
import type { FactoryApi } from './api.js';
import { HttpError, SliceFeature, badRequest, type FactoryRoute, type FeatureHost } from './feature.js';
export const LIMITS_RECHECK_MS = 10_000;
export type LimitsOptions = { hostedWorkers?: () => boolean; now?: () => number; onLimits?: (limits: FactoryLimitsState) => void };

export * from '../../shared/factory-limits.js';
const engine = new Engine('factory');
type Model = Parameters<typeof factoryModelTier>[0];
function decision(factory: FactoryState, model: Model, now: number) {
  const { connection, limits } = factory;
  return { connected: connection.connected, rejected: !!connection.rejected, limits, tier: factoryModelTier(model), hint: limits ? factoryOverageWords(limits) : '', now };
}
export function factoryModelAvailability(factory: FactoryState, model: Model, now: number): FactoryModelAvailability | undefined {
  return engine.call<FactoryModelAvailability | null>('limits.availability', decision(factory, model, now)) ?? undefined;
}
export function factoryModelGate(factory: FactoryState, model: Model, now: number): string | undefined {
  return engine.call<string | null>('limits.gate', decision(factory, model, now)) ?? undefined;
}
export function factoryWindows(limits: FactoryLimitsState, tier: FactoryModelTier): { name: string; usedPercent: number; resetsAt: number | null }[] {
  return engine.call('limits.windows', { limits, tier });
}
export function limitsOf(v: unknown, now: number): FactoryLimitsState {
  // JSON normally turns NaN and Infinity into null, a valid billing value.
  const raw = v === undefined ? null : JSON.parse(JSON.stringify(v, (_, x) => (typeof x === 'number' && !Number.isFinite(x) ? 'invalid' : x)));
  return engine.call('limits.read', { raw, now });
}
export class LimitsFeature extends SliceFeature<'limits'> {
  readonly interval = 60_000;
  readonly fastInterval = 20_000;
  private generation = 0;
  private opts: LimitsOptions;
  readonly routes: readonly FactoryRoute[] = [
    {
      method: 'POST',
      path: '/overage',
      handle: async ({ api, json }) => {
        if (!engine.call<boolean>('limits.manage', this.slice)) throw new HttpError(403, 'Only a Factory organization owner or manager can change overage preferences.');
        const pref = (await json<{ overagePreference?: unknown } | null>())?.overagePreference;
        if (!engine.call<boolean>('limits.preference', pref)) throw badRequest('overagePreference must be droidCore or extraUsage');
        return await api.setOveragePreference(pref as 'droidCore' | 'extraUsage'), this.host.pollSoon(), { ok: true };
      },
    },
  ];
  constructor(host: FeatureHost, opts: LimitsOptions = {}) {
    super('limits', host, emptyLimits);
    this.opts = opts;
  }
  busy = (): boolean => this.opts.hostedWorkers?.() ?? false;
  async poll(api: FactoryApi): Promise<void> {
    const gen = this.generation;
    const raw = await api.limits();
    if (gen === this.generation) {
      const next = limitsOf(raw, (this.opts.now ?? Date.now)());
      void (this.set(next), this.opts.onLimits?.(next));
    }
  }
  override reset() {
    this.generation++;
    super.reset();
  }
}
