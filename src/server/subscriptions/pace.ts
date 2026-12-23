import type { SubscriptionProvider, SubscriptionProviderKey, UsagePace } from '../../shared/subscriptions.js';
import { Engine } from '../rust-engine.js';
export const PACE_HISTORY_MS = 7 * 24 * 60 * 60_000;
export const PACE_MIN_HOURS = 0.5;
export type BusyWorker = { provider: SubscriptionProviderKey; model: string };
export type PaceInterval = { provider: SubscriptionProviderKey; from: number; to: number; busy: Record<string, number>; used: Record<string, number> };
export class UsagePaceTracker {
  private readonly engine: Engine;
  revision = 0;
  constructor(file?: string) {
    this.engine = new Engine('usage', { pace: file });
  }
  observe(busy: readonly BusyWorker[], at: number): void {
    this.engine.call('observe', { busy, at });
  }
  sample(providers: readonly SubscriptionProvider[], at: number): void {
    this.revision = this.engine.call('sample', { providers, at });
  }
  estimate(provider: SubscriptionProvider, model: string | undefined, at: number): UsagePace | undefined {
    return this.engine.call<UsagePace | null>('estimate', { provider, model, at }) ?? undefined;
  }
}
