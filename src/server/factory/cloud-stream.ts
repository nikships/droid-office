import { createWebSocketDaemonClient, MachineType, SDK_VERSION } from '@factory/droid-sdk';
import type { AnswerSessionElicitationResponse } from '@factory/droid-sdk/api';
import { FactoryError, type FactoryApi } from './api.js';
import { cloudAsk, type CloudAsk } from './cloud-ask.js';
import { record } from './cloud-stream-messages.js';

export interface CloudStreamSource {
  computerId: string;
  sessionId: string;
}

interface Identity {
  publicKey: string;
  keyId: string;
}

export interface CloudStreamComputer {
  id: string;
  providerType: string;
  relayClientUrl: string;
  computerIdentity?: Identity;
}

/** Notifications are observed. The one request answered is an AskUser, and only with the owner's answers. */
export interface CloudStreamClient {
  connect(url: string): Promise<void>;
  authenticate(params: { apiKey: string; caller: 'sdk'; metadata: { sdk: { language: 'typescript'; version: string } } }): Promise<unknown>;
  loadSession(params: { sessionId: string; token: string; messageLimit: number }): Promise<unknown>;
  onTransportMessage(handler: (message: unknown) => void): void;
  onConnectionClose(handler: (code: number, reason: string) => void): unknown;
  onConnectionError(handler: (error: Error) => void): void;
  disconnect(): void;
  sendAskUserResponse(requestId: string, result: { sessionId: string; answers: { index: number; question: string; answer: string }[] }): void;
}

export interface CloudStreamOptions {
  api(): FactoryApi | undefined;
  key(): string | undefined;
  sources(): Iterable<CloudStreamSource>;
  /** `superseded`: notifications while it loaded changed its settings, its title, or anything else (its state). */
  snapshot(sessionId: string, snapshot: Record<string, unknown>, superseded: Superseded): void;
  notification(sessionId: string, notification: Record<string, unknown>): void;
  /** The AskUser a session waits on, from a `daemon.ask_user` request or its snapshot; undefined when its snapshot has none. */
  ask?(sessionId: string, ask: CloudAsk | undefined): void;
  waiting?(sessionId: string): boolean;
  /** A blocking permission or picker is answered in Factory, never through Office. */
  otherWait?(sessionId: string, waiting: boolean): void;
  reset(): void;
  now?: () => number;
  warn?: (message: string) => void;
  client?: (computer: CloudStreamComputer, key: string, refresh: () => Promise<Identity | null>) => CloudStreamClient;
}

export interface Superseded {
  settings: boolean;
  title: boolean;
  state: boolean;
}

const supersedes = (type: unknown): keyof Superseded => (type === 'settings_updated' ? 'settings' : type === 'session_title_updated' ? 'title' : 'state');

type Blockers = Map<string, string[]>;

const toolKey = (sessionId: string, toolId: string) => JSON.stringify([sessionId, toolId]);

function blockerTools(sessionId: string, p: Record<string, unknown>): string[] {
  // A parent relays permissions on behalf of its children. Tool IDs are local to the issuing worker.
  const worker = typeof p.workerSessionId === 'string' ? p.workerSessionId : sessionId;
  if (!p.workerSessionId && Array.isArray(p.associatedSessionIds) && p.associatedSessionIds.some((id) => id !== sessionId)) return []; // ambiguous owner: match by request ID only
  const ids = typeof p.toolCallId === 'string' ? [p.toolCallId] : (Array.isArray(p.toolUses) ? p.toolUses : []).map((t) => record(record(t).toolUse).id).filter((id): id is string => typeof id === 'string');
  return ids.map((id) => toolKey(worker, id));
}

interface Loading extends Superseded {
  sessionId: string;
  liveAsk?: CloudAsk;
  issued: Map<string, string>;
  interrupted?: boolean;
  ended: boolean;
  resolved: Set<string>;
  endedTools: Set<string>;
  blockers: Blockers;
}

