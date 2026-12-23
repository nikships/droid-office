import { Engine } from './rust-engine.js';
import type { HostUpdateCommand, HostUpdateRequest, HostUpdateState } from '../shared/host-update.js';
type Channel = Pick<NodeJS.Process, 'on' | 'off' | 'send' | 'connected'>;
type Answer = { state: HostUpdateState } | { error: string };
type Completion = { id: string } & Answer;
const dispatch = new Engine('dispatch');
export function hostUpdateCommand(value: unknown): HostUpdateCommand | undefined {
  return dispatch.call<HostUpdateCommand | null>('update', value) ?? undefined;
}
export class HostUpdates {
  private readonly controller = new Engine('dispatch');
  private readonly pending = new Map<string, { resolve: (state: HostUpdateState) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }>();
  constructor(
    private readonly channel: Channel = process,
    private readonly timeoutMs = 5000,
  ) {
    channel.on('message', this.message);
    channel.on('disconnect', this.disconnected);
  }
  async request(command: HostUpdateCommand): Promise<HostUpdateState> {
    const result = this.controller.call<Answer | { request: HostUpdateRequest }>('host.request', { command, connected: !!this.channel.send && this.channel.connected });
    if ('error' in result) throw new Error(result.error);
    if ('state' in result) return result.state;
    const { id } = result.request;
    return new Promise((resolve, reject) => {
      const fail = (error?: Error) => this.complete(this.controller.call('host.fail', { id, error: error?.message }));
      const timer = setTimeout(fail, this.timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.channel.send!(result.request, (error: Error | null) => {
          if (error) fail(error);
        });
      } catch (error) {
        fail(error as Error);
      }
    });
  }
  dispose() {
    this.channel.off('message', this.message);
    this.channel.off('disconnect', this.disconnected);
    this.disconnect('host.close');
  }
  private message = (value: unknown) => this.complete(this.controller.call('host.message', value));
  private complete(result: Completion | null) {
    if (!result) return;
    const pending = this.pending.get(result.id);
    if (!pending) return;
    this.pending.delete(result.id);
    clearTimeout(pending.timer);
    if ('error' in result) pending.reject(new Error(result.error));
    else pending.resolve(result.state);
  }
  private disconnected = () => this.disconnect('host.disconnect');
  private disconnect(action: string) {
    const { error } = this.controller.call<{ error: string }>(action);
    for (const pending of this.pending.values()) void (clearTimeout(pending.timer), pending.reject(new Error(error)));
    this.pending.clear();
  }
}
