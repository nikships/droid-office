import { Engine } from './rust-engine.js';
export class HiddenModels {
  private readonly catalog: Engine;
  constructor(dataDir: string) {
    this.catalog = new Engine('catalog', { dataDir, kind: 'hidden' });
  }
  state(): string[] {
    return this.catalog.call('hidden');
  }
  hideNative(): boolean {
    return this.catalog.call('native');
  }
  set(id: unknown, hidden: unknown): string | undefined {
    return this.catalog.call<string | null>('hide', { id, hidden }) ?? undefined;
  }
  setHideNative(hidden: unknown): string | undefined {
    return this.catalog.call<string | null>('hideNative', { hidden }) ?? undefined;
  }
}
