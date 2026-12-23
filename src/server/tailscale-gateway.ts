import type { Server } from 'node:http';
import { bindGateway, gatewayPort, stopGateway } from './gateway-ingress.js';
import { Engine } from './rust-engine.js';
import { TailscaleCli, withServeLock } from './tailscale.js';

type Endpoint = { server: Server; close(): void };
type Route = { port: number; funnel: boolean };
type Plan = Route & { existing: boolean; target: string };
type Options = {
  dataDir: string;
  guest: boolean;
  locked?: string;
  retryMs?: number;
  cli?: TailscaleCli;
  onState?(): void;
  listen(origin: () => string | undefined, owner: () => string | undefined): Endpoint;
};

// Serve, Funnel and remote MCP share the CLI lock. Only the listener and
// pending callbacks are held here. Recheck ownership after each async step.
export class TailscaleGateway<State> {
  private readonly engine: Engine;
  private readonly cli: TailscaleCli;
  private listener?: Endpoint;
  private retry?: NodeJS.Timeout;
  private work: Promise<unknown> = Promise.resolve();

  constructor(private readonly opts: Options) {
    this.engine = new Engine('access', { kind: 'gateway', dataDir: opts.dataDir, guest: opts.guest, locked: opts.locked, retryMs: opts.retryMs });
    this.cli = opts.cli ?? new TailscaleCli();
  }
  state(): State {
    return this.engine.call('state');
  }
  origin() {
    return this.engine.call<string | null>('origin') ?? undefined;
  }
  start(on?: boolean): Promise<State> {
    if (!this.opts.guest) return this.enqueue(() => this.enable());
    const port = this.engine.call<number | null>('leftover');
    if (this.opts.locked) {
      if (port) console.warn(`  🔗  ${this.opts.locked} This office may have left its Funnel mapping on port ${port} published after an unclean exit; remove it with: tailscale funnel --https=${port} off`);
      if (on) this.engine.call('set', true);
      return Promise.resolve(this.state());
    }
    return on ? this.set(true) : port ? this.enqueue(() => this.remove()) : Promise.resolve(this.state());
  }
  set(on: boolean): Promise<State> {
    if (!on) this.disconnect();
    this.engine.call('set', on);
    return this.enqueue(() => (on ? this.enable() : this.remove()));
  }
  async stop() {
    this.engine.call('stop');
    this.disconnect();
    if (this.opts.guest) await this.enqueue(() => this.remove());
  }
  private disconnect() {
    clearTimeout(this.retry);
    if (this.listener) stopGateway(this.listener.server);
    this.listener?.close();
    this.listener = undefined;
  }
  private enqueue(task: () => Promise<void>) {
    const run = this.work.then(() => withServeLock(task)).catch((e: Error) => this.engine.call<void>('failed', { message: e.message }));
    this.work = run;
    return run.then(() => {
      this.opts.onState?.();
      return this.state();
    });
  }
  private async bind(first: number) {
    if (this.listener) return this.listener;
    const listener = this.opts.listen(
      () => this.origin(),
      () => this.engine.call<string | null>('owner') ?? undefined,
    );
    try {
      await bindGateway(listener.server, this.opts.guest ? 'guest' : 'serve', first ? [first, 0] : [0]);
      if (!this.engine.call('active')) {
        listener.close();
        return;
      }
      this.listener = listener;
      return listener;
    } catch (err) {
      listener.close();
      throw err;
    }
  }
  private async enable() {
    clearTimeout(this.retry);
    const bind = this.engine.call<{ port: number } | null>('begin');
    if (!bind) return;
    try {
      const self = await this.cli.self();
      const name = this.engine.call<string | null>('discovered', self);
      if (!name) return;
      const routes = await this.cli.routes(name);
      if (!this.engine.call('active')) return;
      if (!routes) throw new Error('Could not read Tailscale Serve settings. Update Tailscale and retry.');
      const listener = await this.bind(bind.port);
      if (!listener || !this.engine.call('active')) return;
      const backendPort = gatewayPort(listener.server);
      let plan = this.engine.call<Plan | { remove: number } | null>('plan', { routes, backendPort });
      if (plan && 'remove' in plan) {
        const port = plan.remove;
        if (!(await this.cli.unfunnel(port))) throw new Error(`Could not move the public address off port ${port}. To remove it now, run: tailscale funnel --https=${port} off`);
        plan = this.engine.call<Plan | null>('plan', { routes, backendPort, moved: true });
      }
      if (!plan) return;
      if (!plan.existing) {
        const result = await (plan.funnel ? this.cli.funnel(plan.port, plan.target) : this.cli.serve(plan.port, plan.target));
        if (!result.ok) {
          this.engine.call('failed', result);
          return;
        }
      }
      this.engine.call('serving', self);
    } catch (error) {
      this.engine.call('failed', { message: (error as Error).message });
    } finally {
      const ms = this.engine.call<number | null>('retry');
      if (ms !== null) this.retry = setTimeout(() => void this.enqueue(() => this.enable()), ms).unref();
    }
  }
  private async remove() {
    if (!this.engine.call('canRemove')) return;
    try {
      const self = await this.cli.self();
      if (!self?.dnsName) return;
      const route = this.engine.call<Route | null>('removal', await this.cli.routes(self.dnsName));
      if (route) this.engine.call('removed', await (route.funnel ? this.cli.unfunnel(route.port) : this.cli.unserve(route.port)));
    } finally {
      const ms = this.engine.call<number | null>('cleanup');
      if (ms !== null) {
        clearTimeout(this.retry);
        this.retry = setTimeout(() => void this.enqueue(() => this.remove()), ms).unref();
      }
    }
  }
}
