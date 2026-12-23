// The desktop office owns policy and launch credentials. Rust owns one
// private SDK sidecar per credential lifetime, with no listening endpoint.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { LocalInitializeSessionOptions, ProvisionedSession, SessionProvisioner } from '../../local-daemon.js';
import { native } from '../../rust-engine.js';
import { resolveAgent } from '../../worker-runtime/process.js';

type Options = { dataDir: string; home: string; agentCmd: () => string; apiKey: () => string | undefined };
type Callback = (error: Error | null, json: string) => void;
type LocalSdk = { submit(droid: string, key: string | undefined, prewarm: boolean, params: string, done: Callback): void; close(stop: boolean, done: Callback): void };
type Bindings = { LocalSdk: new (node: string, entry: string, home: string, dataDir: string) => LocalSdk };
type Launch = { sessionId: string; officeKey: boolean };

export class ManagedLocalDaemon implements SessionProvisioner {
  private sdk?: LocalSdk;
  private stopped = false;
  private closing?: Promise<void>;
  constructor(
    private readonly opts: Options,
    private readonly entry = fileURLToPath(new URL('./sidecar.js', import.meta.url)),
  ) {}
  private service(): LocalSdk {
    return (this.sdk ??= new (native<Bindings>().LocalSdk)(process.execPath, this.entry, path.resolve(this.opts.home), path.resolve(this.opts.dataDir)));
  }
  private async request(prewarm: boolean, params: unknown): Promise<ProvisionedSession | undefined> {
    if (this.closing) await this.closing;
    if (this.stopped) throw new Error('LocalDaemon has been stopped');
    const droid = resolveAgent(this.opts.agentCmd());
    if (!droid) throw new Error('Droid CLI executable could not be found');
    const key = this.opts.apiKey()?.trim() || undefined;
    return new Promise((resolve, reject) => {
      this.service().submit(path.resolve(droid), key, prewarm, JSON.stringify(params), (error, json) => {
        if (error) return reject(error);
        if (prewarm) return resolve(undefined);
        try {
          const result = JSON.parse(json) as Launch;
          resolve({ sessionId: result.sessionId, settings: {}, session: {}, ...(result.officeKey && key ? { env: { FACTORY_API_KEY: key } } : {}) });
        } catch {
          reject(new Error('Invalid local session response'));
        }
      });
    });
  }
  async prewarm(folderPath?: string): Promise<void> {
    if (!this.stopped) await this.request(true, { folder: folderPath ? path.resolve(folderPath) : undefined });
  }
  async provisionSession(options: LocalInitializeSessionOptions): Promise<ProvisionedSession> {
    // provisionSession deliberately omits MCP. Never serialize a worker hook token.
    const { cwd, modelId, reasoningEffort, title, workerSystemPrompt, denyTask } = options;
    const result = await this.request(false, { cwd: path.resolve(cwd), modelId: modelId || undefined, reasoningEffort, title: title || undefined, workerSystemPrompt: workerSystemPrompt || undefined, denyTask });
    if (!result) throw new Error('Local session was not provisioned');
    return result;
  }
  private close(stop: boolean): Promise<void> {
    const sdk = this.sdk ?? (stop ? this.service() : undefined);
    if (!sdk) return Promise.resolve();
    this.sdk = undefined;
    return new Promise<void>((resolve, reject) => sdk.close(stop, (error) => (error ? reject(error) : resolve())));
  }
  disconnect(): Promise<void> {
    if (this.closing) return this.closing;
    return (this.closing = this.close(false).finally(() => {
      if (!this.stopped) this.closing = undefined;
    }));
  }
  stop(): Promise<void> {
    if (this.stopped) return this.closing ?? Promise.resolve();
    this.stopped = true;
    return (this.closing = this.closing ? this.closing.then(() => this.close(true)) : this.close(true));
  }
}