function recordIssued(loading: Loading, request: string, tools: string[]): void {
  for (const tool of tools) {
    const previous = loading.issued.get(tool);
    if (previous && previous !== request) loading.resolved.add(previous);
    loading.issued.set(tool, request);
  }
}

interface Connection {
  id: string;
  sessions: Set<string>;
  loaded: Set<string>;
  client?: CloudStreamClient;
  connecting?: Promise<void>;
  loading?: Loading;
  blockers: Map<string, Blockers>;
  inactive: Set<string>;
  ready: boolean;
  failures: number;
  retryAt: number;
  warned: boolean;
}

function daemon(computer: CloudStreamComputer, key: string, refresh: () => Promise<Identity | null>): CloudStreamClient {
  return createWebSocketDaemonClient({
    machineType: MachineType.Computer,
    computerId: computer.id,
    providerType: computer.providerType,
    getCredential: async () => ({ apiKey: key }),
    ...(computer.computerIdentity ? { trustedIdentity: { pin: computer.computerIdentity, refresh } } : {}),
    clientSurface: 'sdk',
    requestTimeout: 25_000,
    transportConfig: { maxConnectRetries: 0, initialRetryDelayMs: 0, maxRetryDelayMs: 0, connectionTimeoutMs: 15_000 },
  });
}

/**
 * One server-only relay connection per computer hosting an office worker. It never wakes machines,
 * starts turns, sends prompts, answers permissions or closes daemon sessions; it answers an AskUser
 * only with the owner's answers (`answer`). REST remains the fallback.
 */
export class CloudStream {
  private connections = new Map<string, Connection>();
  private credential?: string;
  private timer?: ReturnType<typeof setInterval>;
  private stopped = false;
  private now: () => number;

  constructor(private opts: CloudStreamOptions) {
    this.now = opts.now ?? Date.now;
  }

  start(): void {
    if (this.timer || this.stopped) return;
    void this.sync();
    this.timer = setInterval(() => void this.sync(), 1000);
    this.timer.unref?.();
  }

  healthy(sessionId: string): boolean {
    return !!this.ready(sessionId);
  }

  private ready(sessionId: string, requestId?: string): CloudStreamClient | undefined {
    for (const c of this.connections.values()) {
      if (!c.ready || !c.client || !c.sessions.has(sessionId)) continue;
      if (c.loaded.has(sessionId)) return c.client;
      const loading = c.loading;
      if (requestId && loading?.sessionId === sessionId && !loading.interrupted && !c.inactive.has(sessionId) && loading.liveAsk?.requestId === requestId) return c.client;
    }
    return undefined;
  }

  /** A relay send is fire-and-forget. Only fall back to REST if no relay send was attempted. */
  async answer(sessionId: string, requestId: string, answers: { index: number; question: string; answer: string }[]): Promise<'sent' | 'stale'> {
    const api = this.opts.api();
    const key = this.credential;
    if (!api || !key || key !== this.opts.key()) throw new Error('The office is not connected to Factory.');
    const client = this.ready(sessionId, requestId);
    let outcome: 'sent' | 'stale' = 'sent';
    if (client) client.sendAskUserResponse(requestId, { sessionId, answers });
    else {
      try {
        const result = await api.post<AnswerSessionElicitationResponse>(`/sessions/${encodeURIComponent(sessionId)}/elicitations/${encodeURIComponent(requestId)}`, { answers }, { timeoutMs: 25_000 });
        if (result?.requestId !== requestId) throw new Error('Factory did not confirm the answer to this question.');
      } catch (error) {
        if (!(error instanceof FactoryError && error.status === 409)) throw error;
        outcome = 'stale';
      }
    }
    // The relay can reconnect and start loading an older snapshot while the POST is in flight.
    for (const c of this.connections.values()) {
      if (this.current(c, key) && c.loading?.sessionId === sessionId) c.loading.resolved.add(requestId);
    }
    return outcome;
  }

