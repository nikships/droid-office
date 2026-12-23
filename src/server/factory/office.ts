import path from 'node:path';
import { FACTORY_GROUPS, FACTORY_KEYS_URL, type FactoryAccount, type FactoryCapability, type FactoryConnection, type FactoryGroup } from '../../shared/factory.js';
import { Engine } from '../rust-engine.js';
import { FACTORY_API, FactoryApi, FactoryError } from './api.js';
type Identity = { account?: FactoryAccount; members?: number; membersMore?: boolean };
type Found = { reason?: string; users?: unknown[]; usersMore?: boolean };
export type FactoryOfficeOptions = { fetchImpl?: typeof fetch; base?: string; onChange?: () => void; now?: () => number };
const PROBES: Record<FactoryGroup, (api: FactoryApi) => Promise<Found>> = {
  computers: async (api) => {
    const ps = ((await api.providers())?.providers ?? []).filter((p): p is string => typeof p === 'string');
    return { reason: ps.length ? `Can make ${ps.join(', ')} computers` : undefined };
  },
  environments: async (api) => {
    const r = await api.get<{ environments?: unknown[] }>('/environments');
    const n = Array.isArray(r?.environments) ? r.environments.length : 0;
    return { reason: n ? `${n} ${n === 1 ? 'Environment' : 'Environments'}` : 'No Environments yet' };
  },
  sessions: async (api) => (await api.sessions(1), {}),
  ci: async (api) => {
    const c = (await api.ciOwners())?.integration?.connected;
    return { reason: c === false ? 'GitHub isn’t connected to Factory yet' : c ? 'GitHub connected' : undefined };
  },
  organization: async (api) => {
    const r = await api.users();
    const users = Array.isArray(r?.users) ? r.users : [];
    return { reason: `${users.length}${r?.pagination?.hasMore ? '+' : ''} ${users.length === 1 ? 'member' : 'members'}`, users, usersMore: !!r?.pagination?.hasMore };
  },
  serviceAccounts: async (api) => (await api.serviceAccounts(), {}),
};

const helpers = new Engine('factory');
export function capabilityFromError(group: FactoryGroup, err: unknown, at: number): FactoryCapability {
  const e = err instanceof FactoryError ? err : new FactoryError((err as Error)?.message ?? 'Something went wrong', 0);
  return helpers.call('connection.failure', { group, at, status: e.status, detail: e.detail, message: e.message });
}
export function accountOf(users: unknown[], computers: unknown[]): FactoryAccount | undefined {
  return helpers.call<FactoryAccount | null>('connection.account', { users, computers }) ?? undefined;
}
export class FactoryOffice {
  readonly file: string;
  private readonly engine: Engine;
  private api?: FactoryApi;
  private checkRun?: Promise<void>;
  private readonly now: () => number;
  constructor(
    dataDir: string,
    private opts: FactoryOfficeOptions = {},
  ) {
    this.file = path.join(dataDir, 'factory.json');
    this.now = opts.now ?? Date.now;
    this.engine = new Engine('factory', { file: this.file, groups: FACTORY_GROUPS.map((g) => g.id), url: FACTORY_KEYS_URL, now: this.now() });
    const key = this.engine.call<string | null>('connection.key', { restore: true });
    if (key) this.api = this.makeApi(key);
  }
  set onChange(fn: (() => void) | undefined) {
    this.opts.onChange = fn;
  }
  connection(): FactoryConnection {
    return this.engine.call('connection.state');
  }
  client = (): FactoryApi | undefined => (this.engine.call<boolean>('connection.ready') ? this.api : undefined);
  key = (): string | undefined => this.engine.call<string | null>('connection.key') ?? undefined;
  private makeApi = (key: string) => new FactoryApi(key, this.opts.fetchImpl ?? fetch, this.opts.base ?? FACTORY_API);
  async connect(raw: string, by: string): Promise<string | undefined> {
    const key = raw.trim();
    const start = this.engine.call<{ attempt: number } | { error: string }>('connection.begin', { key });
    if ('error' in start) return start.error;
    const api = this.makeApi(key);
    const { fast, sessions } = this.probe(api);
    const found = await fast;
    const result = this.engine.call<{ generation: number } | { error: string }>('connection.connect', { ...start, ...found, key, by, at: this.now() });
    if ('error' in result) return result.error;
    this.api = api;
    this.opts.onChange?.();
    void this.landSessions(result.generation, sessions);
    return undefined;
  }
  check(): Promise<void> {
    if (!this.api) return Promise.resolve();
    if (this.checkRun) return this.checkRun;
    const generation = this.engine.call<number>('connection.check');
    const { fast, sessions } = this.probe(this.api, (cap) => {
      if (cap.group !== 'sessions' && this.engine.call<boolean>('connection.land', { generation, cap })) this.opts.onChange?.();
    });
    const run = fast
      .then(async (found) => {
        if (!this.engine.call('connection.checked', { ...found, generation, at: this.now() })) return;
        this.opts.onChange?.();
        await this.landSessions(generation, sessions);
      })
      .finally(() => {
        if (this.checkRun === run) this.checkRun = undefined;
      });
    this.checkRun = run;
    this.opts.onChange?.();
    return run;
  }
  rejected(err: FactoryError) {
    if (!this.engine.call<boolean>('connection.reject', { reason: err.detail || err.title || 'it answered 401' })) return;
    console.error('droid-office: Factory rejected the office’s API key; Factory features stop until it’s checked again or replaced in Settings');
    this.opts.onChange?.();
  }
  disconnect() {
    this.engine.call('connection.disconnect');
    this.api = undefined;
    this.checkRun = undefined;
    this.opts.onChange?.();
  }
  private probe(api: FactoryApi, answered?: (cap: FactoryCapability) => void) {
    const one = async (group: FactoryGroup): Promise<{ cap: FactoryCapability; found?: Found }> => {
      let out: { cap: FactoryCapability; found?: Found };
      try {
        const found = await PROBES[group](api);
        out = { cap: { group, status: 'ok', httpStatus: 200, checkedAt: this.now(), ...(found.reason ? { reason: found.reason } : {}) }, found };
      } catch (err) {
        out = { cap: capabilityFromError(group, err, this.now()) };
      }
      return answered?.(out.cap), out;
    };
    const quick = FACTORY_GROUPS.filter((g) => g.id !== 'sessions').map((g) => one(g.id));
    const fast = Promise.all([Promise.all(quick), api.computers().catch(() => undefined)]).then(([results, list]) => {
      const org = results.find((r) => r.cap.group === 'organization')?.found;
      const who: Identity = {};
      if (org?.users) {
        const account = accountOf(org.users, Array.isArray(list?.computers) ? list.computers : []);
        if (account) who.account = account;
        void ((who.members = org.users.length), (who.membersMore = org.usersMore || undefined));
      }
      return { capabilities: results.map((r) => r.cap), who };
    });
    return { fast, sessions: one('sessions').then((r) => r.cap) };
  }

  private async landSessions(generation: number, sessions: Promise<FactoryCapability>) {
    const cap = await sessions;
    if (this.engine.call<boolean>('connection.land', { generation, cap })) this.opts.onChange?.();
  }
}
