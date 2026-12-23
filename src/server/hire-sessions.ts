import type { HireSession } from '../shared/hire-session.js';
import type { WorkerInfo } from '../shared/protocol.js';
import { DROID_SESSIONS_DIR } from './droid-session.js';
import { SessionIndex } from './rust-engine.js';
import { NAMES } from './worker-runtime/contracts.js';
type Query = {
  cwd?: string;
  alias?: string;
  q: string;
  offset: number;
  limit: number;
  recent?: boolean;
  library?: boolean;
  crew?: boolean;
  workers?: ReadonlyMap<string, Pick<WorkerInfo, 'task' | 'lead'>>;
};
type Page = {
  sessions: HireSession[];
  more: boolean;
  total?: number;
  matching?: number;
  folders?: { cwd: string; count: number; onFloor?: boolean }[];
  allCount?: number;
};

export class HireSessions {
  private readonly index: SessionIndex;
  constructor(root = DROID_SESSIONS_DIR) {
    this.index = new SessionIndex({ root, names: NAMES });
  }
  async resolve(id: string): Promise<HireSession | undefined> {
    return (await this.index.query<HireSession | null>('resolve', id)) ?? undefined;
  }
  list({ workers, ...query }: Query): Promise<Page> {
    return this.index.query('list', { ...query, workers: workers && Object.fromEntries(Array.from(workers, ([id, w]) => [id, { lead: !!w.lead, summary: w.task?.summary }])) });
  }
}
export const hireSessions = new HireSessions();
export async function resolveHireSession(id: string): Promise<HireSession | undefined> {
  return hireSessions.resolve(id);
}
