import { buildRunning, emptyEnvironments, environmentOf, type FactoryEnvironment } from '../../shared/factory-environments.js';
import type { FactoryApi } from './api.js';
import { SliceFeature, type FeatureHost } from './feature.js';
export class EnvironmentsFeature extends SliceFeature<'environments'> {
  readonly interval = 5 * 60_000;
  readonly fastInterval = 20_000;
  private now: () => number;
  constructor(host: FeatureHost, now: () => number = Date.now) {
    super('environments', host, emptyEnvironments);
    this.now = now;
  }
  busy = (): boolean => this.slice.items.some((e) => buildRunning(e.latestBuild));
  async poll(api: FactoryApi): Promise<void> {
    const list = await api.get<{ environments?: unknown[] }>('/environments');
    const items = (Array.isArray(list?.environments) ? list.environments : []).map(environmentOf).filter((e): e is FactoryEnvironment => !!e);
    this.set({ items, fetchedAt: this.now(), error: undefined });
  }
}
