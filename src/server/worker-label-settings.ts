import { parseLabelEndpointUrl, WORKER_LABEL_DEFAULTS, type WorkerLabelSettings } from '../shared/worker-labels.js';
import { Engine } from './rust-engine.js';
export type ResolvedWorkerLabelSettings = { settings: WorkerLabelSettings; apiKey?: string };
type Result = ResolvedWorkerLabelSettings | { error: string };
const labels = new Engine('labels');
function request(value: unknown) {
  const v = value as Partial<WorkerLabelSettings> | null;
  return { value, endpoint: v?.implementation === 'openai' ? parseLabelEndpointUrl(v.baseUrl) : undefined };
}
export function resolveLabelSettings(value: unknown, previous?: ResolvedWorkerLabelSettings): Result {
  return labels.call('resolve', { ...request(value), previous });
}
export function labelSettings(value: unknown): WorkerLabelSettings | undefined {
  const resolved = resolveLabelSettings(value);
  return 'error' in resolved ? undefined : resolved.settings;
}
export class WorkerLabelPreferences {
  private readonly labels: Engine;
  constructor(dataDir: string) {
    this.labels = new Engine('labels', { dataDir, defaults: WORKER_LABEL_DEFAULTS });
    this.labels.call('load', parseLabelEndpointUrl(this.labels.call('pendingUrl')));
  }
  get(): WorkerLabelSettings {
    return this.labels.call('get');
  }
  apiKey(): string | undefined {
    return this.labels.call<string | null>('key') ?? undefined;
  }
  resolve(value: unknown): Result {
    return this.labels.call('resolve', request(value));
  }
  set(value: unknown): string | undefined {
    return this.labels.call<string | null>('set', request(value)) ?? undefined;
  }
}
