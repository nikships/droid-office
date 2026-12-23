// Private child of the Rust relay. The only credential input is the first
// connect frame. No raw responses, RPC errors or SDK logs cross stdout.
import { Console } from 'node:console';
import { Writable } from 'node:stream';
import type { CloudStreamClient, CloudStreamComputer } from '../cloud-stream.js';

globalThis.console = new Console(
  new Writable({
    write(_chunk, _enc, done) {
      done();
    },
  }),
);
const { cloudClient, authenticateCloud } = await import('./clients.js');
const LIMIT = 32;
const FRAME = 8 * 1024 * 1024;
const REQUEST = 4 * 1024 * 1024;
type Identity = NonNullable<CloudStreamComputer['computerIdentity']>;
type Answer = Parameters<CloudStreamClient['sendAskUserResponse']>[1]['answers'];
type Params = { computer: CloudStreamComputer; key: string; identity: Identity | null; error: boolean; refresh: number; requestId: string; sessionId: string; answers: Answer };
type Refresh = { resolve: (identity: Identity | null) => void; reject: () => void };
let client: CloudStreamClient | undefined;
let key: string | undefined;
let closing = false;
let sequence = 0;
const pins = new Map<number, Refresh>();
const pending = new Set<number>();

function close() {
  if (closing) return;
  closing = true;
  process.stdin.destroy();
  for (const pin of pins.values()) pin.reject();
  pins.clear();
  key = undefined;
  setTimeout(() => process.exit(1), 250).unref();
  try {
    client?.disconnect();
  } finally {
    process.stdout.end(() => process.exit(0));
  }
}
function send(data: unknown) {
  if (closing) return;
  try {
    const frame = `${JSON.stringify(data)}\n`;
    const length = Buffer.byteLength(frame);
    if (length > FRAME || length + process.stdout.writableLength > 2 * FRAME) return close();
    process.stdout.write(frame);
  } catch {
    close();
  }
}
function refresh(): Promise<Identity | null> {
  return new Promise((resolve, reject) => {
    if (closing || pins.size >= LIMIT) return reject();
    const id = ++sequence;
    pins.set(id, { resolve, reject });
    send({ event: 'refresh', refresh: id });
  });
}
function transport(data: unknown) {
  const msg = data as { type?: string; method?: string } | null;
  if ((msg?.type === 'notification' && msg.method === 'daemon.session_notification') || (msg?.type === 'request' && (msg.method === 'daemon.ask_user' || msg.method === 'daemon.request_permission' || msg.method === 'daemon.pick_options')))
    send({ event: 'message', data });
}
async function execute(method: string, p: Params) {
  if (method === 'connect' && !client) {
    key = p.key;
    client = cloudClient(p.computer, key, refresh);
    client.onConnectionClose(close);
    client.onConnectionError(close);
    client.onTransportMessage(transport);
    await client.connect(p.computer.relayClientUrl);
    return;
  }
  if (!client || !key) throw new Error();
  switch (method) {
    case 'pin': {
      const pin = pins.get(p.refresh);
      if (!pin) throw new Error();
      pins.delete(p.refresh);
      if (p.error) pin.reject();
      else pin.resolve(p.identity);
      return;
    }
    case 'authenticate':
      await authenticateCloud(client, key);
      return;
    case 'load': {
      const raw = (await client.loadSession({ sessionId: p.sessionId, token: key, messageLimit: 100 })) as Record<string, unknown>;
      const session = raw.session as Record<string, unknown> | undefined;
      const settings = raw.settings as Record<string, unknown> | undefined;
      return {
        workingState: raw.workingState,
        activity: raw.activity,
        hasOlderMessages: raw.hasOlderMessages,
        session: { title: session?.title, messages: session?.messages },
        settings: { modelId: settings?.modelId, reasoningEffort: settings?.reasoningEffort },
        pendingAskUserRequests: raw.pendingAskUserRequests,
        pendingPermissions: raw.pendingPermissions,
        pendingPickOptionsRequests: raw.pendingPickOptionsRequests,
      };
    }
    case 'context':
      return client.getContextStats?.({ sessionId: p.sessionId });
    case 'opened': {
      const opened = await client.listOpenedSessions?.();
      return { sessions: opened?.sessions.map(({ sessionId, workingState, activity }) => ({ sessionId, workingState, activity })) ?? [] };
    }
    case 'answer':
      await client.sendAskUserResponse(p.requestId, { sessionId: p.sessionId, answers: p.answers });
      return;
    default:
      throw new Error();
  }
}
function dispatch(line: string) {
  const { id, method, params } = JSON.parse(line) as { id: number; method: string; params: Params };
  if (!Number.isSafeInteger(id) || id <= 0 || pending.has(id) || pending.size >= LIMIT) return close();
  pending.add(id);
  void execute(method, params)
    .then(
      (result) => send({ id, result: result ?? null }),
      () => send({ id, error: true }),
    )
    .finally(() => pending.delete(id));
}
async function main() {
  if (process.stdin.isTTY || process.stdout.isTTY) return;
  process.stdout.on('error', close);
  process.once('SIGTERM', close);
  process.stdin.setEncoding('utf8');
  let buffer = '';
  for await (const chunk of process.stdin) {
    buffer += chunk;
    let end: number;
    while ((end = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, end);
      if (Buffer.byteLength(line) >= REQUEST) return;
      buffer = buffer.slice(end + 1);
      dispatch(line);
      if (closing) return;
    }
    if (buffer.length >= REQUEST) return;
  }
}
void main().then(close, close);
