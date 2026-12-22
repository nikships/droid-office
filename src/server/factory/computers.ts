import { computerOf, emptyComputers, type FactoryComputer } from '../../shared/factory-computers.js';
import type { FactoryApi } from './api.js';
import { SliceFeature, type FeatureHost } from './feature.js';
export class ComputersFeature extends SliceFeature<'computers'> {
  readonly interval = 60_000;
  readonly fastInterval = 15_000;
  private now: () => number;
  constructor(host: FeatureHost, now: () => number = Date.now) {
    super('computers', host, emptyComputers);
    this.now = now;
  }
  busy = (): boolean => [...this.slice.items, ...this.slice.instances].some((c) => c.status === 'provisioning');
  async poll(api: FactoryApi): Promise<void> {
    const list = await api.get<{ computers?: unknown[] }>('/computers', { includeUnlisted: true });
    const all = (Array.isArray(list?.computers) ? list.computers : []).map(computerOf).filter((c): c is FactoryComputer => !!c);
    this.set({ items: all.filter((c) => !c.unlisted), instances: all.filter((c) => c.unlisted), fetchedAt: this.now(), error: undefined });
  }
  track(c: FactoryComputer) {
    const key = c.unlisted ? 'instances' : 'items';
    const list = this.slice[key];
    const next = list.some((x) => x.id === c.id) ? list.map((x) => (x.id === c.id ? { ...x, ...c } : x)) : [...list, c];
    this.set({
      items: key === 'items' ? next : this.slice.items.filter((x) => x.id !== c.id),
      instances: key === 'instances' ? next : this.slice.instances.filter((x) => x.id !== c.id),
    });
  }
  forget(id: string) {
    this.set({ items: this.slice.items.filter((x) => x.id !== id), instances: this.slice.instances.filter((x) => x.id !== id) });
  }
}
