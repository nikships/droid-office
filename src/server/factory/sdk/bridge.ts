// Private bridge for Rust callers. Reuse the very same daemon, session isolation,
// relay pinning, answer validation and reconnect logic as embedded callers.
import { isAbsolute } from 'node:path';
import { isLabelEffort, WORKER_LABEL_DEFAULTS } from '../../../shared/worker-labels.js';
import { isAgentEffort } from '../../../shared/protocol.js';
import { LocalDaemon, type LocalInitializeSessionOptions } from '../../local-daemon.js';
import { WorkerLabelModel } from '../../worker-label-model.js';
import { FactoryApi } from '../api.js';
import { CloudStream, type CloudStreamSource } from '../cloud-stream.js';
import { askDroid, DROID_LIST } from './discovery.js';

type SessionHost = Pick<LocalDaemon, 'initializeSession' | 'provisionSession' | 'closeSession' | 'ensureFolderTrusted' | 'disconnect'> & Partial<Pick<LocalDaemon, 'prewarm' | 'stop'>>;
type StreamHost = Pick<CloudStream, 'start' | 'stop' | 'sync' | 'workingState' | 'healthy' | 'answer' | 'threadLive'>;
type Providers = {
  local: (options: ConstructorParameters<typeof LocalDaemon>[0]) => SessionHost;
  cloud: (options: ConstructorParameters<typeof CloudStream>[0]) => StreamHost;
  label: (options: ConstructorParameters<typeof WorkerLabelModel>[0]) => Pick<WorkerLabelModel, 'generate'>;
};
const installed: Providers = {
  local: (options) => new LocalDaemon(options),
  cloud: (options) => new CloudStream(options),
  label: (options) => new WorkerLabelModel(options),
};
type Row = Record<string, unknown>;
const invalid = (): never => {
  throw new Error('Invalid SDK request');
};
const row = (v: unknown): Row => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Row) : invalid());
const string = (v: unknown) => (typeof v === 'string' && v && !v.includes('\0') ? v : invalid());
const absolute = (v: unknown) => (isAbsolute(string(v)) ? string(v) : invalid());
function sessionOptions(params: Row): LocalInitializeSessionOptions {
  const options: LocalInitializeSessionOptions = { cwd: absolute(params.cwd), denyTask: params.denyTask === true };
  for (const k of ['modelId', 'title', 'workerSystemPrompt'] as const) if (params[k] !== undefined) options[k] = string(params[k]);
  if (params.reasoningEffort !== undefined) {
    if (!isAgentEffort(params.reasoningEffort)) return invalid();
    options.reasoningEffort = params.reasoningEffort;
  }
  if (params.mcp !== undefined) {
    const mcp = row(params.mcp);
    options.mcp = { hookUrl: string(mcp.hookUrl), workerId: string(mcp.workerId), workerHookToken: string(mcp.workerHookToken), enabled: mcp.enabled !== false };
  }
  return options;
}
function answer(v: unknown) {
  const a = row(v);
  if (typeof a.index !== 'number' || !Number.isSafeInteger(a.index) || typeof a.answer !== 'string' || typeof a.question !== 'string') return invalid();
  return { index: a.index, answer: a.answer, question: a.question };
}

