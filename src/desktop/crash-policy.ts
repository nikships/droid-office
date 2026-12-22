export const CRASH_WINDOW_MS = 60_000;
export type CrashAction = 'ignore' | 'reload' | 'dialog';
export class CrashPolicy {
  private crashes: number[] = [];
  onGone(reason: string, now: number, quitting: boolean): CrashAction {
    if (reason === 'clean-exit' || (reason === 'killed' && quitting)) return 'ignore';
    return (this.crashes = this.crashes.filter((at) => now - at < CRASH_WINDOW_MS)), this.crashes.push(now), this.crashes.length >= 2 ? 'dialog' : 'reload';
  }
  reset() {
    this.crashes = [];
  }
}
