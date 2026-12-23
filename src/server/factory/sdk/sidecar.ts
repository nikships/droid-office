// This entry point is only for a Rust host using inherited pipes. Nothing listens on a socket.
// stdout is reserved for bounded JSON frames. Suppress provider logs, including error objects.
import { Console } from 'node:console';
import { Writable } from 'node:stream';
globalThis.console = new Console(
  new Writable({
    write(_chunk, _encoding, done) {
      done();
    },
  }),
);
// Remove the launch-only fallback before loading SDK code or spawning
// children. FACTORY_API_KEY retains its normal priority over WorkOS login.
let officeKey = process.env.DROID_OFFICE_FACTORY_SDK_KEY;
delete process.env.DROID_OFFICE_FACTORY_SDK_KEY;
const { FactoryBridge } = await import('./bridge.js');
const MAX_FRAME = 8 * 1024 * 1024;
const MAX_PENDING = 32;
const active = new Map<number, Promise<void>>();
let closing = false;
function send(data: unknown) {
  if (closing) return;
  const frame = `${JSON.stringify(data)}\n`;
  if (Buffer.byteLength(frame) > MAX_FRAME || process.stdout.writableLength > MAX_FRAME) {
    void close();
    return;
  }
  process.stdout.write(frame);
}
const bridge = new FactoryBridge((event, data) => send({ event, data }));
async function close() {
  if (closing) return;
  closing = true;
  process.stdin.destroy();
  bridge.disconnect();
  // In-flight label work owns its isolated process group and has a 3 s abort grace.
  setTimeout(() => process.exit(1), 4500).unref();
  await Promise.allSettled([...active.values()]);
  bridge.disconnect();
  process.stdout.end(() => process.exit(0));
}
function dispatch(line: string) {
  const message = JSON.parse(line) as { id: number; method: string; params?: unknown };
  const { id, method } = message;
  if (!Number.isSafeInteger(id) || id <= 0 || active.has(id) || active.size >= MAX_PENDING || typeof method !== 'string') return void close();
  if (method === 'open' && officeKey) {
    message.params = { ...(message.params as Record<string, unknown>), apiKey: officeKey };
    officeKey = undefined;
  }
  const job = bridge
    .call(method, message.params ?? {})
    .then(
      (result) => send({ id, result: result ?? null }),
      () => send({ id, error: 'Factory SDK request failed' }),
    )
    .finally(() => active.delete(id));
  active.set(id, job);
}

async function main() {
  if (process.stdin.isTTY || process.stdout.isTTY) return;
  process.stdout.on('error', () => void close());
  process.once('SIGTERM', () => void close());
  process.stdin.setEncoding('utf8');
  let pending = '';
  for await (const chunk of process.stdin) {
    if (closing) break;
    pending += chunk;
    let end: number;
    while ((end = pending.indexOf('\n')) !== -1) {
      const frame = pending.slice(0, end);
      if (Buffer.byteLength(frame) >= MAX_FRAME) return void close();
      pending = pending.slice(end + 1);
      dispatch(frame);
      if (closing) return;
    }
    if (pending.length >= MAX_FRAME) break;
  }
}
void main().then(close, close);
