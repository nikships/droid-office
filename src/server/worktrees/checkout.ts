import { Engine, execute } from '../rust-engine.js';
import type { Freshened, WorktreeStart } from './types.js';

type Revision = { commit: string; branch?: string };
export abstract class FloorCheckout {
  private fetching = new Map<string, Promise<void>>();
  readonly ceiling?: string;
  protected readonly engine: Engine;
  constructor(
    protected dir: string,
    private plain = false,
  ) {
    this.engine = new Engine('checkout', { dir, plain });
    this.ceiling = this.optional('ceiling');
  }
  protected optional<T>(action: string, payload?: unknown): T | undefined {
    return this.engine.call<T | null>(action, payload) ?? undefined;
  }
  protected run<T>(action: string, payload?: unknown): Promise<T> {
    return execute('checkout', { dir: this.dir, plain: this.plain }, action, payload);
  }
  baseBranch(): string | undefined {
    return this.defaultBranch();
  }
  defaultBranch(): string | undefined {
    return this.optional('defaultBranch');
  }
  currentBranch(): string | undefined {
    return this.optional('currentBranch');
  }
  commonDir(): string | undefined {
    return this.optional('commonDir');
  }
  startOf(start: WorktreeStart): { base: string; from?: string; note?: string; existingHeads?: string[] } {
    return this.engine.call('startOf', start);
  }
  resolve(ref: string, cwd = this.dir): Revision | undefined {
    return this.optional('resolve', { ref, cwd });
  }
  caughtUp(at: Revision): Revision {
    return this.engine.call('caughtUp', at);
  }
  delivered(pulls: readonly { state: string; headRefName: string; headRefOid?: string }[]): boolean {
    return this.engine.call('delivered', pulls);
  }
  freshen(busy: string[] = [], parked: string[] = [], main = this.baseBranch()): Freshened {
    return this.engine.call('freshen', { busy, parked, main });
  }
  async pushedBranch(candidates: (string | undefined)[], not: string): Promise<string | undefined> {
    return (await this.run<string | null>('pushedBranch', { candidates, not })) ?? undefined;
  }
  fetch(start: 'main' | 'checkout' = 'checkout'): Promise<void> | undefined {
    return this.fetchBranch({ start });
  }
  fetchRef(ref: string, cwd = this.dir): Promise<void> | undefined {
    return this.fetchBranch({ ref, cwd });
  }
  refresh(branch: string): Promise<void> | undefined {
    return this.fetchBranch({ refresh: branch });
  }
  private fetchBranch(request: object): Promise<void> | undefined {
    const branch = this.optional<string>('prepareFetch', { ...request, now: Date.now() });
    if (!branch) return;
    const pending = this.fetching.get(branch);
    if (pending) return pending;
    const promise = this.run<string | null>('fetch', { branch })
      .then((error) => {
        const warning = this.optional<string>('finishFetch', { branch, error, now: Date.now() });
        if (warning) console.warn(warning);
      })
      .finally(() => this.fetching.delete(branch));
    this.fetching.set(branch, promise);
    return promise;
  }
}