  /** Called immediately on office credential changes, and periodically for workers and retries. */
  async sync(): Promise<void> {
    if (this.stopped) return;
    const key = this.opts.api() ? this.opts.key() : undefined;
    if (key !== this.credential) {
      this.reset();
      this.credential = key;
    }
    if (!key) return;
    const desired = new Map<string, Set<string>>();
    for (const source of this.opts.sources()) {
      let sessions = desired.get(source.computerId);
      if (!sessions) desired.set(source.computerId, (sessions = new Set()));
      sessions.add(source.sessionId);
    }
    for (const [id, connection] of this.connections) {
      if (!desired.has(id)) {
        this.connections.delete(id);
        this.close(connection);
      }
    }
    const jobs: Promise<void>[] = [];
    for (const [id, sessions] of desired) {
      let c = this.connections.get(id);
      if (!c) {
        c = { id, sessions, loaded: new Set(), inactive: new Set(), blockers: new Map(), ready: false, failures: 0, retryAt: 0, warned: false };
        this.connections.set(id, c);
      }
      c.sessions = sessions;
      for (const sid of c.loaded) if (!sessions.has(sid)) c.loaded.delete(sid);
      for (const sid of c.blockers.keys()) if (!sessions.has(sid)) c.blockers.delete(sid);
      for (const sid of c.inactive) if (!sessions.has(sid)) c.inactive.delete(sid);
      if (c.connecting) jobs.push(c.connecting);
      else if (this.now() >= c.retryAt) {
        const connection = c;
        c.connecting = this.connect(connection, key).finally(() => {
          connection.connecting = undefined;
        });
        jobs.push(c.connecting);
      }
    }
    await Promise.all(jobs);
  }

  reset(): void {
    const previous = [...this.connections.values()];
    this.connections.clear();
    this.credential = undefined;
    for (const c of previous) this.close(c);
    this.opts.reset();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    this.reset();
  }

  private current(c: Connection, key: string, client?: CloudStreamClient): boolean {
    return !this.stopped && this.connections.get(c.id) === c && this.credential === key && this.opts.key() === key && !!this.opts.api() && (!client || c.client === client);
  }

  private close(c: Connection): void {
    const client = c.client;
    c.client = undefined;
    c.ready = false;
    c.loading = undefined;
    c.loaded.clear();
    client?.disconnect();
  }

  private async computer(id: string): Promise<CloudStreamComputer> {
    const raw = await this.opts.api()!.get<unknown>(`/computers/${encodeURIComponent(id)}`);
    const c = record(raw);
    const identity = record(c.computerIdentity);
    const url = typeof c.relayClientUrl === 'string' ? new URL(c.relayClientUrl) : undefined;
    if (c.id !== id || typeof c.providerType !== 'string' || !url || url.protocol !== 'wss:' || !['relay.factory.ai', 'relay.eu.factory.ai'].includes(url.hostname)) throw new Error('Computer has no supported relay');
    if (c.computerIdentity && (typeof identity.publicKey !== 'string' || typeof identity.keyId !== 'string' || identity.algorithm !== 'X25519')) throw new Error('Computer has an invalid relay identity');
    return {
      id,
      providerType: c.providerType,
      relayClientUrl: url.toString(),
      ...(c.computerIdentity ? { computerIdentity: { publicKey: identity.publicKey as string, keyId: identity.keyId as string } } : {}),
    };
  }

