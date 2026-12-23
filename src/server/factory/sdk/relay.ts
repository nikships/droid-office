// This facade keeps the CloudStream injection contract. One native relay is
// scoped to one credential and one computer and carries all its sessions.
import { fileURLToPath } from 'node:url';
import { native } from '../../rust-engine.js';
import type { CloudStreamClient, CloudStreamOptions } from '../cloud-stream.js';

type FactoryRelay = { send(id: number, method: string, params: string): void; close(): void };
type Bindings = { FactoryRelay: new (node: string, entry: string, receive: (frame: string) => void) => FactoryRelay };
type Pending = { resolve(value: unknown): void; reject(error: Error): void; timer: NodeJS.Timeout };
type ClientFactory = NonNullable<CloudStreamOptions['client']>;
type Frame = { id: number; result: unknown; error?: boolean; event?: 'message' | 'refresh'; refresh?: number; data: unknown };
const failure = () => new Error('Factory relay unavailable');
const entry = fileURLToPath(new URL('./cloud-sidecar.js', import.meta.url));

export const relayClient: ClientFactory = (computer, key, refresh) => {
  let seq = 0,
    closed = false;
  const requests = new Map<number, Pending>();
  let message: Parameters<CloudStreamClient['onTransportMessage']>[0] | undefined;
  let close: Parameters<CloudStreamClient['onConnectionClose']>[0] | undefined;
  let error: Parameters<CloudStreamClient['onConnectionError']>[0] | undefined;
  const relay = new (native<Bindings>().FactoryRelay)(process.execPath, entry, receive);
  function disconnect() {
    if (closed) return;
    closed = true;
    relay.close();
    for (const request of requests.values()) {
      clearTimeout(request.timer);
      request.reject(failure());
    }
    requests.clear();
  }
  function failed() {
    if (closed) return;
    disconnect();
    if (error) error(failure());
    else close?.(1006, '');
  }
  function call<T>(method: string, params: unknown = {}): Promise<T> {
    if (closed || requests.size >= 32) return Promise.reject(failure());
    return new Promise<T>((resolve, reject) => {
      const id = ++seq;
      const timer = setTimeout(failed, 60000).unref();
      requests.set(id, { resolve: (result) => resolve(result as T), reject, timer });
      try {
        relay.send(id, method, JSON.stringify(params));
      } catch {
        failed();
      }
    });
  }
  function receive(line: string) {
    if (closed) return;
    if (!line) return failed();
    try {
      const frame = JSON.parse(line) as Frame;
      if (frame.event === 'message') return message?.(frame.data);
      if (frame.event === 'refresh') {
        const request = frame.refresh;
        void refresh()
          .then(
            (identity) => call('pin', { refresh: request, identity }),
            () => call('pin', { refresh: request, error: true }),
          )
          .catch(failed);
        return;
      }
      const pending = requests.get(frame.id);
      if (!pending) return failed();
      requests.delete(frame.id);
      clearTimeout(pending.timer);
      if (frame.error) pending.reject(failure());
      else pending.resolve(frame.result);
    } catch {
      failed();
    }
  }
  return {
    onTransportMessage: (fn) => {
      message = fn;
    },
    onConnectionClose: (fn) => {
      close = fn;
    },
    onConnectionError: (fn) => {
      error = fn;
    },
    async connect(url) {
      if (url !== computer.relayClientUrl) throw failure();
      await call('connect', { computer, key });
    },
    async authenticate(params) {
      if (params.apiKey !== key) throw failure();
      await call('authenticate');
    },
    async loadSession({ sessionId, token, messageLimit }) {
      if (token !== key || messageLimit !== 100) throw failure();
      return call('load', { sessionId });
    },
    getContextStats: ({ sessionId }) => call('context', { sessionId }),
    listOpenedSessions: () => call('opened'),
    sendAskUserResponse: async (requestId, { sessionId, answers }) => {
      await call('answer', { sessionId, requestId, answers });
    },
    disconnect,
  };
};
