import { Engine } from './rust-engine.js';
export type FloorActivityInfo = { lastVisitedAt?: number; lastWorkerAt?: number; hires: number };
const SAVE_DELAY_MS = 2_000;
export class FloorActivity {
  private readonly state: Engine;
  private timer?: NodeJS.Timeout;
  constructor(
    dataDir: string,
    private now: () => number = Date.now,
  ) {
    this.state = new Engine('floor', { service: 'activity', dataDir });
  }
  info(floor: string): FloorActivityInfo {
    return this.state.call('info', { floor });
  }
  visited(floor: string) {
    this.state.call('visited', { floor, now: this.now() });
    this.saveSoon();
  }
  observe(floor: string, workerIds: readonly string[]): boolean {
    const changed = this.state.call<boolean>('observe', { floor, workerIds, now: this.now() });
    if (changed) this.saveSoon();
    return changed;
  }
  forget(floor: string) {
    if (this.state.call<boolean>('forget', { floor })) this.saveSoon();
  }
  flush() {
    if (!this.timer) return;
    clearTimeout(this.timer);
    this.timer = undefined;
    try {
      this.state.call('save');
    } catch (err) {
      console.error(`droid-office: couldn't save floor activity: ${(err as Error).message}`);
    }
  }
  private saveSoon() {
    this.timer ??= setTimeout(() => this.flush(), SAVE_DELAY_MS).unref();
  }
}
