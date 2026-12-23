import { Engine, execute } from '../rust-engine.js';
export type ControlFile = { api: number; port: number; token: string; version?: string; pid?: number };
export type RawConnecting = { started_at?: string | null; user_code?: string | null; verification_uri?: string | null; error?: string | null };
export type RawAccount = { id: string; label?: string; expired?: boolean; disabled?: boolean };
export type RawProvider = { key: string; name?: string; enabled?: boolean; connect?: string; accounts?: RawAccount[]; connecting?: RawConnecting | null };
export type RawStatus = { api?: number; version?: string; backend?: { running?: boolean }; providers?: RawProvider[]; factory?: { installed?: number; available?: number; stale?: boolean } };
export type RawAvailability = { state: 'ok' } | { state: 'exhausted'; until?: string | null; window?: string; account?: string | null } | { state: 'signed-out' } | { state: 'disabled' } | { state: 'unknown' };
export type RawModel = { id: string; name?: string; provider?: string; availability?: RawAvailability };
export type RawModels = { generated_at?: string; models?: RawModel[] };
export type RawUsage = {
  generated_at?: string;
  accounts?: {
    id?: string;
    account?: string | null;
    provider?: string;
    as_of?: string;
    error?: string | null;
    windows?: { name?: string; used_percent?: number; remaining_percent?: number; resets_at?: string | null; resets_in_seconds?: number | null }[];
  }[];
};
export type ControlErrorKind = 'no-file' | 'refused' | 'timeout' | 'unauthorized' | 'no-api' | 'http' | 'bad';
export class ControlError extends Error {
  constructor(
    readonly kind: ControlErrorKind,
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'ControlError';
  }
}
export type ControlOptions = { home: string; fetchImpl?: typeof fetch };
export type ControlClient = {
  file(): Promise<ControlFile | undefined>;
  status(): Promise<RawStatus>;
  models(): Promise<RawModels>;
  usage(): Promise<RawUsage>;
  connect(provider: string): Promise<{ connecting?: RawConnecting }>;
  cancelConnect(provider: string): Promise<void>;
  removeAccount(provider: string, account: string): Promise<RawStatus>;
  setProvider(provider: string, enabled: boolean): Promise<RawStatus>;
  factoryModels(): Promise<{ installed?: number; backup?: string | null }>;
  open(): Promise<void>;
};
const scrub = (text: string, secret: string | undefined): string => (secret ? text.split(secret).join('…') : text);
function networkError(err: unknown, timeoutMs: number, token: string | undefined): ControlError {
  const e = err as { name?: string; code?: string; cause?: { code?: string }; message?: string };
  const code = e?.cause?.code ?? e?.code;
  if (e?.name === 'TimeoutError' || e?.name === 'AbortError') return new ControlError('timeout', `DroidProxy didn't answer in ${timeoutMs / 1000} s`);
  if (code === 'ECONNREFUSED' || code === 'ECONNRESET' || code === 'EHOSTUNREACH') return new ControlError('refused', "DroidProxy isn't running");
  return new ControlError('refused', `Couldn't reach DroidProxy (${scrub(String(code ?? e?.message ?? err), token)})`);
}
type Plan = { url: string; method: string; headers: Record<string, string>; body?: string; timeout: number; retry: boolean };
type Result<T> = { data: T } | { error: { message: string; kind: ControlErrorKind; status?: number } } | { plan: Plan };
export function controlClient({ home, fetchImpl }: ControlOptions): ControlClient {
  const engine = new Engine('usage');
  async function call<T>(route: string, body: unknown = {}): Promise<T> {
    const request = { home, route, body, injected: !!fetchImpl };
    let result = fetchImpl ? engine.call<Result<T>>('control', request) : await execute<Result<T>>('usage', {}, 'control', request);
    // An injected transport (e.g. a test proxy) still uses Rust's routing,
    // response validation and single retry on token rotation.
    while ('plan' in result && fetchImpl) {
      const { url, headers, method, body, timeout, retry }: Plan = result.plan;
      const token = headers.authorization?.slice(7);
      let status: number;
      let text: string;
      try {
        const res = await fetchImpl(url, { headers, method, body, signal: AbortSignal.timeout(timeout), redirect: 'error' });
        status = res.status;
        text = await res.text();
      } catch (err) {
        throw networkError(err, timeout, token);
      }
      result = engine.call<Result<T>>('control', { ...request, response: { token, retry, status, body: text } });
    }
    if ('error' in result) throw new ControlError(result.error.kind, result.error.message, result.error.status);
    if ('plan' in result) throw new ControlError('bad', 'Missing DroidProxy transport');
    return result.data;
  }
  return {
    file: async () => engine.call<ControlFile | null>('control.file', { home }) ?? undefined,
    status: () => call('/status'),
    models: () => call('/models'),
    usage: () => call('/usage'),
    connect: (provider) => call('/connect', { provider }),
    async cancelConnect(provider) {
      await call('/connect/cancel', { provider });
    },
    removeAccount: (provider, account) => call('/accounts/remove', { provider, account }),
    setProvider: (provider, enabled) => call('/providers', { provider, enabled }),
    factoryModels: () => call('/factory-models'),
    async open() {
      await call('/open');
    },
  };
}