  private async connect(c: Connection, key: string): Promise<void> {
    try {
      if (!c.client) {
        const computer = await this.computer(c.id);
        if (!this.current(c, key)) return;
        const client = (this.opts.client ?? daemon)(computer, key, async () => (await this.computer(c.id)).computerIdentity ?? null);
        c.client = client;
        const failed = () => {
          if (this.current(c, key, client)) this.failed(c);
        };
        client.onConnectionClose(failed);
        client.onConnectionError(failed);
        client.onTransportMessage((raw) => {
          if (!this.current(c, key, client)) return;
          const message = record(raw);
          const params = record(message.params);
          const id = params.sessionId;
          if (typeof id !== 'string' || !c.sessions.has(id)) return;
          const loading = c.loading?.sessionId === id ? c.loading : undefined;
          if (message.type === 'request' && (message.method === 'daemon.request_permission' || message.method === 'daemon.pick_options') && params.blocking !== false && typeof message.id === 'string') {
            const tools = blockerTools(id, params);
            if (loading?.resolved.has(message.id) || tools.some((t) => loading?.endedTools.has(t))) return;
            const blockers = c.blockers.get(id) ?? new Map<string, string[]>();
            blockers.set(message.id, tools);
            c.blockers.set(id, blockers);
            if (loading) {
              recordIssued(loading, message.id, tools);
              loading.blockers.set(message.id, tools);
            }
            this.opts.otherWait?.(id, true);
            return;
          }
          if (message.type === 'request' && message.method === 'daemon.ask_user') {
            const ask = cloudAsk(message.id, params);
            if (ask) {
              if (loading) {
                const tool = toolKey(id, ask.toolCallId);
                if (loading.resolved.has(ask.requestId) || loading.endedTools.has(tool)) return;
                if (ask.toolCallId) recordIssued(loading, ask.requestId, [tool]);
                loading.liveAsk = ask;
                loading.state = true;
              }
              this.opts.ask?.(id, ask);
            }
            return;
          }
          if (message.type !== 'notification' || message.method !== 'daemon.session_notification') return;
          const n = record(params.notification);
          if (n.type === 'droid_working_state_changed') {
            // A paused worker can report idle while its controller still owns the prompt.
            if (n.newState === 'idle' && c.inactive.has(id) && (loading || this.opts.waiting?.(id))) return;
            if (n.newState !== 'idle') c.inactive.delete(id);
          }
          const ended = n.type === 'session_closed' || n.type === 'agent_turn_completed' || (n.type === 'droid_working_state_changed' && typeof n.newState === 'string' && n.newState !== 'waiting_for_tool_confirmation');
          const blockers = c.blockers.get(id);
          const endedTool = n.type === 'tool_result' && typeof n.toolUseId === 'string' ? toolKey(id, n.toolUseId) : undefined;
          if (blockers?.size) {
            if (ended) blockers.clear();
            else for (const [request, tools] of blockers) if ((n.type === 'permission_resolved' && n.requestId === request) || (endedTool && tools.includes(endedTool))) blockers.delete(request);
            if (!blockers.size) this.opts.otherWait?.(id, false);
          }
          if (['session_process_exited', 'session_inactivity', 'session_closed', 'session_unsubscribed'].includes(String(n.type))) {
            c.loaded.delete(id);
            if (n.type === 'session_process_exited' || n.type === 'session_inactivity') {
              c.inactive.add(id);
              if (loading) loading.interrupted = true;
            } else if (loading) c.loading = undefined;
          } else if (loading) {
            if (n.type === 'ask_user_resolved') {
              if (Array.isArray(n.requestIds)) for (const requestId of n.requestIds) if (typeof requestId === 'string') loading.resolved.add(requestId);
            } else if (n.type === 'permission_resolved' && typeof n.requestId === 'string') loading.resolved.add(n.requestId);
            else loading[supersedes(n.type)] = true;
            if (endedTool) loading.endedTools.add(endedTool);
            if (ended) {
              loading.ended = true;
              loading.liveAsk = undefined;
              loading.blockers.clear();
            }
          }
          this.opts.notification(id, n);
        });
        await client.connect(computer.relayClientUrl);
        if (!this.current(c, key, client)) return;
        await client.authenticate({ apiKey: key, caller: 'sdk', metadata: { sdk: { language: 'typescript', version: SDK_VERSION } } });
        if (!this.current(c, key, client)) return;
        c.ready = true;
      }
      const client = c.client;
      if (!client) return;
      for (const sessionId of c.sessions) {
        if (c.loaded.has(sessionId)) continue;
        const loading: Loading = { sessionId, settings: false, title: false, state: false, ended: false, issued: new Map(), resolved: new Set(), endedTools: new Set(), blockers: new Map() };
        c.loading = loading;
        const snapshot = await client.loadSession({ sessionId, token: key, messageLimit: 100 });
        if (!this.current(c, key, client)) return;
        if (c.loading !== loading) continue;
        c.loading = undefined;
        if (!c.sessions.has(sessionId)) continue;
        const loaded = record(snapshot);
        let ask: CloudAsk | undefined;
        let settled = false;
        for (const raw of !loading.ended && Array.isArray(loaded.pendingAskUserRequests) ? loaded.pendingAskUserRequests : []) {
          const p = record(raw);
          const candidate = cloudAsk(p.requestId, p);
          if (!candidate) continue;
          const tool = toolKey(sessionId, candidate.toolCallId);
          const issued = loading.issued.get(tool);
          if ((issued && issued !== candidate.requestId) || loading.resolved.has(candidate.requestId) || loading.endedTools.has(tool)) settled = true;
          else ask = candidate;
        }
        // A resolved question invalidates only its own wait, not one for a separate permission or picker.
        const liveAsk = loading.liveAsk;
        if (liveAsk && !loading.resolved.has(liveAsk.requestId) && !loading.endedTools.has(toolKey(sessionId, liveAsk.toolCallId))) ask = liveAsk;
        const blockers = loading.blockers;
        if (!loading.ended)
          for (const items of [loaded.pendingPermissions, loaded.pendingPickOptionsRequests]) {
            for (const raw of Array.isArray(items) ? items : []) {
              const p = record(raw);
              if (typeof p.requestId === 'string' && p.blocking !== false && !blockers.has(p.requestId)) blockers.set(p.requestId, blockerTools(sessionId, p));
            }
          }
        for (const [request, tools] of blockers)
          if (loading.resolved.has(request) || tools.some((t) => loading.endedTools.has(t) || (loading.issued.has(t) && loading.issued.get(t) !== request))) {
            blockers.delete(request);
            settled = true;
          }
        const otherWait = blockers.size > 0;
        if (loading.interrupted) {
          // An interrupted snapshot can disclose a pending prompt, but cannot prove one disappeared.
          if (ask) this.opts.ask?.(sessionId, ask);
          if (otherWait) {
            c.blockers.set(sessionId, blockers);
            this.opts.otherWait?.(sessionId, true);
          }
          continue;
        }
        c.blockers.set(sessionId, blockers);
        if (!ask && !otherWait) c.inactive.delete(sessionId);
        const staleWait = settled && !ask && !otherWait && loaded.workingState === 'waiting_for_tool_confirmation';
        this.opts.snapshot(sessionId, loaded, { settings: loading.settings, title: loading.title, state: loading.state || staleWait || (!!ask && loaded.workingState === 'idle') });
        this.opts.otherWait?.(sessionId, otherWait);
        c.loaded.add(sessionId);
        this.opts.ask?.(sessionId, ask);
      }
      c.failures = 0;
      c.warned = false;
    } catch {
      if (this.current(c, key)) this.failed(c);
    }
  }

  private failed(c: Connection): void {
    if (!c.client && c.retryAt > this.now()) return;
    this.close(c);
    c.retryAt = this.now() + Math.min(300_000, 30_000 * 2 ** Math.min(c.failures++, 4));
    if (!c.warned) {
      c.warned = true;
      // Don't log raw transport errors: they can carry authentication request details.
      (this.opts.warn ?? console.warn)(`  Cloud stream for ${c.id} unavailable; using Factory polling until it reconnects.`);
    }
  }
}