export class FactoryBridge {
  private readonly controller = new AbortController();
  private local?: SessionHost;
  private managed = false;
  private stream?: StreamHost;
  private sources: CloudStreamSource[] = [];
  private droid?: string;
  private key?: string;
  constructor(
    private event: (event: string, data: unknown) => void,
    private providers: Providers = installed,
  ) {}
  async call(method: string, params: unknown): Promise<unknown> {
    const p = row(params);
    const signal = this.controller.signal;
    signal.throwIfAborted();
    if (method === 'open') {
      if (this.local) return invalid();
      const droid = absolute(p.droid);
      const dataDir = absolute(p.dataDir);
      const key = p.apiKey === undefined ? undefined : string(p.apiKey);
      this.managed = p.managed === true;
      const home = this.managed ? absolute(p.home) : undefined;
      this.local = this.providers.local({ dataDir, agentCmd: droid, apiKey: () => key, ...(home ? { home } : {}) });
      this.key = key;
      this.droid = droid;
      return;
    }
    const { local, key, droid } = this;
    if (!local || !droid) return invalid();
    switch (method) {
      case 'discover': {
        if (!Array.isArray(p.lists) || !p.lists.length || p.lists.length > 3) return invalid();
        const methods = p.lists.map((name: unknown) => (name === 'commands' || name === 'models' || name === 'skills' ? DROID_LIST[name] : invalid()));
        return askDroid(droid, absolute(p.cwd), methods, undefined, signal);
      }
      case 'local.prewarm':
        if (!local.prewarm) return invalid();
        return local.prewarm(p.folder === undefined ? undefined : absolute(p.folder));
      case 'local.stop':
        if (!this.managed || !local.stop) return invalid();
        return local.stop();
      case 'local.trust':
        return local.ensureFolderTrusted(absolute(p.cwd));
      case 'local.initialize':
      case 'local.provision': {
        const options = sessionOptions(p);
        const { sessionId, settings, session, env } = await (method === 'local.initialize' ? local.initializeSession(options) : local.provisionSession(options));
        // Managed launch only needs an ID. SDK settings/session can carry
        // sensitive metadata. Tell the office when to use its own fallback.
        if (this.managed) return { sessionId, officeKey: !!key && env?.FACTORY_API_KEY === key };
        return { sessionId, settings, session };
      }
      case 'local.close':
        return local.closeSession(string(p.sessionId), { preserveEmptyDraft: p.preserveEmptyDraft === true });
      case 'local.disconnect':
        return local.disconnect();
      case 'cloud.sync': {
        if (!key || !Array.isArray(p.sources)) return invalid();
        this.sources = p.sources.map((v) => {
          const s = row(v);
          return { computerId: string(s.computerId), sessionId: string(s.sessionId) };
        });
        if (!this.stream) {
          const api = new FactoryApi(key);
          this.stream = this.providers.cloud({
            api: () => api,
            key: () => key,
            sources: () => this.sources,
            snapshot: (sessionId, snapshot, superseded) => this.event('snapshot', { sessionId, snapshot, superseded }),
            notification: (sessionId, notification) => this.event('notification', { sessionId, notification }),
            liveChanged: (sessionId) => this.event('live', { sessionId }),
            ask: (sessionId, ask) => this.event('ask', { sessionId, ask }),
            otherWait: (sessionId, waiting) => this.event('waiting', { sessionId, waiting }),
            reset: () => this.event('reset', {}),
            warn: () => this.event('unavailable', {}),
          });
          this.stream.start();
        }
        await this.stream.sync();
        return this.sources.filter((s) => this.stream?.healthy(s.sessionId)).map((s) => s.sessionId);
      }
      case 'cloud.state':
        return this.stream?.workingState(string(p.sessionId));
      case 'cloud.live':
        return this.stream?.threadLive(string(p.sessionId), p.busy === true);
      case 'cloud.answer': {
        const sessionId = string(p.sessionId);
        if (!this.stream || !this.sources.some((s) => s.sessionId === sessionId) || !Array.isArray(p.answers)) return invalid();
        return this.stream.answer(sessionId, string(p.requestId), p.answers.map(answer));
      }
      case 'cloud.disconnect':
        this.stream?.stop();
        this.stream = undefined;
        this.sources = [];
        return;
      case 'label': {
        if (!key || !isLabelEffort(p.effort)) return invalid();
        const system = string(p.system);
        const model = this.providers.label({ droid: () => droid, key: () => key, system: () => system });
        return model.generate({ text: string(p.text), previousSubject: typeof p.previousSubject === 'string' ? p.previousSubject : undefined }, { ...WORKER_LABEL_DEFAULTS, model: string(p.model), effort: p.effort }, signal);
      }
      default:
        return invalid();
    }
  }
  disconnect() {
    this.controller.abort();
    this.stream?.stop();
    this.stream = undefined;
    this.sources = [];
    this.local?.disconnect();
    this.key = undefined;
  }
}
