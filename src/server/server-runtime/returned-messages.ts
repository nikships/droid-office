import type { ReturnedMessage, ServerMsg } from '../../shared/protocol.js';

type ReturnedContext = {
  /** Clients with this worker's Thread open, first to open it first. */
  watchers(workerId: string): readonly string[];
  mayMessage(clientId: string, workerId: string): boolean;
  messages(workerId: string): ReturnedMessage[];
  forget(workerId: string, ids: readonly string[]): void;
  send(clientId: string, msg: Extract<ServerMsg, { t: 'worker.returned' }>): void;
};

/**
 * Hands messages a stopped turn never took to one client at a time, for that worker's draft. The office keeps them until that
 * client says they are there; a client that leaves first passes them to the next one.
 */
export class ReturnedMessages {
  private readonly holders = new Map<string, string>();
  private readonly stoppers = new Map<string, string>();
  constructor(private readonly context: ReturnedContext) {}

  /** Who pressed Stop first gets what it returns, if they are still looking. */
  stopping(clientId: string, workerId: string) {
    if (!this.stoppers.has(workerId)) this.stoppers.set(workerId, clientId);
  }
  /** Whether someone is being offered this worker's returned messages. */
  offered(workerId: string): boolean {
    return this.holders.has(workerId);
  }
  /** New messages wait for this worker. */
  arrived(workerId: string) {
    this.offer(workerId);
  }
  settled(workerId: string) {
    this.stoppers.delete(workerId);
  }
  watching(clientId: string, workerId: string) {
    const holder = this.holders.get(workerId);
    if (!holder || holder === clientId) this.offer(workerId, clientId);
  }
  left(clientId: string, workerId: string) {
    if (this.holders.get(workerId) !== clientId) return;
    this.holders.delete(workerId);
    this.offer(workerId);
  }
  taken(clientId: string, workerId: string, ids: readonly string[]) {
    if (this.context.mayMessage(clientId, workerId)) this.context.forget(workerId, ids);
    if (!this.context.messages(workerId).length) this.holders.delete(workerId);
  }
  gone(workerId: string) {
    void (this.holders.delete(workerId), this.stoppers.delete(workerId));
  }
  private offer(workerId: string, prefer?: string) {
    const able = this.context.watchers(workerId).filter((id) => this.context.mayMessage(id, workerId));
    const to = [prefer, this.holders.get(workerId), this.stoppers.get(workerId), able[0]].find((id) => id !== undefined && able.includes(id));
    const messages = to === undefined ? [] : this.context.messages(workerId);
    if (to === undefined || !messages.length) {
      this.holders.delete(workerId);
      return;
    }
    this.holders.set(workerId, to);
    this.context.send(to, { t: 'worker.returned', workerId, messages });
  }
}
