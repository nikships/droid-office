import { Engine } from '../rust-engine.js';
import { LOG_MAX, type TeamEvent } from './types.js';

// Board and roster rendering may inspect the same log once per teammate.
// Invalidate their read-only snapshot whenever the Rust journal changes.
export class TeamJournal {
  private readonly engine: Engine;
  private snapshot?: TeamEvent[];
  constructor(file: string) {
    this.engine = new Engine('workers', { kind: 'team', file, max: LOG_MAX });
  }
  get log(): TeamEvent[] {
    return (this.snapshot ??= this.read<TeamEvent[]>('log'));
  }
  read<T>(action: string, payload?: unknown): T {
    return this.engine.call<T>(action, payload);
  }
  change<T>(action: string, payload?: unknown): T {
    this.snapshot = undefined;
    return this.engine.call<T>(action, payload);
  }
}
