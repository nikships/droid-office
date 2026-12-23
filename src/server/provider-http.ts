import { Engine, execute } from './rust-engine.js';

type RequestPlan = { url: string; method: 'GET' | 'POST'; headers: Record<string, string>; body?: string; timeoutMs: number; limit: number };
type ClientOptions = { fetchImpl?: typeof fetch; signal?: AbortSignal; now?: () => number };
const api = new Engine('provider', { kind: 'api' });

async function bounded(res: Response, limit: number) {
  if (Number(res.headers.get('content-length')) > limit) {
    await res.body?.cancel().catch(() => {});
    return { oversize: true };
  }
  const reader = res.body?.getReader();
  if (!reader) {
    const raw = await res.text();
    return Buffer.byteLength(raw) > limit ? { oversize: true } : { raw };
  }
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return { raw: Buffer.concat(chunks).toString('utf8') };
      length += value.byteLength;
      if (length > limit) {
        await reader.cancel().catch(() => {});
        return { oversize: true };
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
}

// ureq has a bounded global timeout but no JS AbortSignal or Node-specific
// dispatcher. Preserve those contracts through fetch when explicitly in use.
const initialFetch = globalThis.fetch;
const useHost = (opts: ClientOptions) =>
  Boolean(
    opts.fetchImpl ||
      opts.signal ||
      globalThis.fetch !== initialFetch ||
      process.env.NODE_USE_ENV_PROXY === '1' ||
      process.env.NODE_EXTRA_CA_CERTS ||
      process.execArgv.includes('--use-env-proxy') ||
      process.env.NODE_OPTIONS?.split(/\s+/).includes('--use-env-proxy'),
  );
export async function requestProvider<T>(provider: 'jira' | 'gemini', payload: Record<string, unknown>, opts: ClientOptions): Promise<T> {
  if (!useHost(opts)) return execute<T>('provider', { kind: 'api' }, `${provider}.send`, payload);
  const req = api.call<RequestPlan | { error: string }>(`${provider}.prepare`, payload);
  if ('error' in req) return req as T;
  const timeout = AbortSignal.timeout(req.timeoutMs);
  const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;
  const now = opts.now ?? Date.now;
  const started = now();
  let response: Record<string, unknown>;
  try {
    signal.throwIfAborted();
    const res = await (opts.fetchImpl ?? fetch)(req.url, { method: req.method, headers: req.headers, body: req.body, redirect: 'error', signal });
    response = { status: res.status, retryAfter: Number(res.headers.get('retry-after')), latencyMs: Math.max(0, now() - started), ...(await bounded(res, req.limit)) };
    signal.throwIfAborted();
  } catch (err) {
    const e = err as Error & { cause?: { code?: string } };
    response = { cancelled: opts.signal?.aborted, timeout: timeout.aborted || e?.name === 'TimeoutError', error: e?.cause?.code ?? e?.message ?? 'Request failed' };
  }
  return api.call<T>(`${provider}.complete`, provider === 'jira' ? { ...payload, response } : { apiKey: payload.apiKey, ...response });
}
