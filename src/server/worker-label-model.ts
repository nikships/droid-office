import { native } from './rust-engine.js';
import { fileURLToPath } from 'node:url';
import type { WorkerTask } from '../shared/protocol.js';
import { parseLabelEndpointUrl, type WorkerLabelSettings } from '../shared/worker-labels.js';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { LabelReply } from './worker-label-droid.js';
export type LabelInput = { text: string; previousSubject?: string };
export class LabelModelError extends Error {}
type Binding = {
  label(action: string, payload: string): string;
  LabelJob: new (payload: string, done: (result: string) => void) => { cancel(): void };
};
const binding = native<Binding>();
function label<T>(action: string, payload: unknown): T {
  try {
    return JSON.parse(binding.label(action, JSON.stringify(payload ?? null))) as T;
  } catch (error) {
    throw new LabelModelError((error as Error).message);
  }
}
export const parseLabel = (text: string) => label<WorkerTask>('parse', text);
export const labelValue = (value: unknown) => label<WorkerTask>('value', value);
export const extractCompletionLabel = (raw: string) => label<WorkerTask>('extract', raw);
export const labelEnvironment = (base: NodeJS.ProcessEnv, home: string, key: string) => label<Record<string, string>>('environment', { base, home, key });
function abortable<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return void work.catch(() => {}), Promise.reject(new LabelModelError('Worker label generation was cancelled or timed out.'));
  return new Promise((resolve, reject) => {
    const abort = () => reject(new LabelModelError('Worker label generation was cancelled or timed out.'));
    void (signal.addEventListener('abort', abort, { once: true }), work.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort)));
  });
}
export type LabelModelOptions = {
  droid: () => string | null;
  key: () => string | undefined;
  endpointApiKey?: (settings: WorkerLabelSettings) => string | undefined;
  fetch?: typeof globalThis.fetch;
  system: () => string;
  settingsPath?: string;
};
type EndpointRequest = { headers: Record<string, string>; body: string; maxBytes: number; overflow: string };
async function readBoundedText(res: Response, signal: AbortSignal, request: EndpointRequest): Promise<string> {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  const onAbort = () => void reader.cancel().catch(() => {});
  signal.addEventListener('abort', onAbort, { once: true });
  try {
    while (true) {
      const { done, value } = await abortable(reader.read(), signal);
      if (done) break;
      if (!value) continue;
      bytes += value.byteLength;
      if (bytes > request.maxBytes) {
        await reader.cancel().catch(() => {});
        throw new LabelModelError(request.overflow);
      }
      chunks.push(value);
    }
    return Buffer.concat(chunks).toString('utf8');
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
}
export async function openAiLabel(
  input: LabelInput,
  settings: WorkerLabelSettings,
  apiKey: string | undefined,
  system: string,
  cancelled: AbortSignal,
  timeoutMs = 45_000,
  fetchImpl: typeof globalThis.fetch = globalThis.fetch,
): Promise<WorkerTask> {
  const resolved = parseLabelEndpointUrl(settings.baseUrl);
  if ('error' in resolved) throw new LabelModelError(resolved.error);
  const signal = AbortSignal.any([cancelled, AbortSignal.timeout(timeoutMs)]);
  if (signal.aborted) throw new LabelModelError('Worker label generation was cancelled or timed out.');
  const request = label<EndpointRequest>('request', { input, settings, apiKey, system });
  let res: Response;
  try {
    res = await fetchImpl(resolved.completionsUrl, { method: 'POST', headers: request.headers, body: request.body, redirect: 'error', signal });
  } catch (error) {
    if (error instanceof LabelModelError) throw error;
    if (signal.aborted) throw new LabelModelError('Worker label generation was cancelled or timed out.');
    const detail = `${String(error)} ${String((error as { cause?: unknown })?.cause ?? '')}`;
    if (/redirect/i.test(detail)) throw new LabelModelError('The label endpoint returned a redirect. Enter the final endpoint URL directly.');
    throw new LabelModelError(`Could not reach the label endpoint (${resolved.host}). Check that the server is running and the URL is right.`);
  }
  if (!res.ok) {
    await res.body?.cancel().catch(() => {});
    return label<never>('status', { status: res.status, hasKey: !!apiKey, hasEffort: !!settings.endpointEffort });
  }
  let rawText: string;
  try {
    rawText = await readBoundedText(res, signal, request);
  } catch (error) {
    if (error instanceof LabelModelError) throw error;
    throw new LabelModelError(signal.aborted ? 'Worker label generation was cancelled or timed out.' : 'Failed while reading the label endpoint response.');
  }
  return label<WorkerTask>('response', rawText);
}
export class WorkerLabelModel {
  constructor(private options: LabelModelOptions) {}
  async generate(input: LabelInput, settings: WorkerLabelSettings, cancelled: AbortSignal): Promise<WorkerTask> {
    if (settings.implementation === 'openai') return openAiLabel(input, settings, this.options.endpointApiKey?.(settings), this.options.system(), cancelled, 45_000, this.options.fetch);
    if (cancelled.aborted) throw new LabelModelError('Worker label generation was cancelled or timed out.');
    const ts = import.meta.url.endsWith('.ts');
    const payload = JSON.stringify({
      input,
      settings,
      system: this.options.system(),
      droid: this.options.droid(),
      key: this.options.key(),
      node: process.execPath,
      entry: fileURLToPath(new URL(ts ? './worker-label-droid.ts' : './worker-label-droid.js', import.meta.url)),
      loader: ts ? import.meta.resolve('tsx') : undefined,
      settingsPath: this.options.settingsPath ?? join(homedir(), '.factory', 'settings.json'),
    });
    return new Promise((resolve, reject) => {
      const abort = () => job.cancel();
      const job = new binding.LabelJob(payload, (raw) => {
        cancelled.removeEventListener('abort', abort);
        const reply = JSON.parse(raw) as LabelReply;
        if (cancelled.aborted) reject(new LabelModelError('Worker label generation was cancelled or timed out.'));
        else if ('error' in reply) reject(new LabelModelError(reply.error));
        else resolve(reply.task);
      });
      cancelled.addEventListener('abort', abort, { once: true });
      if (cancelled.aborted) abort();
    });
  }
}
