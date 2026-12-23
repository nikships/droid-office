// Standalone SDK host, launched in a disposable directory by label_runner.
// Read one request and leave the pipe open for cancellation. The daemon may
// still be flushing files after disconnect(), so let its handles drain.
import { Console } from 'node:console';
import { Writable } from 'node:stream';
import type { LabelRequest } from './factory/sdk/label.js';
export type { LabelRequest, LabelReply } from './factory/sdk/label.js';
globalThis.console = new Console(
  new Writable({
    write(_chunk, _enc, done) {
      done();
    },
  }),
);
const controller = new AbortController();
process.stdin.on('end', () => controller.abort());
process.stdin.on('error', () => controller.abort());
process.stdin.setEncoding('utf8');
let pending = '';
async function handle(request: LabelRequest) {
  const { generateLabel } = await import('./factory/sdk/label.js');
  const reply = await generateLabel(request, controller.signal);
  process.stdin.destroy();
  if (!controller.signal.aborted) process.stdout.end(JSON.stringify(reply));
}
function read(part: string) {
  pending += part;
  if (pending.length > 4 * 1024 * 1024) return process.stdin.destroy();
  if (!pending.endsWith('\n')) return;
  process.stdin.off('data', read);
  void handle(JSON.parse(pending) as LabelRequest).catch(() => {
    process.stdin.destroy();
    process.exitCode = 1;
  });
  pending = '';
}
process.stdin.on('data', read);
