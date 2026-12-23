import { GEMINI_DECISIONS_MODEL } from '../shared/gemini-decisions.js';
import { Engine } from './rust-engine.js';
import { requestProvider } from './provider-http.js';
const api = new Engine('provider', { kind: 'api' });
export type DecisionQuestion = { type: 'noul'; instructions: string; criteria?: { true_description: string; false_description: string } } | { type: 'choice'; instructions: string; criteria: Record<string, string> };
export type DecisionAnswer = { type: 'noul'; noul: number; confidence: number } | { type: 'choice'; choice: string; probabilities: Record<string, number>; confidence: number };
export type GeminiDecisionResult = { ok: true; answers: Record<string, DecisionAnswer>; blockedReason?: string; inputTokens: number; latencyMs: number };
export type GeminiDecisionFailure = { ok: false; status: number; error: string; keyRejected?: boolean };
export type GeminiDecisionResponse = GeminiDecisionResult | GeminiDecisionFailure;
export type FetchLike = typeof fetch;
export type CallGeminiDecisionsInit = { apiKey: string; input: string; questions: Record<string, DecisionQuestion>; fetchImpl?: FetchLike; timeoutMs?: number; signal?: AbortSignal; now?: () => number };
export function redactGeminiSecrets(text: string, extraSecrets: readonly (string | undefined)[] = []): string {
  return api.call('gemini.redact', { text, secrets: extraSecrets });
}
export async function callGeminiDecisions(init: CallGeminiDecisionsInit): Promise<GeminiDecisionResponse> {
  if (init.signal?.aborted) return { ok: false, status: 0, error: 'Cancelled.' };
  const { apiKey, input, questions, timeoutMs = 12000 } = init;
  return requestProvider('gemini', { apiKey, input, questions, timeoutMs, model: GEMINI_DECISIONS_MODEL }, init);
}
export async function probeGeminiKey(
  apiKey: string,
  opts: { fetchImpl?: FetchLike; timeoutMs?: number; signal?: AbortSignal; now?: () => number } = {},
): Promise<{ ok: true; latencyMs: number } | { ok: false; error: string; keyRejected?: boolean }> {
  const res = await callGeminiDecisions({ apiKey, input: 'Connection check: the service is ready.', questions: { ready: { type: 'noul', instructions: 'Does the connection check say the service is ready?' } }, ...opts });
  return api.call('gemini.probe', res);
}
export class GeminiDecisionsStore {
  private readonly state: Engine;
  constructor(dataDir: string) {
    this.state = new Engine('provider', { kind: 'gemini', dir: dataDir });
  }
  private read<T>(action: string, payload?: unknown) {
    return this.state.call<T | null>(`gemini.${action}`, payload) ?? undefined;
  }
  apiKey() {
    return this.read<string>('apiKey');
  }
  connected() {
    return this.state.call<boolean>('gemini.connected');
  }
  wakeFilterOn() {
    return this.state.call<boolean>('gemini.wakeFilterOn');
  }
  fingerprint() {
    return this.read<string>('fingerprint');
  }
  at() {
    return this.read<number>('at');
  }
  checkedAt() {
    return this.read<number>('checkedAt');
  }
  rejected() {
    return this.read<string>('rejected');
  }
  saveKey(key: string, by: string, now: number) {
    return this.read<string>('save', { key, by, now });
  }
  markChecked(now: number, rejected?: string) {
    this.read('checked', { now, rejected });
  }
  setWakeFilterOn(on: boolean) {
    return this.read<string>('toggle', on);
  }
  disconnect() {
    return this.read<string>('disconnect');
  }
}
